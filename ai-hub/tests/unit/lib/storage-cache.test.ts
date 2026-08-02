// tests/unit/lib/storage-cache.test.ts
// M4 storage-cache 单元测试 (6 case, 覆盖目标 ≥ 85%)

import { describe, it, expect, beforeEach } from 'vitest'
import type { IntelCategory, IntelItem } from '@/types/intel'
import type { PricingRecord } from '@/types/source'
import type { RawItem } from '@/types/intel'
import type { Event } from '@/types/event'
import {
  getCachedIntel,
  setCachedIntel,
  getIntelItemsInRange,
  getIntelItemsByCategory,
  cleanupOldItems,
  savePricingRecord,
  getLatestPricingForModel,
  setCachedEvents,
  getSeenRawUrls,
  normalizeRawUrl
} from '@/lib/storage-cache'
import { resetDB } from '@/lib/storage-db'

// 2026-08-01 修: 相对日期工具 — 原测试硬编码 2026-06/07 日期, setCachedIntel 内部
// 30 天 TTL 清理会把 >30 天旧数据删掉, 导致测试随时间腐化 (2026-08-01 实测挂 1 个)
// dayOffset(0) = 今天 (本地时区), atDay(-1, '08:00:00.000') = 昨天 08:00
function dayOffset(offset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  d.setHours(0, 0, 0, 0)
  return d.toISOString().slice(0, 10)
}
function atDay(offset: number, time: string): string {
  return `${dayOffset(offset)}T${time}Z`
}

function makeIntelItem(over: Partial<IntelItem> = {}): IntelItem {
  return {
    source: 'hn',
    external_id: 'e-1',
    title: 'Mock',
    url: 'https://example.com/a',
    snippet: 'snippet',
    published_at: atDay(-1, '00:00:00.000'),
    id: `intel-${Math.random().toString(36).slice(2, 8)}`,
    category: 'L0',
    summary: 'mock',
    why_it_matters: 'mock',
    impact_area: ['model'],
    time_sensitivity: 'medium',
    score: 7.5,
    fetched_at: atDay(-1, '00:00:00.000'),
    ai_processed_at: atDay(-1, '00:00:00.000'),
    ...over
  }
}

// v1.1.43: Event 测试数据构造 (sources[].raw.url 是增量过滤的 key)
function makeRaw(over: Partial<RawItem> = {}): RawItem {
  return {
    source: 'rss-mirror',
    external_id: `e-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Mock raw',
    url: 'https://example.com/a',
    snippet: 'snippet',
    published_at: atDay(-1, '00:00:00.000'),
    ...over
  }
}

function makeEvent(urls: string[], over: Partial<Event> = {}): Event {
  const raws = urls.map((url) => makeRaw({ url }))
  return {
    id: `evt-${Math.random().toString(36).slice(2, 8)}`,
    signature: `sig-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Mock event',
    summary: 'mock summary',
    sources: raws.map((raw) => ({ raw, weight: 5, snippet: raw.snippet ?? '' })),
    entities: {},
    embedding: [],
    first_seen: atDay(-1, '00:00:00.000'),
    last_updated: atDay(-1, '00:00:00.000'),
    source_count: raws.length,
    source_types: ['official'],
    confidence: 0.5,
    category: 'L0',
    impact: { model: 5, tool: 5, cost: 5, ecosystem: 5 },
    impact_score: 5,
    final_score: 5,
    why_it_matters: 'mock',
    recommendation: 'monitor',
    timeframe: 'this_week',
    evaluated_at: atDay(-1, '00:00:00.000'),
    ...over
  }
}

beforeEach(async () => {
  await resetDB()
})

