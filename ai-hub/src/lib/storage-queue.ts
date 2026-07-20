// src/lib/storage-queue.ts
// M4: 待解析队列 (PRD v1.4 §4.1.4, module-specs/M4-storage.md §4.3) + meta store 配额管理
// 单文件 ~120 行: enqueue/getNext/markProcessing/markDone/markFailed/cleanupQueue + meta + 配额
// 不引入新依赖 (idb + fake-indexeddb 已装)

import type { RawItem } from '@/types/intel'
import { openDB, type QueueItem } from './storage-db'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'

const log = createLogger('M4-queue')

// re-export 共享类型 (其他模块 import 时不用同时引 storage-db)
export type { QueueItem, QueueStatus } from './storage-db'

// 队列聚合统计类型 (getQueueStats 返回 + UI 组件 prop 用)
export type QueueStats = {
  pending: number
  processing: number
  done: number
  failed: number
  total: number
}

// === 对外接口 (spec §2 锁, 1.0) ===

// v1.1: 30 → 32, 跟 4 源 × maxItems=8 (M2a) + M8 consumeBatch(32) 对齐
//       入队硬上限 = batch 上限, 否则 32 条入队会被 cleanupQueue 丢 2 条
//       紧耦合: 加第 5 个源时, 这里要同步改 (或抽 batchSize 常量走 §10.11)
const DEFAULT_KEEP_LAST = 32
const MAX_ATTEMPTS = 3
const WEEKLY_RESET_MS = 7 * 24 * 60 * 60 * 1000

// === 队列操作 (日限流核心) ===

/**
 * 入队一条 RawItem
 * - 去重: 同 URL 不重复入队 (跨源同 URL 算重复, spec §6 锁定)
 * - 30 条硬上限 (cleanupQueue 自动)
 */
export async function enqueueRawItem(raw: RawItem, priority = 5): Promise<void> {
  return safeCall('M4-queue', 'enqueueRawItem', async () => {
    const db = await openDB()
    // 去重: 同 URL pending 不重复入队
    const pending = await db.getAllFromIndex('queue', 'by-status', 'pending')
    if (pending.some((q) => q.raw.url === raw.url)) {
      log.debug('duplicate, skip enqueue', { meta: { url: raw.url } })
      return
    }
    const item: QueueItem = {
      id: crypto.randomUUID(),
      raw,
      enqueued_at: new Date().toISOString(),
      priority,
      attempts: 0,
      status: 'pending'
    }
    await db.put('queue', item)
    log.info('enqueued', { meta: { id: item.id, source: raw.source, priority } })
    await cleanupQueue(DEFAULT_KEEP_LAST)
  }, undefined)
}

/**
 * 拉取下一批待解析
 * - priority 倒序 + enqueued_at 升序 (FIFO 兜底)
 */
export async function getNextQueued(limit = 1): Promise<QueueItem[]> {
  return safeCall('M4-queue', 'getNextQueued', async () => {
    const db = await openDB()
    const all = await db.getAllFromIndex('queue', 'by-status', 'pending')
    return all
      .sort((a, b) => {
        if (a.priority !== b.priority) return b.priority - a.priority
        return a.enqueued_at.localeCompare(b.enqueued_at)
      })
      .slice(0, limit)
  }, [])
}

/**
 * 标记 processing (取走后)
 */
export async function markProcessing(id: string): Promise<void> {
  return safeCall('M4-queue', 'markProcessing', async () => {
    const db = await openDB()
    const item = await db.get('queue', id)
    if (!item) return
    item.status = 'processing'
    await db.put('queue', item)
  }, undefined)
}

/**
 * 标记 done (解析成功)
 */
export async function markDone(id: string): Promise<void> {
  return safeCall('M4-queue', 'markDone', async () => {
    const db = await openDB()
    const item = await db.get('queue', id)
    if (!item) return
    item.status = 'done'
    item.processed_at = new Date().toISOString()
    await db.put('queue', item)
  }, undefined)
}

/**
 * 标记 failed (解析失败)
 * - attempts < 3 → 重新 pending 等下次重试
 * - attempts >= 3 → 永久 failed (人工 review)
 */
