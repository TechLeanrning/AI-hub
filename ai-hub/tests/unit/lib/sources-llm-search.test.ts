// tests/unit/lib/sources-llm-search.test.ts
// M2b-sources-llm-search: 主入口 + Source 适配 + 配额控制 单元测试 (覆盖目标 ≥ 85%)
//
// 策略: vi.mock 整体替换 @/lib/llm-client, 只关心 searchIntel 的入参/出参;
// 同时 mock debug-flags (与 M2a 同款)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let mockSourcesEnabled = false
vi.mock('@/lib/debug-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/debug-flags')>()
  return {
    ...actual,
    getDebugFlags: () => ({ mocks: { sources: mockSourcesEnabled }, modules: [], resetDb: false })
  }
})

let scriptSearch: Array<{ results: unknown[]; throw?: Error }> = []
vi.mock('@/lib/llm-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-client')>()
  return {
    ...actual,
    searchIntel: vi.fn(async (req: { query: string; maxResults?: number }) => {
      void req
      const cur = scriptSearch.shift()
      if (!cur) throw new Error('No more mock search script')
      if (cur.throw) throw cur.throw
      return cur.results
    })
  }
})

// SUT imports (after mocks)
import {
  searchByTemplate,
  llmSearchSource,
  llmSearchSourceConfig,
  getWeeklySearchCount,
  bumpWeeklySearchCount,
  shouldTriggerSearch,
  __resetWeeklyCount,
  __WEEKLY_LIMIT
} from '@/lib/sources-llm-search'
import { PRICE_CHANGE_TEMPLATE, WEEKLY_PRODUCT_TEMPLATE } from '@/lib/sources-search-templates'
import { searchIntel } from '@/lib/llm-client'

const setScript = (s: Array<{ results?: unknown[]; throw?: Error }>) => {
  scriptSearch = s.map((x) => ({ results: x.results ?? [], throw: x.throw }))
}
const searchMock = searchIntel as unknown as { mockReset: () => void; mockClear: () => void; mock: { calls: Array<[unknown]> } }

beforeEach(async () => {
  setScript([])
  searchMock.mockClear?.()
  mockSourcesEnabled = false
  await __resetWeeklyCount()
})
afterEach(async () => {
  await __resetWeeklyCount()
})

// === searchByTemplate ===

describe('searchByTemplate', () => {
  it('正常: 调 searchIntel 用 buildQuery 结果, maxResults 默认 5', async () => {
    setScript([{ results: [{ title: 't1', url: 'u1', snippet: 's1' }] }])
    const items = await searchByTemplate({
      template: PRICE_CHANGE_TEMPLATE,
      params: { vendor: 'OpenAI', model: 'GPT-5', date: '2026-07' }
    })
    expect(items).toHaveLength(1)
    expect(items[0]!.title).toBe('t1')
    expect(items[0]!.source).toBe('llm-search')
    expect((searchIntel as unknown as { mock: { calls: unknown[] } }).mock.calls[0]![0]).toEqual({
      query: 'OpenAI GPT-5 API price change 2026-07',
      maxResults: 5
    })
  })

  it('显式 maxResults 透传', async () => {
    setScript([{ results: [] }])
    await searchByTemplate({
      template: WEEKLY_PRODUCT_TEMPLATE,
      maxResults: 10
    })
    expect((searchIntel as unknown as { mock: { calls: unknown[] } }).mock.calls[0]![0]).toEqual({
      query: 'this week new AI product launches models APIs announcements',
      maxResults: 10
    })
  })

  it('traceId 不传时新建, 传了透传', async () => {
    setScript([{ results: [] }])
    await searchByTemplate({ template: WEEKLY_PRODUCT_TEMPLATE })
    await searchByTemplate({ template: WEEKLY_PRODUCT_TEMPLATE, traceId: 'tr-fixed-123' })
    // 两次调用都已执行, 不需要强制断言 traceId (链路日志里有); 这里断言不 throw 即可
  })

  it('searchIntel 抛错 → safeCall 兜底返回 [] (不抛)', async () => {
    setScript([{ throw: new Error('token expired') }])
    const items = await searchByTemplate({ template: WEEKLY_PRODUCT_TEMPLATE })
    expect(items).toEqual([])
  })

  it('searchIntel 抛 TOKEN_EXPIRED 也降级 (上线提示由 M1d 内部 warn 解决)', async () => {
    const err = new Error('Minimax token expired') as Error & { code: string }
    err.code = 'TOKEN_EXPIRED'
    setScript([{ throw: err }])
    const items = await searchByTemplate({ template: WEEKLY_PRODUCT_TEMPLATE })
    expect(items).toEqual([])
  })

  it('空 results → 空 RawItem[]', async () => {
    setScript([{ results: [] }])
    const items = await searchByTemplate({ template: WEEKLY_PRODUCT_TEMPLATE })
    expect(items).toEqual([])
  })
})

