# 模块规格: M4-storage (IndexedDB + 缓存 + 待解析队列)

> **模块**: M4-storage
> **依赖**: M0 (脚手架)
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §4.1 §9 §10.5

---

## 1. 输入依赖

- **M0-bootstrap** — `createLogger`, `safeCall`, `?reset=db` 工具
- `idb` 库 (已在 M0 锁定依赖)
- **types/intel.ts** — `IntelItem` / `RawItem` / `QueueItem` / `PricingRecord`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/storage-db.ts ===
export async function openDB(): Promise<IDBPDatabase<AiHubSchema>>
export async function closeDB(): Promise<void>
export async function resetDB(): Promise<void>    // 配合 ?reset=db

// === src/lib/storage-cache.ts ===
export interface CacheOptions {
  ttlMs?: number                      // 默认 24h
  maxItems?: number                   // 默认 1000
}

export async function getCachedIntel(id: string): Promise<IntelItem | null>
export async function setCachedIntel(item: IntelItem, opts?: CacheOptions): Promise<void>
export async function getIntelItemsInRange(start: string, end: string): Promise<IntelItem[]>
export async function getIntelItemsByCategory(cat: IntelCategory): Promise<IntelItem[]>
export async function cleanupOldItems(olderThanDays?: number): Promise<number>  // 返回清理数

// === src/lib/storage-queue.ts (v1.3 新增,日限流核心) ===
export type QueueStatus = 'pending' | 'processing' | 'done' | 'failed'

export interface QueueItem {
  id: string                          // UUID
  raw: RawItem
  enqueued_at: string
  priority: number                    // 0-10
  attempts: number
  status: QueueStatus
  last_error?: string
  processed_at?: string
}

export async function enqueueRawItem(raw: RawItem, priority?: number): Promise<void>
export async function getNextQueued(limit?: number): Promise<QueueItem[]>
export async function markProcessing(id: string): Promise<void>
export async function markDone(id: string): Promise<void>
export async function markFailed(id: string, error: string): Promise<void>
export async function getQueueStats(): Promise<{
  pending: number; processing: number; done: number; failed: number; total: number
}>
export async function cleanupQueue(keepLastN?: number): Promise<number>  // 默认 30

// === PricingRecord 存储 (M2c 用) ===
export async function savePricingRecord(record: PricingRecord): Promise<void>
export async function getLatestPricingForModel(vendor: string, model: string): Promise<PricingRecord | null>
```

---

## 3. 文件结构

```
src/lib/
├── storage-db.ts        # IndexedDB 连接 + schema 定义
├── storage-cache.ts     # IntelItem 缓存 (get/set/range/category)
└── storage-queue.ts     # 待解析队列 (日限流核心)
```

---

## 4. 关键实现细节

### 4.1 storage-db.ts (schema 定义)

**使用 `idb` 库 (TypeScript-friendly IndexedDB 包装)**:

```typescript
import { openDB, type IDBPDatabase, type DBSchema } from 'idb'

interface AiHubSchema extends DBSchema {
  intel: {
    key: string                        // IntelItem.id
    value: IntelItem
    indexes: {
      'by-date': string                // fetched_at
      'by-category': IntelCategory
      'by-score': number
    }
  }
  queue: {
    key: string                        // QueueItem.id
    value: QueueItem
    indexes: {
      'by-status': QueueStatus
      'by-priority': number
      'by-enqueued': string
    }
  }
  pricing: {
    key: string                        // `${vendor}:${model}:${changedAt}`
    value: PricingRecord
    indexes: {
      'by-vendor': string
      'by-changed': string
    }
  }
  meta: {
    key: string                        // 'lastFetch' / 'weeklySearchCount' 等
    value: { value: unknown; updatedAt: string }
  }
}

let dbPromise: Promise<IDBPDatabase<AiHubSchema>> | null = null