export async function markFailed(id: string, error: string): Promise<void> {
  return safeCall('M4-queue', 'markFailed', async () => {
    const db = await openDB()
    const item = await db.get('queue', id)
    if (!item) return
    item.attempts++
    item.last_error = error
    if (item.attempts >= MAX_ATTEMPTS) {
      item.status = 'failed'
    } else {
      item.status = 'pending'
    }
    await db.put('queue', item)
  }, undefined)
}

/**
 * 队列统计 (UI 展示用)
 */
export async function getQueueStats(): Promise<{
  pending: number
  processing: number
  done: number
  failed: number
  total: number
}> {
  return safeCall('M4-queue', 'getQueueStats', async () => {
    const db = await openDB()
    const [pending, processing, done, failed] = await Promise.all([
      db.countFromIndex('queue', 'by-status', 'pending'),
      db.countFromIndex('queue', 'by-status', 'processing'),
      db.countFromIndex('queue', 'by-status', 'done'),
      db.countFromIndex('queue', 'by-status', 'failed')
    ])
    return { pending, processing, done, failed, total: pending + processing + done + failed }
  }, { pending: 0, processing: 0, done: 0, failed: 0, total: 0 })
}

/**
 * 清理 done/failed 队列
 * - 按 processed_at 倒序保留最新 N 条
 * - 超量删除最旧的 (LRU 风格)
 */
export async function cleanupQueue(keepLastN = DEFAULT_KEEP_LAST): Promise<number> {
  return safeCall('M4-queue', 'cleanupQueue', async () => {
    const db = await openDB()
    const tx = db.transaction('queue', 'readwrite')
    const done = await tx.store.index('by-status').getAll('done')
    const failed = await tx.store.index('by-status').getAll('failed')
    const toClean = [...done, ...failed]
      .sort((a, b) =>
        (b.processed_at ?? b.enqueued_at).localeCompare(a.processed_at ?? a.enqueued_at)
      )
      .slice(keepLastN)
    for (const item of toClean) {
      await tx.store.delete(item.id)
    }
    await tx.done
    return toClean.length
  }, 0)
}

// === Meta store 通用接口 ===

/**
 * 读 meta (任意 key-value)
 */
export async function getMeta(key: string): Promise<unknown | null> {
  return safeCall('M4-queue', 'getMeta', async () => {
    const db = await openDB()
    const r = await db.get('meta', key)
    return r?.value ?? null
  }, null)
}

/**
 * 写 meta (任意 key-value, 自动带 updatedAt)
 */
export async function setMeta(key: string, value: unknown): Promise<void> {
  return safeCall('M4-queue', 'setMeta', async () => {
    const db = await openDB()
    await db.put('meta', { key, value, updatedAt: new Date().toISOString() })
  }, undefined)
}

// === 配额管理 (M2b 迁移用, spec §4.4) ===

/**
 * 取本周联网搜索次数
 * @returns 当前计数, 0 表示无记录
 */
export async function getWeeklySearchCount(): Promise<number> {
  const count = await getMeta('weeklySearchCount')
  return (count as number | null) ?? 0
}

/**
 * 联网搜索次数 +1
 * @returns 新计数
 */
export async function incrementWeeklySearchCount(): Promise<number> {
  const current = await getWeeklySearchCount()
  const next = current + 1
  await setMeta('weeklySearchCount', next)
  return next
}

/**
 * 周一 0:00 重置 (每 7 天, 简化版)
 * 实际生产应按自然周 (周一 0:00) 算, 当前简化: 距上次重置超过 7 天就重置
 */
export async function resetWeeklyCountersIfNeeded(): Promise<void> {
  const lastReset = await getMeta('lastWeeklyReset')
  const lastResetDate = lastReset ? new Date(lastReset as string) : new Date(0)
  const now = new Date()
  if (now.getTime() - lastResetDate.getTime() > WEEKLY_RESET_MS) {
    await setMeta('weeklySearchCount', 0)
    await setMeta('lastWeeklyReset', now.toISOString())
  }
}