describe('M4 storage-cache', () => {
  it('getCachedIntel + setCachedIntel 往返', async () => {
    const item = makeIntelItem({ id: 'test-1' })
    await setCachedIntel(item)
    const got = await getCachedIntel('test-1')
    expect(got).toEqual(item)
  })

  it('getCachedIntel miss → 返 null', async () => {
    const got = await getCachedIntel('not-exists')
    expect(got).toBeNull()
  })

  it('getIntelItemsInRange 按 by-date 索引查', async () => {
    const a = makeIntelItem({ id: 'a', fetched_at: atDay(-3, '00:00:00.000') })
    const b = makeIntelItem({ id: 'b', fetched_at: atDay(-1, '00:00:00.000') })
    const c = makeIntelItem({ id: 'c', fetched_at: atDay(0, '00:00:00.000') })
    await setCachedIntel(a)
    await setCachedIntel(b)
    await setCachedIntel(c)

    // 范围 dayOffset(-3) ~ dayOffset(-1) 应该命中 a + b
    const items = await getIntelItemsInRange(dayOffset(-3), dayOffset(-1))
    expect(items.map((i) => i.id).sort()).toEqual(['a', 'b'])
  })

  // v1.1.1 加 (per proposal 2026-07-13-storage-cache-bound-fix):
  //   date-only 范围要兼容 full ISO fetched_at (M3 写 fetch_at = new Date().toISOString())
  //   修前: 0 条 (lex: '2026-07-13' < '2026-07-13T...' → end 排除 full ISO)
  //   修后: 全命中 (end + '\uFFFF' 包容所有 '2026-07-13T...' 分支)
  it('getIntelItemsInRange 兼容 full ISO fetched_at (date-only 范围, v1.1.1)', async () => {
    const a = makeIntelItem({ id: 'iso-1', fetched_at: atDay(-1, '08:05:53.069') })
    const b = makeIntelItem({ id: 'iso-2', fetched_at: atDay(-1, '00:00:00.001') })
    const c = makeIntelItem({ id: 'iso-3', fetched_at: atDay(-1, '23:59:59.999') })
    // 范围外的 (前一天) 应当被排除
    const d = makeIntelItem({ id: 'iso-4', fetched_at: atDay(-2, '23:59:59.999') })
    // 范围外的 (后一天) 应当被排除
    const e = makeIntelItem({ id: 'iso-5', fetched_at: atDay(0, '00:00:00.000') })
    await setCachedIntel(a)
    await setCachedIntel(b)
    await setCachedIntel(c)
    await setCachedIntel(d)
    await setCachedIntel(e)

    // date-only 范围 (M3b parser-weekly 实际传参格式)
    const items = await getIntelItemsInRange(dayOffset(-1), dayOffset(-1))
    expect(items.map((i) => i.id).sort()).toEqual(['iso-1', 'iso-2', 'iso-3'])
  })

  it('getIntelItemsInRange date-only 范围 跨日边界 (v1.1.1)', async () => {
    // 跨日 date-only 范围 (M3b 本周一~今天, weekStart != today 时)
    const mon = makeIntelItem({ id: 'mon', fetched_at: atDay(-4, '00:00:00.001') })
    const wed = makeIntelItem({ id: 'wed', fetched_at: atDay(-2, '12:00:00.000') })
    const fri = makeIntelItem({ id: 'fri', fetched_at: atDay(0, '00:00:00.000') })
    const beforeMon = makeIntelItem({ id: 'before', fetched_at: atDay(-5, '23:59:59.999') })
    const afterFri = makeIntelItem({ id: 'after', fetched_at: atDay(1, '00:00:00.000') })
    await setCachedIntel(mon)
    await setCachedIntel(wed)
    await setCachedIntel(fri)
    await setCachedIntel(beforeMon)
    await setCachedIntel(afterFri)

    const items = await getIntelItemsInRange(dayOffset(-4), dayOffset(0))
    expect(items.map((i) => i.id).sort()).toEqual(['fri', 'mon', 'wed'])
  })

  it('getIntelItemsInRange full ISO 端点 行为不变 (回归保护, v1.1.1)', async () => {
    // intel.store 传 full ISO 端点 (now-7d.toISOString() ~ now.toISOString())
    // 行为应该不变 — isDateOnly 检测不命中, 走原 lex bound
    const a = makeIntelItem({ id: 'a', fetched_at: atDay(-7, '08:06:05.000') })
    const b = makeIntelItem({ id: 'b', fetched_at: atDay(-3, '12:00:00.000') })
    const c = makeIntelItem({ id: 'c', fetched_at: atDay(0, '08:06:04.999') }) // 边界前 1ms
    const d = makeIntelItem({ id: 'd', fetched_at: atDay(0, '08:06:06.000') }) // 边界后 1s
    await setCachedIntel(a)
    await setCachedIntel(b)
    await setCachedIntel(c)
    await setCachedIntel(d)

    const items = await getIntelItemsInRange(
      `${dayOffset(-7)}T08:06:05.000Z`,
      `${dayOffset(0)}T08:06:05.000Z`
    )
    // full ISO 端点 lex 严格, c (1ms 前) + a + b 命中, d (1s 后) 排除
    expect(items.map((i) => i.id).sort()).toEqual(['a', 'b', 'c'])
  })

  it('getIntelItemsByCategory 按 by-category 索引查', async () => {
    const a = makeIntelItem({ id: 'a', category: 'L0' })
    const b = makeIntelItem({ id: 'b', category: 'L0' })
    const c = makeIntelItem({ id: 'c', category: 'L2' })
    await setCachedIntel(a)
    await setCachedIntel(b)
    await setCachedIntel(c)

    const l0Items = await getIntelItemsByCategory('L0' as IntelCategory)
    expect(l0Items.map((i) => i.id).sort()).toEqual(['a', 'b'])

    const l2Items = await getIntelItemsByCategory('L2' as IntelCategory)
    expect(l2Items.map((i) => i.id)).toEqual(['c'])
  })

  it('cleanupOldItems → 删 N 天前的', async () => {
    // old 用固定远古日期 (2026-05-01, 永远 >30 天, 测试语义就是"期望被删")
    const old = makeIntelItem({ id: 'old', fetched_at: '2026-05-01T00:00:00.000Z' })
    const recent = makeIntelItem({ id: 'recent', fetched_at: atDay(-1, '00:00:00.000') })
    // setCachedIntel 内部会触发 TTL 自动清理 (默认 30 天), old 会被自动删
    await setCachedIntel(old)
    // 此时 old 应已 null
    expect(await getCachedIntel('old')).toBeNull()
    await setCachedIntel(recent)
    // recent 不超期
    expect(await getCachedIntel('recent')).not.toBeNull()

    // 显式 cleanupOldItems(30) 返 0 (没新的过期)
    const cleaned = await cleanupOldItems(30)
    expect(cleaned).toBe(0)
  })

  it('savePricingRecord + getLatestPricingForModel 往返', async () => {
    const r1: PricingRecord = {
      vendor: 'minimax',
      model: 'MiniMax-M2.7',
      inputPrice: 0.001,
      outputPrice: 0.002,
      changedAt: '2026-07-01T00:00:00.000Z'
    }
    const r2: PricingRecord = {
      vendor: 'minimax',
      model: 'MiniMax-M2.7',
      inputPrice: 0.0008, // 降价
      outputPrice: 0.0016,
      changedAt: '2026-07-05T00:00:00.000Z'
    }
    await savePricingRecord(r1)
    await savePricingRecord(r2)

    const latest = await getLatestPricingForModel('minimax', 'MiniMax-M2.7')
    expect(latest).not.toBeNull()
    expect(latest!.inputPrice).toBe(0.0008) // 最新的
    expect(latest!.changedAt).toBe('2026-07-05T00:00:00.000Z')
  })

  // === v1.1.43 Daily 抓取跨日增量: getSeenRawUrls ===

  it('getSeenRawUrls 空库 → 空 Set (v1.1.43)', async () => {
    const seen = await getSeenRawUrls()
    expect(seen).toBeInstanceOf(Set)
    expect(seen.size).toBe(0)
  })

  it('getSeenRawUrls 收集全部 Event.sources[].raw.url (v1.1.43)', async () => {
    await setCachedEvents([
      makeEvent(['https://openai.com/blog/gpt-5', 'https://github.com/deepseek-ai/deepseek-v4']),
      makeEvent(['https://arxiv.org/abs/2507.0001'])
    ])
    const seen = await getSeenRawUrls()
    expect(seen.size).toBe(3)
    expect(seen.has(normalizeRawUrl('https://openai.com/blog/gpt-5'))).toBe(true)
    expect(seen.has(normalizeRawUrl('https://github.com/deepseek-ai/deepseek-v4'))).toBe(true)
    expect(seen.has(normalizeRawUrl('https://arxiv.org/abs/2507.0001'))).toBe(true)
  })

  it('getSeenRawUrls 去重 (同 url 跨事件/跨 source 只收一次, v1.1.43)', async () => {
    // 事件 1 内部同 url 出现两次 + 事件 2 重复同一 url → 只留唯一 key
    await setCachedEvents([
      makeEvent(['https://openai.com/blog/gpt-5', 'https://openai.com/blog/gpt-5']),
      makeEvent(['https://openai.com/blog/gpt-5', 'https://github.com/deepseek-ai/deepseek-v4'])
    ])
    const seen = await getSeenRawUrls()
    expect(seen.size).toBe(2)
    expect(seen.has(normalizeRawUrl('https://openai.com/blog/gpt-5'))).toBe(true)
    expect(seen.has(normalizeRawUrl('https://github.com/deepseek-ai/deepseek-v4'))).toBe(true)
  })

  it('getSeenRawUrls URL 归一化 (大小写/trailing slash 同 key, v1.1.43)', async () => {
    // 两种写法归一化后同一 key → 去重成 1 (与 parser-classify dedupe 规则一致)
    await setCachedEvents([
      makeEvent(['https://OpenAI.com/Blog/GPT-5/', 'https://openai.com/blog/gpt-5'])
    ])
    const seen = await getSeenRawUrls()
    expect(seen.size).toBe(1)
    expect(seen.has('openai.com/blog/gpt-5')).toBe(true)
  })
})
