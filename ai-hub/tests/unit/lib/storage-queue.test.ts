// tests/unit/lib/storage-queue.test.ts
// M4 storage-queue 单元测试 (8 case, 覆盖目标 ≥ 85%)

import { describe, it, expect, beforeEach } from 'vitest'
import type { RawItem } from '@/types/intel'
import {
  enqueueRawItem,
  getNextQueued,
  markProcessing,
  markDone,
  markFailed,
  getQueueStats,
  cleanupQueue,
  getMeta,
  setMeta,
  getWeeklySearchCount,
  incrementWeeklySearchCount,
  resetWeeklyCountersIfNeeded
} from '@/lib/storage-queue'
import { resetDB } from '@/lib/storage-db'

function makeRawItem(over: Partial<RawItem> = {}): RawItem {
  return {
    source: 'hn',
    external_id: `e-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Mock',
    url: `https://example.com/${Math.random().toString(36).slice(2, 8)}`,
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    ...over
  }
}

beforeEach(async () => {
  await resetDB()
})

describe('M4 storage-queue (待解析队列)', () => {
  it('enqueueRawItem + getNextQueued → 返 priority 倒序', async () => {
    const a = makeRawItem({ url: 'https://a.com/1' })
    const b = makeRawItem({ url: 'https://b.com/2' })
    const c = makeRawItem({ url: 'https://c.com/3' })
    await enqueueRawItem(a, 5)
    await enqueueRawItem(b, 10) // 最高
    await enqueueRawItem(c, 1)  // 最低

    const next = await getNextQueued(10)
    expect(next.map((q) => q.raw.url)).toEqual(['https://b.com/2', 'https://a.com/1', 'https://c.com/3'])
  })

  it('enqueueRawItem URL 去重 (跨源同 URL 算重复)', async () => {
    const url = 'https://example.com/same-article'
    await enqueueRawItem(makeRawItem({ url, source: 'hn' }))
    await enqueueRawItem(makeRawItem({ url, source: 'github' })) // 重复
    await enqueueRawItem(makeRawItem({ url, source: 'blog' }))   // 重复

    const all = await getNextQueued(10)
    expect(all).toHaveLength(1)
    expect(all[0]!.raw.url).toBe(url)
  })

  it('markProcessing / markDone / markFailed 状态机', async () => {
    const raw = makeRawItem()
    await enqueueRawItem(raw, 5)
    const queued = (await getNextQueued(1))[0]!

    await markProcessing(queued.id)
    const item = (await getNextQueued(0)) // 已不是 pending
    expect(item).toHaveLength(0)

    await markDone(queued.id)
    const stats = await getQueueStats()
    expect(stats.done).toBe(1)
    expect(stats.pending).toBe(0)
  })

  it('markFailed attempts < 3 → 重新 pending', async () => {
    const raw = makeRawItem()
    await enqueueRawItem(raw, 5)
    const queued = (await getNextQueued(1))[0]!

    await markFailed(queued.id, 'mock error 1')
    let stats = await getQueueStats()
    expect(stats.pending).toBe(1)
    expect(stats.failed).toBe(0)

    await markFailed(queued.id, 'mock error 2')
    stats = await getQueueStats()
    expect(stats.pending).toBe(1)
  })

  it('markFailed attempts >= 3 → 永久 failed', async () => {
    const raw = makeRawItem()
    await enqueueRawItem(raw, 5)
    const queued = (await getNextQueued(1))[0]!

    await markFailed(queued.id, 'err 1')
    await markFailed(queued.id, 'err 2')
    await markFailed(queued.id, 'err 3') // 第 3 次 → failed
    const stats = await getQueueStats()
    expect(stats.failed).toBe(1)
    expect(stats.pending).toBe(0)
  })

  it('cleanupQueue → 32 条硬上限 (v1.1 改: 跟 4 源 × 8 = 32 对齐, 超量删最旧)', async () => {
    // 入队 37 条 (比 32 多 5 条)
    for (let i = 0; i < 37; i++) {
      await enqueueRawItem(makeRawItem(), 5)
    }
    // 全部 markDone
    const all = await getNextQueued(100)
    for (const item of all) {
      await markDone(item.id)
    }
    // 再清理
    const cleaned = await cleanupQueue(32)
    expect(cleaned).toBe(5) // 37-32=5
  })

  it('getQueueStats 计数对 (pending/processing/done/failed/total)', async () => {
    const a = makeRawItem()
    const b = makeRawItem()
    const c = makeRawItem()
    await enqueueRawItem(a, 5)
    await enqueueRawItem(b, 5)
    await enqueueRawItem(c, 5)

    // done b, failed c
    const queued = await getNextQueued(10)
    await markDone(queued.find((q) => q.raw.url === b.url)!.id)
    // failed 3 次
    const cItem = queued.find((q) => q.raw.url === c.url)!
    await markFailed(cItem.id, 'e1')
    await markFailed(cItem.id, 'e2')
    await markFailed(cItem.id, 'e3')

    const stats = await getQueueStats()
    expect(stats.pending).toBe(1)  // a
    expect(stats.done).toBe(1)     // b
    expect(stats.failed).toBe(1)   // c
    expect(stats.processing).toBe(0)
    expect(stats.total).toBe(3)
  })
})

describe('M4 storage-queue (meta + 配额)', () => {
  it('getMeta + setMeta 往返 (任意 key-value)', async () => {
    expect(await getMeta('foo')).toBeNull()
    await setMeta('foo', { x: 1, y: 'hello' })
    const got = await getMeta('foo') as { x: number; y: string } | null
    expect(got).toEqual({ x: 1, y: 'hello' })
  })

  it('getWeeklySearchCount + incrementWeeklySearchCount', async () => {
    expect(await getWeeklySearchCount()).toBe(0)
    expect(await incrementWeeklySearchCount()).toBe(1)
    expect(await incrementWeeklySearchCount()).toBe(2)
    expect(await getWeeklySearchCount()).toBe(2)
  })

  it('resetWeeklyCountersIfNeeded → 距上次重置 > 7 天 → 清零', async () => {
    // 模拟 8 天前重置过
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
    await setMeta('lastWeeklyReset', eightDaysAgo)
    await incrementWeeklySearchCount()
    expect(await getWeeklySearchCount()).toBe(1)

    await resetWeeklyCountersIfNeeded()
    expect(await getWeeklySearchCount()).toBe(0)
  })

  it('resetWeeklyCountersIfNeeded → 距上次重置 < 7 天 → 保持', async () => {
    // 模拟 1 天前重置过
    const oneDayAgo = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString()
    await setMeta('lastWeeklyReset', oneDayAgo)
    await incrementWeeklySearchCount()
    expect(await getWeeklySearchCount()).toBe(1)

    await resetWeeklyCountersIfNeeded()
    expect(await getWeeklySearchCount()).toBe(1) // 保持
  })
})
