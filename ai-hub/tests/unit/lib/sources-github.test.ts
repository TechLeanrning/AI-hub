// tests/unit/lib/sources-github.test.ts
// M2a-sources-direct: GitHub Trending 单元测试
// 覆盖目标 ≥ 80%

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let mockSourcesEnabled = false
vi.mock('@/lib/debug-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/debug-flags')>()
  return {
    ...actual,
    getDebugFlags: () => ({ mocks: { sources: mockSourcesEnabled }, modules: [], resetDb: false })
  }
})

import { fetchGitHubTrending, githubTrendingSource, githubSourceConfig, toRawItem } from '@/lib/sources-github'

const GH_OK = {
  items: [
    {
      id: 1001,
      full_name: 'openai/openai-python',
      name: 'openai-python',
      description: 'Python SDK',
      html_url: 'https://github.com/openai/openai-python',
      stargazers_count: 21000,
      language: 'Python',
      pushed_at: '2026-07-04T10:00:00Z',
      updated_at: '2026-07-04T10:00:00Z',
      topics: ['openai', 'python'],
      owner: { login: 'openai', avatar_url: 'x' }
    },
    {
      id: 1002,
      full_name: 'anthropic-experimental/claude-toolkit',
      name: 'claude-toolkit',
      description: null,
      html_url: 'https://github.com/anthropic-experimental/claude-toolkit',
      stargazers_count: 1800,
      language: 'TypeScript',
      pushed_at: '2026-07-05T12:30:00Z',
      updated_at: '2026-07-05T12:30:00Z',
      topics: ['claude', 'agent'],
      owner: { login: 'anthropic-experimental', avatar_url: 'y' }
    }
  ]
}

beforeEach(() => {
  mockSourcesEnabled = false
  vi.restoreAllMocks()
  // 清掉可能残留的 token env
  ;(import.meta.env as Record<string, unknown>).VITE_GITHUB_TOKEN = ''
})
afterEach(() => {
  mockSourcesEnabled = false
})

describe('githubSourceConfig', () => {
  it('id="github", interval=6h, maxItems=8 (v1.1 改: 圣经 §B.4 Daily Pick 平分)', () => {
    expect(githubSourceConfig.id).toBe('github')
    expect(githubSourceConfig.interval.hours).toBe(6)
    expect(githubSourceConfig.maxItems).toBe(8)
  })
})

describe('fetchGitHubTrending', () => {
  it('正常路径: 解析为 RawItem, description 为 null 时省略 snippet', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, json: async () => GH_OK
    }))
    const items = await fetchGitHubTrending(new Date('2026-07-01T00:00:00Z'), 10)
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'github',
      external_id: 'openai/openai-python',
      title: 'openai/openai-python',
      url: 'https://github.com/openai/openai-python',
      snippet: 'Python SDK'
    })
    expect(items[1]!.snippet).toBeUndefined() // description null → 省略
  })

  it('不带 token: Authorization header 不存在', async () => {
    const mock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) })
    vi.stubGlobal('fetch', mock)
    await fetchGitHubTrending(new Date('2026-07-01'), 5)
    const opts = mock.mock.calls[0]![1] as RequestInit
    expect((opts.headers as Record<string, string>)['Authorization']).toBeUndefined()
  })

  it('带 VITE_GITHUB_TOKEN: Authorization header = Bearer <token>', async () => {
    ;(import.meta.env as Record<string, unknown>).VITE_GITHUB_TOKEN = 'ghp_test_token'
    const mock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) })
    vi.stubGlobal('fetch', mock)
    await fetchGitHubTrending(new Date('2026-07-01'), 5)
    const opts = mock.mock.calls[0]![1] as RequestInit
    expect((opts.headers as Record<string, string>)['Authorization']).toBe('Bearer ghp_test_token')
  })

  it('GitHub 4xx/5xx → 单 topic 失败不 reject, Promise.allSettled 兜底返 []', async () => {
    // v1.4: 拆 4 topic 各查 1 次 + Promise.allSettled, 单 topic 失败不 reject, 返 []
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }))
    const items = await fetchGitHubTrending(new Date(), 5)
    expect(items).toEqual([])
  })

  it('query 含 topic + created:>since, per_page = ceil(maxItems/4)', async () => {
    // v1.4: 拆 4 topic 各查 1 次, per_page = ceil(maxItems/4) = 7 (25/4 向上取整)
    const mock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) })
    vi.stubGlobal('fetch', mock)
    await fetchGitHubTrending(new Date('2026-07-04T11:00:00Z'), 25)
    // 4 次 fetch 调用, 每个 topic 各 1 次
    expect(mock.mock.calls).toHaveLength(4)
    // 验证每次 call 都含 per_page=7, sort=updated, created:>2026-07-04 (raw : > 不编码)
    for (const call of mock.mock.calls) {
      const url = call[0] as string
      expect(url).toContain('per_page=7')
      expect(url).toContain('sort=updated')
      expect(url).toContain('created:>2026-07-04')
    }
    // 验证 4 个 topic 都被覆盖
    const allUrls = mock.mock.calls.map((c) => c[0] as string).join('\n')
    expect(allUrls).toMatch(/topic:(ai|llm|agent|mcp)/)
  })
})

describe('toRawItem', () => {
  it('meta 含 stars / language / topics / owner', () => {
    const out = toRawItem({
      id: 1,
      full_name: 'a/b',
      name: 'b',
      description: 'd',
      html_url: 'https://github.com/a/b',
      stargazers_count: 99,
      language: 'Go',
      pushed_at: '2026-07-04T00:00:00Z',
      updated_at: '2026-07-04T00:00:00Z',
      topics: ['t1'],
      owner: { login: 'a', avatar_url: 'x' }
    })
    expect(out.meta).toEqual({ stars: 99, language: 'Go', topics: ['t1'], owner: 'a' })
  })

  it('external_id 用 full_name (稳定)', () => {
    const out = toRawItem({
      id: 99,
      full_name: 'foo/bar',
      name: 'bar',
      description: 'd',
      html_url: 'https://github.com/foo/bar',
      stargazers_count: 0,
      language: '',
      pushed_at: '',
      updated_at: ''
    })
    expect(out.external_id).toBe('foo/bar')
  })
})

describe('githubTrendingSource.fetch', () => {
  it('正常 fetch → 返回数据', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, json: async () => GH_OK
    }))
    const items = await githubTrendingSource.fetch(new Date('2026-07-01'))
    expect(items.length).toBe(2)
  })

  it('API 失败 → safeCall 返回 []', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const items = await githubTrendingSource.fetch(new Date())
    expect(items).toEqual([])
  })

  it('?mock=sources=true 走 mock loader', async () => {
    mockSourcesEnabled = true
    const mock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: GH_OK.items }) })
    vi.stubGlobal('fetch', mock)
    const items = await githubTrendingSource.fetch(new Date())
    expect(items.length).toBe(2)
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('/tests/mocks/sources/github-mock.json')
  })
})
