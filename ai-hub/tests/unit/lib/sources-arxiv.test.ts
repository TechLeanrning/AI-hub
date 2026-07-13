// tests/unit/lib/sources-arxiv.test.ts
// M2a-sources-direct: arXiv RSS 单元测试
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

import { fetchArxiv, parseArxivRSS, arxivSource, arxivSourceConfig } from '@/lib/sources-arxiv'

// 真实 arXiv RSS 风格 (简化)
const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>arXiv cs.AI</title>
    <item>
      <title>Title: Scaling Laws for Sparse MoE</title>
      <link>http://arxiv.org/abs/2607.01234v1</link>
      <description>We derive scaling laws and show emergent specialization.</description>
      <pubDate>Mon, 06 Jul 2026 09:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Title: Tool-Augmented RL with Verifiable Rewards</title>
      <link>http://arxiv.org/abs/2607.05678v1</link>
      <description>Agents that learn to call tools via RL with cheap programmatic rewards.</description>
      <pubDate>Tue, 07 Jul 2026 11:30:00 GMT</pubDate>
    </item>
    <item>
      <title>Too old</title>
      <link>http://arxiv.org/abs/2607.09999v1</link>
      <description>Should be filtered by since.</description>
      <pubDate>Mon, 01 Jul 2026 09:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Bad pubDate</title>
      <link>http://arxiv.org/abs/2607.08000v1</link>
      <description>Malformed pubDate, should be skipped.</description>
      <pubDate>not a date</pubDate>
    </item>
  </channel>
</rss>`

beforeEach(() => {
  mockSourcesEnabled = false
  vi.restoreAllMocks()
})
afterEach(() => {
  mockSourcesEnabled = false
})

describe('arxivSourceConfig', () => {
  it('id="arxiv", interval=12h, maxItems=8 (v1.1 改: 圣经 §B.4 Daily Pick 平分)', () => {
    expect(arxivSourceConfig.id).toBe('arxiv')
    expect(arxivSourceConfig.interval.hours).toBe(12)
    expect(arxivSourceConfig.maxItems).toBe(8)
  })
  it('指定 mockPath', () => {
    expect(arxivSourceConfig.mockPath).toBe('/tests/mocks/sources/arxiv-mock.json')
  })
})

describe('parseArxivRSS (纯函数)', () => {
  it('3 个 valid item, since=7/5, max=10 → 返回 2 条 (滤掉太老的)', () => {
    const since = new Date('2026-07-05T00:00:00Z')
    const items = parseArxivRSS(RSS_FIXTURE, since, 10)
    expect(items).toHaveLength(2)
    expect(items[0]!.title).toBe('Scaling Laws for Sparse MoE')
    expect(items[0]!.url).toBe('http://arxiv.org/abs/2607.01234v1')
    expect(items[0]!.published_at).toBe('2026-07-06T09:00:00.000Z')
  })

  it('title 自动 strip 头部 "Title: " 前缀', () => {
    const since = new Date('2026-07-01T00:00:00Z')
    const items = parseArxivRSS(RSS_FIXTURE, since, 10)
    expect(items.every((it) => !it.title.startsWith('Title:'))).toBe(true)
  })

  it('description 去 HTML 标签, 截 500', () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item>
        <title>Pure</title>
        <link>http://arxiv.org/abs/1</link>
        <description><![CDATA[<p>Hello <b>world</b></p>]]></description>
        <pubDate>Mon, 06 Jul 2026 09:00:00 GMT</pubDate>
      </item>
    </channel></rss>`
    const since = new Date('2026-07-01T00:00:00Z')
    const items = parseArxivRSS(xml, since, 5)
    expect(items[0]!.snippet).toBe('Hello world')
  })

  it('坏 pubDate 的 item 跳过, 不污染', () => {
    const since = new Date('2026-07-01T00:00:00Z')
    const items = parseArxivRSS(RSS_FIXTURE, since, 10)
    expect(items.find((it) => it.title === 'Bad pubDate')).toBeUndefined()
  })

  it('空 link 跳过', () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item>
        <title>No link</title>
        <link></link>
        <pubDate>Mon, 06 Jul 2026 09:00:00 GMT</pubDate>
      </item>
    </channel></rss>`
    const since = new Date('2026-07-01T00:00:00Z')
    const items = parseArxivRSS(xml, since, 5)
    expect(items).toHaveLength(0)
  })

  it('max 截断', () => {
    const since = new Date('2026-07-01T00:00:00Z')
    const items = parseArxivRSS(RSS_FIXTURE, since, 1)
    expect(items).toHaveLength(1)
  })

  it('XML 完全损坏 → 返回 []', () => {
    const items = parseArxivRSS('<not-rss/>', new Date('2026-01-01'), 10)
    expect(items).toEqual([])
  })

  it('RSS 完全没有 item → 返回 []', () => {
    const xml = `<?xml version="1.0"?><rss><channel><title>x</title></channel></rss>`
    expect(parseArxivRSS(xml, new Date('2026-01-01'), 10)).toEqual([])
  })
})

describe('fetchArxiv', () => {
  it('成功: 拉 RSS + 解析', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, text: async () => RSS_FIXTURE
    }))
    const items = await fetchArxiv(new Date('2026-07-05T00:00:00Z'), 10)
    expect(items.length).toBe(2)
  })

  it('非 200 → 抛 Error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    await expect(fetchArxiv(new Date(), 5)).rejects.toThrow('arXiv RSS 500')
  })
})

describe('arxivSource.fetch', () => {
  it('正常 fetch 返回数据', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, text: async () => RSS_FIXTURE
    }))
    const items = await arxivSource.fetch(new Date('2026-07-05T00:00:00Z'))
    expect(items.length).toBe(2)
  })

  it('失败 → safeCall 兜底返回 []', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const items = await arxivSource.fetch(new Date())
    expect(items).toEqual([])
  })

  it('?mock=sources=true 走 mock loader', async () => {
    mockSourcesEnabled = true
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [
        { source: 'arxiv', external_id: 'x', title: 't', url: 'u', published_at: '2026-07-04T00:00:00Z' }
      ] })
    })
    vi.stubGlobal('fetch', mock)
    const items = await arxivSource.fetch(new Date())
    expect(items.length).toBe(1)
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('/tests/mocks/sources/arxiv-mock.json')
  })
})
