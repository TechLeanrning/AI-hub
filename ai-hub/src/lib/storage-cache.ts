// src/lib/storage-cache.ts
// M4: IntelItem 缓存 (PRD v1.4 §4.1.4, module-specs/M4-storage.md §4.2)
// 单文件 ~110 行: getCachedIntel/setCachedIntel + range/category query + TTL cleanup + pricing helper
// 不引入新依赖 (idb + fake-indexeddb 已装)

import type { IntelCategory, IntelItem } from '@/types/intel'
import type { PricingRecord } from '@/types/source'
import type { Event } from '@/types/event'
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

// === v2 Event 缓存 (proposal §2.5.3) ===
// 与 IntelItem 缓存并存, 双层共存:
//   - setCachedEvents: 批量 upsert (rankEvents 输出 Top N, 一次性写入)
//   - getEventsInRange: 按 evaluated_at 日期范围查 (BriefView 默认读这个)
//   - getTopEventsByScore: 按 final_score 降序 Top N (Daily Pick)
// 不触发 TTL 清理 (事件层生命周期独立, 由 cleanupOldEvents 单独管, 避免误删最新评估)

/**
 * 批量写入 Event[] (upsert)
 * - rankEvents 输出 Top N 后一次性写入
 * - 不触发 intel 的 TTL 清理 (两层独立)
 *
 * @param events rankEvents 输出 (已按 final_score desc 排序)
 */
export async function setCachedEvents(events: Event[]): Promise<void> {
  return safeCall('M4-cache', 'setCachedEvents', async () => {
    if (events.length === 0) return
    const db = await openDB()
    const tx = db.transaction('events', 'readwrite')
    for (const evt of events) {
      await tx.store.put(evt)
    }
    await tx.done
    log.info('events cached', { meta: { count: events.length } })
  }, undefined)
}

/**
 * v1.1.16: 跨轮去重写入 Event[] — 同 signature 事件覆盖更新 (保留旧 id)
 * - 背景: 每次 triggerFetch 重新聚类生成新 uuid, 同一事件多轮抓取 = 重复条目
 *   (手动抓取已存在, v1.1.16 自动抓取会放大; 用户 2026-08-01 拍板纳入)
 * - 语义: 同 signature → 保留旧 id (详情页 /event/:id 链接稳定), 用新轮数据覆盖;
 *         新 signature → 正常新增
 * - 不删除旧事件: 只合并本轮新事件与已存在的同事件, 历史其他事件保留
 *
 * @param events 本轮 rankEvents 输出 (Top N)
 */
export async function upsertEventsBySignature(events: Event[]): Promise<void> {
  return safeCall('M4-cache', 'upsertEventsBySignature', async () => {
    if (events.length === 0) return
    const db = await openDB()
    const tx = db.transaction('events', 'readwrite')
    // 已有 signature → id 映射 (同事件多次出现时保留最早 id)
    const sigMap = new Map<string, string>()
    let cursor = await tx.store.openCursor()
    while (cursor) {
      const existing = cursor.value as Event
      if (!sigMap.has(existing.signature)) {
        sigMap.set(existing.signature, existing.id)
      }
      cursor = await cursor.continue()
    }
    let updated = 0
    let added = 0
    for (const evt of events) {
      const existingId = sigMap.get(evt.signature)
      if (existingId !== undefined && existingId !== evt.id) {
        await tx.store.put({ ...evt, id: existingId })
        updated++
      } else {
        await tx.store.put(evt)
        added++
      }
    }
    await tx.done
    log.info('events upserted by signature', {
      meta: { count: events.length, added, updated }
    })
  }, undefined)
}

/**
 * 按 evaluated_at 日期范围查 Event[]
 * - date-only end (e.g. '2026-07-21') 自动追加 '\uFFFF' 兼容 full ISO (与 getIntelItemsInRange 同逻辑)
 *
 * @param start ISO 8601 date (e.g. '2026-07-21') 或 full ISO
 * @param end   ISO 8601 date 或 full ISO
 * @returns 按 evaluated_at 升序的 Event[] (BriefView 自己再排 final_score desc)
 */
