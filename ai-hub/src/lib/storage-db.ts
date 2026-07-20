// src/lib/storage-db.ts
// M4: IndexedDB 连接 + schema 定义 (PRD v1.4 §4.1 §10.5, module-specs/M4-storage.md §4.1)
// 单文件 ~80 行: 4 store schema (intel/queue/pricing/meta) + 单例 openDB + closeDB + resetDB
// 不引入新依赖 (M0 锁包: idb + fake-indexeddb 已装)

import { openDB as openIDB, type IDBPDatabase, type DBSchema } from 'idb'
import type { IntelItem, IntelCategory, RawItem } from '@/types/intel'
import type { PricingRecord } from '@/types/source'

// === Schema 定义 (本模块的"宪法") ===

export type QueueStatus = 'pending' | 'processing' | 'done' | 'failed'

export interface QueueItem {
  id: string
  raw: RawItem
  enqueued_at: string
  priority: number
  attempts: number
  status: QueueStatus
  last_error?: string
  processed_at?: string
}

interface MetaValue {
  key: string
  value: unknown
  updatedAt: string
}

export interface AiHubSchema extends DBSchema {
  intel: {
    key: string
    value: IntelItem
    indexes: {
      'by-date': string
      'by-category': IntelCategory
      'by-score': number
    }
  }
  queue: {
    key: string
    value: QueueItem
    indexes: {
      'by-status': QueueStatus
      'by-priority': number
      'by-enqueued': string
    }
  }
  pricing: {
    key: string
    value: PricingRecord & { id: string }
    indexes: {
      'by-vendor': string
      'by-changed': string
    }
  }
  meta: {
    key: string
    value: MetaValue
  }
}

const DB_NAME = 'ai-hub'
const DB_VERSION = 1

// === 单例 dbPromise (避免重复连接) ===

let dbPromise: Promise<IDBPDatabase<AiHubSchema>> | null = null

/**
 * 打开 IndexedDB (单例)
 * 首次调用创建 schema, 后续调用返同一引用
 */
export async function openDB(): Promise<IDBPDatabase<AiHubSchema>> {
  if (dbPromise) return dbPromise
  dbPromise = openIDB<AiHubSchema>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      // intel store (M3 classify 输出)
      const intelStore = db.createObjectStore('intel', { keyPath: 'id' })
      intelStore.createIndex('by-date', 'fetched_at')
      intelStore.createIndex('by-category', 'category')
      intelStore.createIndex('by-score', 'score')

      // queue store (M2 抓取 → M3 解析的待解析队列)
      const queueStore = db.createObjectStore('queue', { keyPath: 'id' })
      queueStore.createIndex('by-status', 'status')
      queueStore.createIndex('by-priority', 'priority')
      queueStore.createIndex('by-enqueued', 'enqueued_at')

      // pricing store (M2c 价格监控)
      const pricingStore = db.createObjectStore('pricing', { keyPath: 'id' })
      pricingStore.createIndex('by-vendor', 'vendor')
      pricingStore.createIndex('by-changed', 'changedAt')

      // meta store (配额 + 缓存 + 配置)
      db.createObjectStore('meta', { keyPath: 'key' })
    }
  })
  return dbPromise
}

/**
 * 关闭 IndexedDB 连接 (释放 dbPromise 单例)
 * 配合测试 cleanup / Settings → 清空数据
 */
export async function closeDB(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise
    db.close()
    dbPromise = null
  }
}

/**
 * 真正删库 (配合 ?reset=db)
 * 先 close 再 delete, 确保清理彻底
 */
export async function resetDB(): Promise<void> {
  await closeDB()
  // indexedDB.deleteDatabase 在 happy-dom / fake-indexeddb / 真实浏览器都可用
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    req.onblocked = () => resolve() // 已被 close, 不会有 blocked
  })
}
