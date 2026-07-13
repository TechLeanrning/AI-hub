// src/lib/storage-cache.ts
// M4: IntelItem 缓存 (PRD v1.4 §4.1.4, module-specs/M4-storage.md §4.2)
// 单文件 ~110 行: getCachedIntel/setCachedIntel + range/category query + TTL cleanup + pricing helper
// 不引入新依赖 (idb + fake-indexeddb 已装)

import type { IntelCategory, IntelItem } from '@/types/intel'
import type { PricingRecord } from '@/types/source'
import { openDB } from './storage-db'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'

const log = createLogger('M4-cache')

// === 对外接口 (spec §2 锁, 1.0) ===

export interface CacheOptions {
  ttlMs?: number
  maxItems?: number
}

const DEFAULT_TTL_DAYS = 30

// === IntelItem 缓存 ===

/**
 * 按 id 查单条 IntelItem
 * @returns 命中返 IntelItem, miss 返 null
 */
export async function getCachedIntel(id: string): Promise<IntelItem | null> {
  return safeCall('M4-cache', 'getCachedIntel', async () => {
    const db = await openDB()
    const item = await db.get('intel', id)
    return item ?? null
  }, null)
}

/**
 * 写入 IntelItem (upsert)
 * 触发 TTL 清理 (默认 30 天)
 */
export async function setCachedIntel(
  item: IntelItem,
  opts: CacheOptions = {}
): Promise<void> {
  return safeCall('M4-cache', 'setCachedIntel', async () => {
    const db = await openDB()
    await db.put('intel', item)
    const ttlDays = opts.ttlMs !== undefined ? Math.max(1, Math.floor(opts.ttlMs / (24 * 60 * 60 * 1000))) : DEFAULT_TTL_DAYS
    const cleaned = await cleanupOldItems(ttlDays)
    if (cleaned > 0) {
      log.info('cleaned old items', { meta: { count: cleaned, ttlDays } })
    }
  }, undefined)
}

/**
 * 按日期范围查 (by-date 索引)
 *
 * v1.1.1 修 (per proposal 2026-07-13-storage-cache-bound-fix):
 *   - `end` 是 date-only 格式 (e.g. '2026-07-13') 时, 追加 '\uFFFF' 后缀
 *     → IDB 字符串 lex: '2026-07-13\uFFFF' > '2026-07-13T08:05:53.069Z' (任何 full ISO)
 *   - 修 date-only 范围漏掉 full ISO fetched_at 的 bug (M3b parser-weekly 之前 0 条)
 *   - full ISO 端点 (intel.store 7d~now) 行为不变 (检测不命中, 走原路径)
 * @param start - ISO 8601 date (e.g. '2026-06-29') 或 full ISO (e.g. '2026-06-29T00:00:00.000Z')
 * @param end - ISO 8601 date (e.g. '2026-07-05') 或 full ISO
 */
export async function getIntelItemsInRange(
  start: string,
  end: string
): Promise<IntelItem[]> {
  return safeCall('M4-cache', 'getIntelItemsInRange', async () => {
    const db = await openDB()
    // v1.1.1 修: date-only end (len 10, no 'T') 追加 '\uFFFF' 兼容 full ISO fetched_at
    //   lex: '2026-07-13\uFFFF' (0xFFFF) > '2026-07-13T08:05:53.069Z' (0x54 at pos 10) → 包含
    const range = IDBKeyRange.bound(start, isDateOnly(end) ? end + '\uFFFF' : end)
    return await db.getAllFromIndex('intel', 'by-date', range)
  }, [])
}

/**
 * 检测字符串是否是 date-only ISO (YYYY-MM-DD, 长度 10)
 * v1.1.1 加 (per proposal 2026-07-13-storage-cache-bound-fix)
 * @internal
 */
function isDateOnly(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s)
}

/**
 * 按分类查 (by-category 索引)
 */
export async function getIntelItemsByCategory(
  cat: IntelCategory
): Promise<IntelItem[]> {
  return safeCall('M4-cache', 'getIntelItemsByCategory', async () => {
    const db = await openDB()
    return await db.getAllFromIndex('intel', 'by-category', cat)
  }, [])
}

/**
 * 清理 N 天前的过期 IntelItem
 * @returns 清理条数
 */
export async function cleanupOldItems(olderThanDays = DEFAULT_TTL_DAYS): Promise<number> {
  return safeCall('M4-cache', 'cleanupOldItems', async () => {
    const db = await openDB()
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString()
    const tx = db.transaction('intel', 'readwrite')
    let count = 0
    let cursor = await tx.store.index('by-date').openCursor()
    while (cursor) {
      if (cursor.value.fetched_at < cutoff) {
        await cursor.delete()
        count++
      }
      cursor = await cursor.continue()
    }
    await tx.done
    return count
  }, 0)
}

// === PricingRecord 存储 (M2c 共享) ===

/**
 * 写入价格记录 (key = `${vendor}:${model}:${changedAt}`)
 * id 字段展开到顶层以满足 schema `keyPath: 'id'` 要求
 */
export async function savePricingRecord(record: PricingRecord): Promise<void> {
  return safeCall('M4-cache', 'savePricingRecord', async () => {
    const db = await openDB()
    const id = `${record.vendor}:${record.model}:${record.changedAt}`
    // id 必须放顶层 (keyPath), 其他字段保持原状
    await db.put('pricing', { ...record, id })
  }, undefined)
}

/**
 * 查某 vendor + model 最新一条 PricingRecord
 * (按 by-vendor + by-changed 索引, 返 changedAt 最大)
 */
export async function getLatestPricingForModel(
  vendor: string,
  model: string
): Promise<PricingRecord | null> {
  return safeCall('M4-cache', 'getLatestPricingForModel', async () => {
    const db = await openDB()
    const all = await db.getAllFromIndex('pricing', 'by-vendor', vendor)
    const filtered = all.filter((r) => r.model === model)
    if (filtered.length === 0) return null
    return filtered.sort((a, b) => b.changedAt.localeCompare(a.changedAt))[0] ?? null
  }, null)
}
