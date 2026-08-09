---
module: M4
name: Storage (IndexedDB + 缓存 + 待解析队列)
status: done
completed_at: 2026-07-06
version: 1.0.3
ai_modified_count: 6
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M4-storage (IndexedDB + 缓存 + 待解析队列)

> 注意: 本文档 v1.1.47 重写 (原文件编码损坏不可读)。接口以 `src/lib/storage-*.ts` 为准。

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-error-boundary.ts` (safeCall) + `lib/debug-flags.ts`
- **`idb` 库** (M0 已装 `^8.0.0`) — IndexedDB TypeScript-friendly 包装
- **`fake-indexeddb`** (M0 已装 `^6.0.0`) — vitest 测试环境 polyfill (setup.ts `import 'fake-indexeddb/auto'`)
- **`src/types/intel.ts`** — `IntelItem` / `RawItem` / `IntelCategory`
- **`src/types/source.ts`** — `PricingRecord`
- **`src/types/event.ts`** — `Event` (v2 事件层, v1.1.15+)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/storage-db.ts ===
export type QueueStatus = 'pending' | 'processing' | 'done' | 'failed'
export interface QueueItem { id: string; raw: RawItem; status: QueueStatus; priority: number; createdAt: string; error?: string }
export interface AiHubSchema extends DBSchema { intel / queue / pricing / meta / events }
export async function openDB(): Promise<IDBPDatabase<AiHubSchema>>
export async function closeDB(): Promise<void>
export async function resetDB(): Promise<void>

// === src/lib/storage-cache.ts ===
export interface CacheOptions { ttlDays?: number }
export async function getCachedIntel(id: string): Promise<IntelItem | null>
export async function setCachedIntel(item: IntelItem, opts?: CacheOptions): Promise<void>
export async function getIntelItemsInRange(start: string, end: string): Promise<IntelItem[]>
export async function getIntelItemsByCategory(category: IntelCategory, limit?: number): Promise<IntelItem[]>
export async function cleanupOldItems(olderThanDays?: number): Promise<number>
export async function savePricingRecord(record: PricingRecord): Promise<void>
export async function getLatestPricingForModel(vendor: string, model: string): Promise<PricingRecord | null>
export async function setCachedEvents(events: Event[]): Promise<void>
export async function upsertEventsBySignature(events: Event[]): Promise<void>   // v1.1.16 跨轮去重
export async function getEventsInRange(start: string, end: string): Promise<Event[]>
export async function getTopEventsByScore(limit?: number): Promise<Event[]>      // v1.1.39
export async function cleanupOldEvents(olderThanDays?: number): Promise<number>
export function normalizeRawUrl(url: string): string                              // v1.1.43 增量过滤 key
export async function getSeenRawUrls(): Promise<Set<string>>

// === src/lib/storage-queue.ts ===
export type { QueueItem, QueueStatus } from './storage-db'
export type QueueStats = { pending: number; processing: number; done: number; failed: number; total: number }
export async function enqueueRawItem(raw: RawItem, priority?: number): Promise<void>
export async function getNextQueued(limit?: number): Promise<QueueItem[]>
export async function markProcessing(id: string): Promise<void>
export async function markDone(id: string): Promise<void>
export async function markFailed(id: string, error: string): Promise<void>
export async function getQueueStats(): Promise<QueueStats>
export async function cleanupQueue(keepLastN?: number): Promise<number>   // 默认 30
export async function getMeta(key: string): Promise<unknown | null>
export async function setMeta(key: string, value: unknown): Promise<void>

// Meta store 通用
export async function getWeeklySearchCount(): Promise<number>
export async function incrementWeeklySearchCount(): Promise<number>
export async function resetWeeklyCountersIfNeeded(): Promise<void>
```

**关键契约**:

- **3 文件边界**: db (schema + 单例) / cache (IntelItem + pricing + events) / queue (待解析 + meta)
- **5 store schema**: intel / queue / pricing / meta / events — 升级时必须写 migration
- **`getWeeklySearchCount` / `incrementWeeklySearchCount` 走 IndexedDB meta store** (M2b 迁移) — 替代 v1 旧版 localStorage
- **跨模块依赖 (M4 → M3b / M2b)**:
  - M3b `getCachedWeeklyInsight` / `cacheWeeklyInsight` 内部调 M4 `getMeta` / `setMeta`
  - M3b `loadItemsForWeek` 内部调 M4 `getIntelItemsInRange`
  - M2b `getWeeklySearchCount` / `bumpWeeklySearchCount` 内部调 M4 (4 函数同步改异步)
- **failover**: 所有读 / 写都走 `safeCall`,失败 log + 返 fallback (空数组 / null / 0)
- **去重指纹 URL** (spec §6 锁定): 跨源同 URL 算重复, `normalizeRawUrl` (host+pathname 小写去 trailing slash)

## 3. 实现摘要

- **3 个独立文件**:
  - `storage-db.ts` (~160 行): 5 store schema + 单例 `dbPromise` + open/close/reset
  - `storage-cache.ts` (~340 行): IntelItem 6 函数 + pricing 2 函数 + events 5 函数 (v1.1.15+)
  - `storage-queue.ts` (~230 行): 队列 7 函数 + meta 2 函数 + 配额 3 函数
- **`fake-indexeddb/auto` 注入** — `tests/setup.ts` 顶部 1 行改动, polyfill globalThis.indexedDB + IDBKeyRange
- **`resetDB()` 真正删库** — close + `indexedDB.deleteDatabase('ai-hub')`, 配合 `?reset=db` URL 参数
- **v2 事件层 (v1.1.15+)**: events store + `upsertEventsBySignature` (signature 去重, 保留最早 id) + `getSeenRawUrls` (增量抓取跳过已处理 URL, v1.1.43)

## 4. 排查

- `?debug=M4` 看 storage 读写日志
- 测试: `npx vitest run tests/unit/lib/storage-*.test.ts tests/unit/stores`
- 常见: 队列卡 processing (超时无清理) / events 重复 (signature 冲突) / migration 缺失 (旧库打不开)

## 5. AI 协作约定

| 场景 | AI 应该 | 备注 |
|---|---|---|
| 新增 store | 改 AiHubSchema + 写 migration | 破坏性变更需 `resetDB` 说明 |
| 事件去重 | 用 `upsertEventsBySignature` | 不要手写遍历去重 |
| 增量抓取 | 用 `getSeenRawUrls` + `filterUnseenRaw` | intel.store triggerFetchV2 |
| 缓存读取 | 先 `readCacheStale` (infra) / 直读 IDB | LLM 配额守门见 infra-llm-shared |
