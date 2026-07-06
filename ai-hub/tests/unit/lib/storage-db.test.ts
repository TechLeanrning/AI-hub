// tests/unit/lib/storage-db.test.ts
// M4 storage-db 单元测试 (4 case, 覆盖目标 ≥ 85%)

import { describe, it, expect, beforeEach } from 'vitest'
import { openDB, resetDB } from '@/lib/storage-db'

// 每个测试前清库,避免状态污染
beforeEach(async () => {
  await resetDB()
})

describe('M4 storage-db', () => {
  it('openDB → 返回 IDBPDatabase 实例', async () => {
    const db = await openDB()
    expect(db).toBeDefined()
    expect(typeof db.put).toBe('function')
    expect(typeof db.get).toBe('function')
  })

  it('openDB 单例 → 二次调用返同一引用', async () => {
    const db1 = await openDB()
    const db2 = await openDB()
    expect(db1).toBe(db2)
  })

  it('openDB → 4 个 store (intel/queue/pricing/meta) 全部创建', async () => {
    const db = await openDB()
    const storeNames = Array.from(db.objectStoreNames)
    expect(storeNames).toEqual(expect.arrayContaining(['intel', 'queue', 'pricing', 'meta']))
  })

  it('resetDB → close + 真删库, 重新 openDB 是新实例', async () => {
    const db1 = await openDB()
    await db1.put('meta', { key: 'test', value: 'x', updatedAt: new Date().toISOString() })
    await resetDB()
    const db2 = await openDB()
    expect(db2).not.toBe(db1)
    // 新库是空的
    const r = await db2.get('meta', 'test')
    expect(r).toBeUndefined()
  })
})
