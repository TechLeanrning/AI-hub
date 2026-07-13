// tests/unit/lib/sources-blogs.test.ts
// M2a-sources-direct: 5 个官方博客 RSS 聚合单元测试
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

import {
  fetchOneBlog,
  fetchOfficialBlogs,
  parseGenericRSS,
  officialBlogsSource,
  officialBlogsConfig
} from '@/lib/sources-blogs'

// RSS 2.0 (OpenAI 风格)
const RSS_OK = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>OpenAI Blog</title>
    <item>
      <title>Introducing our next-gen model</title>
      <link>https://openai.com/blog/new</link>
      <description>We trained a new model with better reasoning.</description>
      <pubDate>Wed, 02 Jul 2026 15:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Eval update</title>
      <link>https://openai.com/blog/eval</link>
      <description>New eval results.</description>
      <pubDate>Thu, 03 Jul 2026 10:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`

// Atom (Anthropic / 部分博客用) - v1.5: 实际未启用 anthropic 源, 但 parser 仍要支持 atom 格式
const ATOM_OK = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Anthropic News</title>
  <entry>
    <title>Research update</title>
    <link href="https://www.anthropic.com/news/research"/>
    <published>2026-07-03T10:00:00Z</published>
    <content>New findings on emergent capabilities.</content>
  </entry>
</feed>`

// RSS 里混一条 pubDate 早于 since 的, 应被过滤
const RSS_WITH_OLD = `<?xml version="1.0"?><rss><channel>
  <item>
    <title>Fresh</title>
    <link>https://example.com/fresh</link>
    <pubDate>Thu, 03 Jul 2026 10:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Old</title>
    <link>https://example.com/old</link>
    <pubDate>Mon, 01 Jul 2026 10:00:00 GMT</pubDate>
  </item>
</channel></rss>`

beforeEach(() => {
  mockSourcesEnabled = false
  vi.restoreAllMocks()
})
afterEach(() => {
  mockSourcesEnabled = false
})

describe('officialBlogsConfig', () => {
  it('id="blog", interval=12h, maxItems=8 (v1.1 改: 圣经 §B.4 Daily Pick 平分)', () => {
    expect(officialBlogsConfig.id).toBe('blog')
    expect(officialBlogsConfig.interval.hours).toBe(12)
    expect(officialBlogsConfig.maxItems).toBe(8)
  })
  it('指定 mockPath', () => {
    expect(officialBlogsConfig.mockPath).toBe('/tests/mocks/sources/blogs-mock.json')
  })
})

describe('parseGenericRSS (纯函数)', () => {
  it('RSS 2.0 解析 2 items', () => {
    const items = parseGenericRSS(RSS_OK)
    expect(items).toHaveLength(2)
    expect(items[0]!.title).toBe('Introducing our next-gen model')
    expect(items[0]!.link).toBe('https://openai.com/blog/new')
  })

  it('Atom 解析 entry (含 <link href>)', () => {
    const items = parseGenericRSS(ATOM_OK)
    expect(items).toHaveLength(1)
    expect(items[0]!.link).toBe('https://www.anthropic.com/news/research')
    expect(items[0]!.pubDate).toBe('2026-07-03T10:00:00Z')
  })

  it('atom/rss 混合都能解析', () => {
    const items = parseGenericRSS(RSS_OK + ATOM_OK)
    expect(items.length).toBe(3)
  })

  it('空 → []', () => {
    expect(parseGenericRSS('<rss><channel></channel></rss>')).toEqual([])
  })
})

describe('fetchOneBlog', () => {
  it('成功 → 解析 + since 过滤', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, text: async () => RSS_WITH_OLD
    }))
    const since = new Date('2026-07-02T00:00:00Z')
    const items = await fetchOneBlog({ id: 'openai', url: 'x' }, since, 10)
    expect(items).toHaveLength(1)
    expect(items[0]!.meta).toEqual({ blog: 'openai' })
  })

  it('非 200 → 抛 Error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    await expect(fetchOneBlog({ id: 'openai', url: 'x' }, new Date(), 5)).rejects.toThrow('Blog openai RSS 500')
  })

  it('meta.blog 标识源 (v1.5: anthropic 已下线, 测试用 mistral 验证)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, text: async () => RSS_OK
    }))
    const items = await fetchOneBlog({ id: 'mistral', url: 'x' }, new Date(0), 10)
    expect(items[0]!.meta).toEqual({ blog: 'mistral' })
  })
})

