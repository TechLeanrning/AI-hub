// tests/unit/stores/weekly.store.test.ts
// M8 weekly.store: 包装 M3b generateWeeklyInsight / getOrGenerateWeeklyInsight
// 加载走 IndexedDB meta store, mock getMeta 即可

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { WeeklyInsight } from '@/types/intel'

// === Mock 依赖 ===
const mockGenerate = vi.fn()
const mockGetOrGenerate = vi.fn()
vi.mock('@/lib/parser-weekly', () => ({
  generateWeeklyInsight: (...args: unknown[]) => mockGenerate(...args),
  getOrGenerateWeeklyInsight: (...args: unknown[]) => mockGetOrGenerate(...args)
}))

const mockGetMeta = vi.fn()
vi.mock('@/lib/storage-queue', () => ({
  getMeta: (...args: unknown[]) => mockGetMeta(...args)
}))

import { useWeeklyStore } from '@/stores/weekly.store'

// === 测试 ===
const sampleInsight: WeeklyInsight = {
  id: 'wi-1',
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  markdown: '# 周报\n\n内容',
  meta: {
    itemCount: 10,
    byCategory: { L0: 1, L1: 2, L2: 3, L3: 2, L4: 2 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: 'tr-1'
}

describe('M8 weekly.store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    // 默认 meta 空
    mockGetMeta.mockResolvedValue(null)
  })

  describe('loadAll', () => {
    it('meta 全空 → insights 留空', async () => {
      const store = useWeeklyStore()
      await store.loadAll()

      expect(store.insights).toHaveLength(0)
      expect(store.current).toBeNull()
      expect(store.loading).toBe(false)
    })

    it('扫到 2 篇 → 按 generated_at 倒序插入', async () => {
      const old: WeeklyInsight = { ...sampleInsight, id: 'old', generated_at: '2026-06-30T00:00:00.000Z' }
      const recent: WeeklyInsight = { ...sampleInsight, id: 'recent', generated_at: '2026-07-06T00:00:00.000Z' }
      // 按 key 命中 (不依赖 callCount, 因为 mock 内部 getMeta 是 promise 异步, 顺序不一定)
      mockGetMeta.mockImplementation(async (key: string) => {
        if (key.includes('2026-06-22__2026-06-28')) return old
        if (key.includes('2026-06-29__2026-07-05')) return recent
        return null
      })

      const store = useWeeklyStore()
      await store.loadAll()

      expect(store.insights).toHaveLength(2)
      expect(store.insights[0]?.id).toBe('recent') // 倒序, 新的在前
      expect(store.current?.id).toBe('recent')
    })

    it('loading 状态正确翻转', async () => {
      let loadingDuringLoad = false
      mockGetMeta.mockImplementationOnce(async () => {
        loadingDuringLoad = useWeeklyStore().loading
        return null
      })

      const store = useWeeklyStore()
      await store.loadAll()

      expect(loadingDuringLoad).toBe(true)
      expect(store.loading).toBe(false)
    })
  })

  describe('generate', () => {
    it('调 M3b, 头插结果', async () => {
      mockGenerate.mockResolvedValueOnce(sampleInsight)

      const store = useWeeklyStore()
      const result = await store.generate()

      expect(mockGenerate).toHaveBeenCalledOnce()
      expect(result).toEqual(sampleInsight)
      expect(store.insights).toHaveLength(1)
      expect(store.insights[0]?.id).toBe('wi-1')
    })

    it('重复 generate 同 id → 去重', async () => {
      mockGenerate.mockResolvedValue(sampleInsight)

      const store = useWeeklyStore()
      await store.generate()
      await store.generate()

      expect(store.insights).toHaveLength(1) // 不重复
    })
  })

  describe('getById', () => {
    it('命中 → 返对象', async () => {
      mockGenerate.mockResolvedValueOnce(sampleInsight)

      const store = useWeeklyStore()
      await store.generate()

      expect(store.getById('wi-1')).toEqual(sampleInsight)
    })

    it('miss → 返 null', async () => {
      const store = useWeeklyStore()
      expect(store.getById('non-existent')).toBeNull()
    })
  })

  describe('getOrGenerate', () => {
    it('调 M3b, 头插结果', async () => {
      mockGetOrGenerate.mockResolvedValueOnce(sampleInsight)

      const store = useWeeklyStore()
      const result = await store.getOrGenerate('2026-06-29', '2026-07-05')

      // M8 getOrGenerate 不传 options 第 3 参数 (v1 简化), 所以 M3b 也只接 2 个参数
      expect(mockGetOrGenerate).toHaveBeenCalledWith('2026-06-29', '2026-07-05')
      expect(result).toEqual(sampleInsight)
      expect(store.insights[0]?.id).toBe('wi-1')
    })
  })
})