export async function openDB(): Promise<IDBPDatabase<AiHubSchema>> {
  if (dbPromise) return dbPromise
  dbPromise = openDB<AiHubSchema>('ai-hub', 1, {
    upgrade(db) {
      const intelStore = db.createObjectStore('intel', { keyPath: 'id' })
      intelStore.createIndex('by-date', 'fetched_at')
      intelStore.createIndex('by-category', 'category')
      intelStore.createIndex('by-score', 'score')
      
      const queueStore = db.createObjectStore('queue', { keyPath: 'id' })
      queueStore.createIndex('by-status', 'status')
      queueStore.createIndex('by-priority', 'priority')
      queueStore.createIndex('by-enqueued', 'enqueued_at')
      
      const pricingStore = db.createObjectStore('pricing', { keyPath: 'id' })
      pricingStore.createIndex('by-vendor', 'vendor')
      pricingStore.createIndex('by-changed', 'changedAt')
      
      db.createObjectStore('meta', { keyPath: 'key' })
    }
  })
  return dbPromise
}

export async function resetDB(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise
    db.close()
    dbPromise = null
  }
  await indexedDB.deleteDatabase('ai-hub')
}
```

### 4.2 storage-cache.ts (IntelItem 缓存)

```typescript
export async function setCachedIntel(
  item: IntelItem, 
  opts: CacheOptions = {}
): Promise<void> {
  const log = createLogger('M4-cache')
  return safeCall('M4-cache', 'setCachedIntel', async () => {
    const db = await openDB()
    await db.put('intel', item)
    
    // TTL 清理
    const ttlMs = opts.ttlMs ?? 24 * 60 * 60 * 1000
    const cleaned = await cleanupOldItems(Math.floor(ttlMs / (24 * 60 * 60 * 1000)))
    if (cleaned > 0) log.info('cleaned old items', { count: cleaned })
  })
}

export async function getIntelItemsInRange(
  start: string, 
  end: string
): Promise<IntelItem[]> {
  return safeCall('M4-cache', 'getIntelItemsInRange', async () => {
    const db = await openDB()
    const range = IDBKeyRange.bound(start, end)
    return await db.getAllFromIndex('intel', 'by-date', range)
  }, [])
}

export async function cleanupOldItems(olderThanDays = 30): Promise<number> {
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
}
```

### 4.3 storage-queue.ts (⭐ 日限流核心)

**核心逻辑** (PRD §4.1.4):

```typescript
export async function enqueueRawItem(raw: RawItem, priority = 5): Promise<void> {
  const log = createLogger('M4-queue')
  return safeCall('M4-queue', 'enqueueRawItem', async () => {
    const db = await openDB()
    
    // 去重:同一 URL 不重复入队
    const existing = await db.getAllFromIndex('queue', 'by-status', 'pending')
    if (existing.some(q => q.raw.url === raw.url)) {
      log.debug('duplicate, skip enqueue', { url: raw.url })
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
    log.info('enqueued', { id: item.id, source: raw.source, priority })
    
    // 30 条硬上限
    await cleanupQueue(30)
  })
}

export async function getNextQueued(limit = 1): Promise<QueueItem[]> {
  const db = await openDB()
  // priority 倒序 + enqueued_at 升序 (FIFO 兜底)
  const all = await db.getAllFromIndex('queue', 'by-status', 'pending')
  return all
    .sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority
      return a.enqueued_at.localeCompare(b.enqueued_at)
    })
    .slice(0, limit)
}

export async function markDone(id: string): Promise<void> {
  const db = await openDB()
  const item = await db.get('queue', id)
  if (!item) return
  item.status = 'done'
  item.processed_at = new Date().toISOString()
  await db.put('queue', item)
}

export async function markFailed(id: string, error: string): Promise<void> {
  const db = await openDB()
  const item = await db.get('queue', id)
  if (!item) return
  item.attempts++
  item.last_error = error
  
  if (item.attempts >= 3) {
    item.status = 'failed'
  } else {
    // 重新入 pending 等下次重试
    item.status = 'pending'
  }
  await db.put('queue', item)
}

