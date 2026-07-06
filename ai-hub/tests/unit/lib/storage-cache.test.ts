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