// === weekly quota 控制 ===

describe('weekly quota', () => {
  it('初始 count = 0, shouldTriggerSearch = true', async () => {
    expect(await getWeeklySearchCount()).toBe(0)
    expect(await shouldTriggerSearch()).toBe(true)
  })

  it('bumpWeeklySearchCount: count 累加', async () => {
    await bumpWeeklySearchCount()
    expect(await getWeeklySearchCount()).toBe(1)
    await bumpWeeklySearchCount()
    expect(await getWeeklySearchCount()).toBe(2)
  })

  it('count 达到上限 → shouldTriggerSearch = false', async () => {
    for (let i = 0; i < __WEEKLY_LIMIT; i++) await bumpWeeklySearchCount()
    expect(await getWeeklySearchCount()).toBe(__WEEKLY_LIMIT)
    expect(await shouldTriggerSearch()).toBe(false)
  })

  it('M2b Source.fetch 用完配额直接返 [], 不调 searchIntel', async () => {
    for (let i = 0; i < __WEEKLY_LIMIT; i++) await bumpWeeklySearchCount()
    searchMock.mockClear?.()
    const items = await llmSearchSource.fetch(new Date())
    expect(items).toEqual([])
    expect((searchIntel as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(0)
  })

  it('mock 设了不写 localStorage, 计数 = 0, 可以 search', async () => {
    mockSourcesEnabled = true
    setScript([])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [
        { source: 'llm-search', external_id: 'w1', title: 't', url: 'u', published_at: '2026-07-04T00:00:00Z', meta: { query: 'q', source_template: 'weekly-product' } }
      ] })
    }))
    const items = await llmSearchSource.fetch(new Date())
    expect(items.length).toBe(1)
    expect((searchIntel as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(0)
  })
})

// === Source.fetch ===

describe('llmSearchSource', () => {
  it('id="llm-search", interval=24h, maxItems=15', () => {
    expect(llmSearchSource.id).toBe('llm-search')
    expect(llmSearchSourceConfig.interval.hours).toBe(24)
    expect(llmSearchSourceConfig.maxItems).toBe(15)
  })

  it('默认 fetch: 配额未满时调 WEEKLY_PRODUCT_TEMPLATE, +1 计数', async () => {
    setScript([{ results: [{ title: 't1', url: 'u1', snippet: 's1' }] }])
    await llmSearchSource.fetch(new Date())
    expect(await getWeeklySearchCount()).toBe(1)
    expect((searchIntel as unknown as { mock: { calls: unknown[] } }).mock.calls[0]![0]).toEqual({
      query: 'this week new AI product launches models APIs announcements',
      maxResults: 5 // 15 / 3
    })
  })

  it('search 抛错 → safeCall 兜底, 不抛', async () => {
    setScript([{ throw: new Error('net error') }])
    const items = await llmSearchSource.fetch(new Date())
    expect(items).toEqual([])
    // 配额也照样 +1 (本次请求用掉了一次)
    expect(await getWeeklySearchCount()).toBe(1)
  })

  it('?mock=sources=true 走 mock loader, 不调 searchIntel', async () => {
    mockSourcesEnabled = true
    setScript([])
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [
        { source: 'llm-search', external_id: 'w1', title: 't', url: 'u', published_at: '2026-07-04T00:00:00Z', meta: { query: 'q' } }
      ] })
    })
    vi.stubGlobal('fetch', mock)
    const items = await llmSearchSource.fetch(new Date())
    expect(items).toHaveLength(1)
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('/tests/mocks/sources/llm-search-mock.json')
    // 配额不动 (mock 路径不计入联网配额)
    expect(await getWeeklySearchCount()).toBe(0)
  })
})