export async function cleanupQueue(keepLastN = 30): Promise<number> {
  const db = await openDB()
  const tx = db.transaction('queue', 'readwrite')
  
  // 处理完成的 (done/failed) 按时间倒序保留最新 N 条
  const done = await tx.store.index('by-status').getAll('done')
  const failed = await tx.store.index('by-status').getAll('failed')
  const toClean = [...done, ...failed]
    .sort((a, b) => (b.processed_at ?? b.enqueued_at).localeCompare(a.processed_at ?? a.enqueued_at))
    .slice(keepLastN)
  
  for (const item of toClean) {
    await tx.store.delete(item.id)
  }
  await tx.done
  return toClean.length
}
```

### 4.4 配额管理 (meta store)

```typescript
export async function getMeta(key: string): Promise<unknown | null> {
  const db = await openDB()
  const r = await db.get('meta', key)
  return r?.value ?? null
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDB()
  await db.put('meta', { key, value, updatedAt: new Date().toISOString() })
}

// 用例:
export async function getWeeklySearchCount(): Promise<number> {
  const count = await getMeta('weeklySearchCount')
  return (count as number) ?? 0
}

export async function incrementWeeklySearchCount(): Promise<number> {
  const current = await getWeeklySearchCount()
  const next = current + 1
  await setMeta('weeklySearchCount', next)
  return next
}

// 每周一 0:00 重置
export async function resetWeeklyCountersIfNeeded(): Promise<void> {
  const lastReset = await getMeta('lastWeeklyReset')
  const lastResetDate = lastReset ? new Date(lastReset as string) : new Date(0)
  const now = new Date()
  
  // 如果距离上次重置已过 7 天
  if (now.getTime() - lastResetDate.getTime() > 7 * 24 * 60 * 60 * 1000) {
    await setMeta('weeklySearchCount', 0)
    await setMeta('lastWeeklyReset', now.toISOString())
  }
}
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `storage-db.test.ts` | openDB / resetDB (用 fake-indexeddb) |
| `storage-cache.test.ts` | set/get/range/category/TTL 清理 |
| `storage-queue.test.ts` | enqueue/getNext/markDone/markFailed/30 条上限/重试 3 次 → failed |
| `cleanup.test.ts` | 各种边界 case |

**fake-indexeddb**: M0 锁定依赖列表有 (`happy-dom` 提供),实际需要 `fake-indexeddb` 库 — **M0 阶段需补依赖**。

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **fake-indexeddb 依赖** M0 锁定列表没列,需要在 M0 实施时补 (PR §10.11 例外 — 基础设施类必要)
- **IDBKeyRange** 不是 TS 内置类型,要 `import { IDBKeyRange } from 'fake-indexeddb'`
- **并发写 IndexedDB** 必须用 transaction 包装,否则数据竞争
- **TTL 30 天** 是硬上限,可在 Settings 调
- **去重按 URL** 跨源同 URL 算重复
- **重试 3 次** 超过转 failed,可人工 review (v1 UI 不实现,v2 加)
- **优先级 0-10** 抓取时可设 (例:L0 候选 = 10,L3 候选 = 5)

---

## 7. 自检清单

```
□ 3 个文件按 §3 布局
□ Schema 定义与 §2 接口一致
□ 队列 30 条上限 + 重试 3 次逻辑实现
□ fake-indexeddb 已加到 M0 依赖 (本次需补)
□ ?reset=db 时 IndexedDB 真被清空
□ 单测用 fake-indexeddb 全部通过
□ docs/handoff/M4-storage.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/storage-{db,cache,queue}.ts` |
| 测试 | `tests/unit/lib/storage-*.test.ts` (4 个文件) |
| Handoff | `docs/handoff/M4-storage.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.1.4 待解析队列、§9.4 日限流
>
> **重要**: 实施 M0 时需补 fake-indexeddb 依赖 (走 §10.11 例外)