// tests/unit/lib/storage-cache.test.ts
// M4 storage-cache 单元测试 (6 case, 覆盖目标 ≥ 85%)

import { describe, it, expect, beforeEach } from 'vitest'
import type { IntelCategory, IntelItem } from '@/types/intel'
import type { PricingRecord } from '@/types/source'
import {
  getCachedIntel,
  setCachedIntel,
  getIntelItemsInRange,
  getIntelItemsByCategory,
  cleanupOldItems,
  savePricingRecord,
  getLatestPricingForModel
} from '@/lib/storage-cache'
import { resetDB } from '@/lib/storage-db'

function makeIntelItem(over: Partial<IntelItem> = {}): IntelItem {
  return {
    source: 'hn',
    external_id: 'e-1',
    title: 'Mock',
    url: 'https://example.com/a',
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    id: `intel-${Math.random().toString(36).slice(2, 8)}`,
    category: 'L0',
    summary: 'mock',
    why_it_matters: 'mock',
    impact_area: ['model'],
    time_sensitivity: 'medium',
    score: 7.5,
    fetched_at: '2026-07-06T00:00:00.000Z',
    ai_processed_at: '2026-07-06T00:00:00.000Z',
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
    const a = makeIntelItem({ id: 'a', fetched_at: '2026-06-29T00:00:00.000Z' })
    const b = makeIntelItem({ id: 'b', fetched_at: '2026-07-03T00:00:00.000Z' })
    const c = makeIntelItem({ id: 'c', fetched_at: '2026-07-06T00:00:00.000Z' })
    await setCachedIntel(a)
    await setCachedIntel(b)
    await setCachedIntel(c)

    // 范围 '2026-06-29' ~ '2026-07-05' 应该命中 a + b
    const items = await getIntelItemsInRange('2026-06-29', '2026-07-05')
    expect(items.map((i) => i.id).sort()).toEqual(['a', 'b'])
  })

  // v1.1.1 加 (per proposal 2026-07-13-storage-cache-bound-fix):
  //   date-only 范围要兼容 full ISO fetched_at (M3 写 fetch_at = new Date().toISOString())
  //   修前: 0 条 (lex: '2026-07-13' < '2026-07-13T...' → end 排除 full ISO)
  //   修后: 全命中 (end + '\uFFFF' 包容所有 '2026-07-13T...' 分支)
  it('getIntelItemsInRange 兼容 full ISO fetched_at (date-only 范围, v1.1.1)', async () => {
    const a = makeIntelItem({ id: 'iso-1', fetched_at: '2026-07-13T08:05:53.069Z' })
    const b = makeIntelItem({ id: 'iso-2', fetched_at: '2026-07-13T00:00:00.001Z' })
    const c = makeIntelItem({ id: 'iso-3', fetched_at: '2026-07-13T23:59:59.999Z' })
    // 范围外的 (前一天) 应当被排除
    const d = makeIntelItem({ id: 'iso-4', fetched_at: '2026-07-12T23:59:59.999Z' })
    // 范围外的 (后一天) 应当被排除
    const e = makeIntelItem({ id: 'iso-5', fetched_at: '2026-07-14T00:00:00.000Z' })
    await setCachedIntel(a)
    await setCachedIntel(b)
    await setCachedIntel(c)
    await setCachedIntel(d)
    await setCachedIntel(e)

    // date-only 范围 (M3b parser-weekly 实际传参格式)
    const items = await getIntelItemsInRange('2026-07-13', '2026-07-13')
    expect(items.map((i) => i.id).sort()).toEqual(['iso-1', 'iso-2', 'iso-3'])
  })

  it('getIntelItemsInRange date-only 范围 跨日边界 (v1.1.1)', async () => {
    // 跨日 date-only 范围 (M3b 本周一~今天, weekStart != today 时)
    const mon = makeIntelItem({ id: 'mon', fetched_at: '2026-07-13T00:00:00.001Z' })
    const wed = makeIntelItem({ id: 'wed', fetched_at: '2026-07-15T12:00:00.000Z' })
    const fri = makeIntelItem({ id: 'fri', fetched_at: '2026-07-17T18:30:00.000Z' })
    const beforeMon = makeIntelItem({ id: 'before', fetched_at: '2026-07-12T23:59:59.999Z' })
    const afterFri = makeIntelItem({ id: 'after', fetched_at: '2026-07-18T00:00:00.000Z' })
    await setCachedIntel(mon)
    await setCachedIntel(wed)
    await setCachedIntel(fri)
    await setCachedIntel(beforeMon)
    await setCachedIntel(afterFri)

    const items = await getIntelItemsInRange('2026-07-13', '2026-07-17')
    expect(items.map((i) => i.id).sort()).toEqual(['fri', 'mon', 'wed'])
  })

  it('getIntelItemsInRange full ISO 端点 行为不变 (回归保护, v1.1.1)', async () => {
    // intel.store 传 full ISO 端点 (now-7d.toISOString() ~ now.toISOString())
    // 行为应该不变 — isDateOnly 检测不命中, 走原 lex bound
    const a = makeIntelItem({ id: 'a', fetched_at: '2026-07-06T08:06:05.000Z' })
    const b = makeIntelItem({ id: 'b', fetched_at: '2026-07-10T12:00:00.000Z' })
    const c = makeIntelItem({ id: 'c', fetched_at: '2026-07-13T08:06:04.999Z' }) // 边界前 1ms
    const d = makeIntelItem({ id: 'd', fetched_at: '2026-07-13T08:06:06.000Z' }) // 边界后 1s
    await setCachedIntel(a)
    await setCachedIntel(b)
    await setCachedIntel(c)
    await setCachedIntel(d)

    const items = await getIntelItemsInRange('2026-07-06T08:06:05.000Z', '2026-07-13T08:06:05.000Z')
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
    const old = makeIntelItem({ id: 'old', fetched_at: '2026-05-01T00:00:00.000Z' })
    const recent = makeIntelItem({ id: 'recent', fetched_at: '2026-07-06T00:00:00.000Z' })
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
})