export async function getEventsInRange(
  start: string,
  end: string
): Promise<Event[]> {
  return safeCall('M4-cache', 'getEventsInRange', async () => {
    const db = await openDB()
    const range = IDBKeyRange.bound(start, isDateOnly(end) ? end + '\uFFFF' : end)
    return await db.getAllFromIndex('events', 'by-date', range)
  }, [])
}

/**
 * 按 final_score 降序取 Top N Event
 * - 用 by-score 索引 + direction='prev' (降序)
 * - BriefView Daily Pick 默认读这个 (对齐圣经 §B.4 Top 10)
 *
 * @param limit 返 Top N, 默认 10
 */
export async function getTopEventsByScore(limit = 10): Promise<Event[]> {
  return safeCall('M4-cache', 'getTopEventsByScore', async () => {
    const db = await openDB()
    // by-score 索引默认升序, prev 方向 = 降序 (final_score 大 -> 小)
    const idx = db.transaction('events').store.index('by-score')
    const result: Event[] = []
    let cursor = await idx.openCursor(null, 'prev')
    while (cursor && result.length < limit) {
      result.push(cursor.value)
      cursor = await cursor.continue()
    }
    return result
  }, [])
}

/**
 * 清理 N 天前评估的 Event (TTL)
 * - 独立于 cleanupOldItems (IntelItem), 避免事件层被误清
 * - 默认 30 天
 * @returns 清理条数
 */
export async function cleanupOldEvents(olderThanDays = DEFAULT_TTL_DAYS): Promise<number> {
  return safeCall('M4-cache', 'cleanupOldEvents', async () => {
    const db = await openDB()
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString()
    const tx = db.transaction('events', 'readwrite')
    let count = 0
    let cursor = await tx.store.index('by-date').openCursor()
    while (cursor) {
      if (cursor.value.evaluated_at < cutoff) {
        await cursor.delete()
        count++
      }
      cursor = await cursor.continue()
    }
    await tx.done
    return count
  }, 0)
}

// === v1.1.43 Daily 抓取跨日增量 (2026-08-02, 省 LLM 配额) ===
// 每天 3AM 自动抓取时, 7 天窗口内已处理过的 raw (已跑 entity_extract + event_rank)
// 不再重复调 LLM。实现:
//   - getSeenRawUrls: 扫 events store, 收集全部 Event.sources[].raw.url (去重)
//   - normalizeRawUrl: 归一化 key (与 parser-classify dedupeByUrl 同规则),
//     保证存储侧 (getSeenRawUrls) 与消费侧 (intel.store filterUnseenRaw) 对齐
// 与 prefetch 去重逻辑一致: host+pathname 小写去 trailing slash

/**
 * v1.1.43: 归一化 raw URL 用于跨日增量比较 (与 parser-classify normalizeUrl 同规则)
 * - URL 解析成功: host + pathname 小写, 去 trailing slash
 * - URL 解析失败: 整段 url 小写 (fallback)
 * - query string 不去 (spec §6 v1 局限, 与 dedupe 保持一致)
 * @internal
 */
export function normalizeRawUrl(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname}`.toLowerCase().replace(/\/$/, '')
  } catch {
    return url.toLowerCase()
  }
}

/**
 * v1.1.43: 扫 events store, 收集已处理过的 raw URL 集合 (跨日增量过滤用)
 * - 语义: 每个 Event.sources[].raw.url 都代表一条已跑过 LLM (entity_extract + event_rank) 的原文
 * - 归一化: 统一经 normalizeRawUrl (host+pathname 小写去 trailing slash), 供 triggerFetchV2 过滤对齐
 * - 空 events store / IDB 失败 → 空 Set (首轮全量抓取, 失败隔离不阻塞)
 * @returns 已处理 raw URL 集合 (去重, normalized key)
 */
export async function getSeenRawUrls(): Promise<Set<string>> {
  return safeCall('M4-cache', 'getSeenRawUrls', async () => {
    const db = await openDB()
    const urls = new Set<string>()
    const tx = db.transaction('events')
    let cursor = await tx.store.openCursor()
    while (cursor) {
      const evt = cursor.value as Event
      for (const src of evt.sources ?? []) {
        if (src.raw && src.raw.url) {
          urls.add(normalizeRawUrl(src.raw.url))
        }
      }
      cursor = await cursor.continue()
    }
    await tx.done
    return urls
  }, new Set<string>())
}