describe('fetchOfficialBlogs (4 源 parallel)', () => {
  it('4 源全部成功 → merged items', async () => {
    // v1.5: anthropic 已下线, 只剩 4 源 (openai / google-ai / deepmind / mistral)
    const responses: Record<string, string> = {
      openai:    RSS_OK.replace('OpenAI Blog', 'OpenAI'),
      'google-ai': RSS_OK.replace('OpenAI Blog', 'Google'),
      deepmind:  ATOM_OK.replace('Anthropic News', 'DeepMind'),
      mistral:   RSS_OK.replace('OpenAI Blog', 'Mistral')
    }
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      // dev URL: /api/blogs/{id}  (vitest env, import.meta.env.DEV === true)
      if (url.includes('/api/blogs/openai'))    return Promise.resolve({ ok: true, text: async () => responses.openai! })
      if (url.includes('/api/blogs/google'))    return Promise.resolve({ ok: true, text: async () => responses['google-ai']! })
      if (url.includes('/api/blogs/deepmind'))  return Promise.resolve({ ok: true, text: async () => responses.deepmind! })
      if (url.includes('/api/blogs/mistral'))   return Promise.resolve({ ok: true, text: async () => responses.mistral! })
      // prod URL fallback (按 host 区分)
      const u = new URL(url)
      if (u.host.includes('openai'))     return Promise.resolve({ ok: true, text: async () => responses.openai! })
      if (u.host.includes('blog.google')) return Promise.resolve({ ok: true, text: async () => responses['google-ai']! })
      if (u.host.includes('deepmind'))   return Promise.resolve({ ok: true, text: async () => responses.deepmind! })
      return Promise.resolve({ ok: true, text: async () => responses.mistral! })
    }))
    const items = await fetchOfficialBlogs(new Date('2026-07-01'), 30)
    // openai 2 条 + google-ai 2 条 + mistral 2 条 + deepmind (atom) 1 = 7
    expect(items.length).toBeGreaterThanOrEqual(5)
    // 至少包含 openai 与 mistral 的标识
    expect(items.some((i) => i.meta!.blog === 'openai')).toBe(true)
    expect(items.some((i) => i.meta!.blog === 'mistral')).toBe(true)
  })

  it('单源失败不影响其他 (Promise.allSettled)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('openai')) return Promise.resolve({ ok: false, status: 500 })
      if (url.includes('mistral')) return Promise.resolve({ ok: true, text: async () => RSS_OK })
      return Promise.resolve({ ok: false, status: 500 })
    }))
    const items = await fetchOfficialBlogs(new Date('2026-07-01'), 30)
    // 只有 mistral 成功
    expect(items.every((i) => i.meta!.blog === 'mistral')).toBe(true)
  })

  it('全部失败 → 返回 [] (不抛)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const items = await fetchOfficialBlogs(new Date(), 30)
    expect(items).toEqual([])
  })
})

describe('officialBlogsSource.fetch', () => {
  it('正常 fetch 返回数据', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, text: async () => RSS_OK
    }))
    const items = await officialBlogsSource.fetch(new Date(0))
    expect(items.length).toBeGreaterThan(0)
  })

  it('?mock=sources=true 走 mock loader', async () => {
    mockSourcesEnabled = true
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [
        { source: 'blog', external_id: 'openai:x', title: 't', url: 'u', published_at: '2026-07-04T00:00:00Z', meta: { blog: 'openai' } }
      ] })
    })
    vi.stubGlobal('fetch', mock)
    const items = await officialBlogsSource.fetch(new Date())
    expect(items.length).toBe(1)
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('/tests/mocks/sources/blogs-mock.json')
  })
})
