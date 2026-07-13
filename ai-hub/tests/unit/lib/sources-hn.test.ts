// tests/unit/lib/sources-hn.test.ts
// M2a-sources-direct: Hacker News 单元测试
// 覆盖目标 ≥ 80%

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { RawItem } from '@/types/intel'

// === Mock debug-flags (控制 ?mock=sources 是否生效) ===

let mockSourcesEnabled = false
vi.mock('@/lib/debug-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/debug-flags')>()
  return {
    ...actual,
    getDebugFlags: () => ({ mocks: { sources: mockSourcesEnabled }, modules: [], resetDb: false })
  }
})

import { fetchHackerNews, hackerNewsSource, hnSourceConfig, toRawItem } from '@/lib/sources-hn'

const HN_OK = {
  hits: [
    {
      objectID: '40000001',
      title: 'Show HN: AI agents made easy',
      url: 'https://example.com/agents',
      created_at_i: 1720377600,
      points: 421,
      num_comments: 88,
      author: 'builder'
    },
    {
      objectID: '40000002',
      title: 'Ask HN: How do you evaluate LLMs?',
      created_at_i: 1720377900,
      points: 95,
      num_comments: 32,
      author: 'asker'
    }
  ]
}

const MOCK_FIXTURE = HN_OK // 同结构

beforeEach(() => {
  mockSourcesEnabled = false
  vi.restoreAllMocks()
})
afterEach(() => {
  mockSourcesEnabled = false
})

describe('hnSourceConfig', () => {
  it('id 是 "hn", 默认 maxItems=8 (v1.1 改: 圣经 §B.4 Daily Pick 平分), interval=6h', () => {
    expect(hnSourceConfig.id).toBe('hn')
    expect(hnSourceConfig.maxItems).toBe(8)
    expect(hnSourceConfig.interval.hours).toBe(6)
  })

  it('默认 enabled 返回 true (v1 阶段默认全开)', () => {
    expect(hnSourceConfig.enabled()).toBe(true)
  })

  it('指定 mockPath', () => {
    expect(hnSourceConfig.mockPath).toBe('/tests/mocks/sources/hn-mock.json')
  })
})

describe('fetchHackerNews', () => {
  it('正常路径: 调 Algolia, 解析为 RawItem 数组', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => HN_OK
    }))
    const since = new Date(1720377500 * 1000)
    const items = await fetchHackerNews(since, 10)
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'hn',
      external_id: '40000001',
      title: 'Show HN: AI agents made easy',
      url: 'https://example.com/agents'
    })
    expect(new Date(items[0]!.published_at).getTime()).toBe(1720377600 * 1000)
  })

  it('不带 url 的 story (Ask HN) fallback 到 HN 讨论链接', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        hits: [{ objectID: '99', title: 'Ask HN: a', created_at_i: 1720377600 }]
      })
    }))
    const items = await fetchHackerNews(new Date(0), 5)
    expect(items[0]!.url).toBe('https://news.ycombinator.com/item?id=99')
  })

  it('HN API 返回非 200 → 抛 Error (含 status)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }))
    await expect(fetchHackerNews(new Date(), 5)).rejects.toThrow('HN API 503')
  })

  it('传 maxItems: URL 带 hitsPerPage={max}', async () => {
    const mock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ hits: [] }) })
    vi.stubGlobal('fetch', mock)
    await fetchHackerNews(new Date(), 50)
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('hitsPerPage=50')
  })

  it('带 since: URL 带 numericFilters=created_at_i>{ts}', async () => {
    const mock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ hits: [] }) })
    vi.stubGlobal('fetch', mock)
    await fetchHackerNews(new Date(1720377600 * 1000), 5)
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('numericFilters=created_at_i%3E1720377600')
    expect(calledUrl).toContain('query=AI')
  })
})

describe('toRawItem', () => {
  it('story 缺 title → "(no title)"', () => {
    const out = toRawItem({ objectID: '1', created_at_i: 0 })
    expect(out.title).toBe('(no title)')
  })

  it('meta 收敛 points / num_comments / author', () => {
    const out = toRawItem({
      objectID: '1', created_at_i: 0, points: 5, num_comments: 3, author: 'a'
    })
    expect(out.meta).toEqual({ points: 5, num_comments: 3, author: 'a' })
  })

  it('source 恒为 "hn"', () => {
    expect(toRawItem({ objectID: '1', created_at_i: 0 }).source).toBe('hn')
  })
})

describe('hackerNewsSource.fetch', () => {
  it('正常 fetch → 返回数据数组', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, json: async () => HN_OK
    }))
    const items: RawItem[] = await hackerNewsSource.fetch(new Date(0))
    expect(items.length).toBe(2)
  })

  it('API 失败 → safeCall 兜底返回 [] (不抛)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const items = await hackerNewsSource.fetch(new Date())
    expect(items).toEqual([])
  })

  it('?mock=sources=true 时走 mock loader, 不发真请求', async () => {
    mockSourcesEnabled = true
    const mock = vi.fn().mockResolvedValue({
      ok: true, json: async () => MOCK_FIXTURE
    })
    vi.stubGlobal('fetch', mock)
    const items = await hackerNewsSource.fetch(new Date())
    expect(items.length).toBe(2)
    // 应当调用的是 /tests/mocks/sources/hn-mock.json, 不是 Algolia
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('/tests/mocks/sources/hn-mock.json')
  })
})
