// tests/unit/stores/infra.store.test.ts
// M8 infra.store: 拉 Ark + Minimax 价格 → 入库 → 检测变化 → 刷新配额
// 全部 mock 外部依赖 (M2c fetch + M4 cache + M4 queue 配额)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { PricingRecord } from '@/types/source'

// === Mock 依赖 ===
const mockGetArk = vi.fn()
const mockGetMinimax = vi.fn()
vi.mock('@/lib/sources-pricing-ark', () => ({
  getArkPricing: (...args: unknown[]) => mockGetArk(...args)
}))
vi.mock('@/lib/sources-pricing-minimax', () => ({
  getMinimaxPricing: (...args: unknown[]) => mockGetMinimax(...args)
}))

const mockSave = vi.fn()
const mockGetLatest = vi.fn()
vi.mock('@/lib/storage-cache', () => ({
  savePricingRecord: (...args: unknown[]) => mockSave(...args),
  getLatestPricingForModel: (...args: unknown[]) => mockGetLatest(...args)
}))

const mockDetect = vi.fn()
vi.mock('@/lib/sources-pricing-utils', () => ({
  detectPriceChanges: (...args: unknown[]) => mockDetect(...args)
}))

const mockGetWeeklyCount = vi.fn()
const mockIncrementWeekly = vi.fn()
const mockResetWeekly = vi.fn()
vi.mock('@/lib/storage-queue', () => ({
  getWeeklySearchCount: (...args: unknown[]) => mockGetWeeklyCount(...args),
  incrementWeeklySearchCount: (...args: unknown[]) => mockIncrementWeekly(...args),
  resetWeeklyCountersIfNeeded: (...args: unknown[]) => mockResetWeekly(...args)
}))

import { useInfraStore } from '@/stores/infra.store'

// === 测试 ===
const arkRecord: PricingRecord = {
  vendor: 'ark',
  model: 'doubao-pro',
  inputPrice: 0.0032,
  outputPrice: 0.016,
  changedAt: '2026-07-03T00:00:00.000Z'
}

const minimaxRecord: PricingRecord = {
  vendor: 'minimax',
  model: 'M2.7',
  inputPrice: 0.001,
  outputPrice: 0.005,
  changedAt: '2026-07-03T00:00:00.000Z'
}

describe('M8 infra.store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    // 默认拉两边各 1 条
    mockGetArk.mockResolvedValue([arkRecord])
    mockGetMinimax.mockResolvedValue([minimaxRecord])
    // 默认无 previous
    mockGetLatest.mockResolvedValue(null)
    // 默认无变化
    mockDetect.mockResolvedValue([])
    // 默认配额 0
    mockGetWeeklyCount.mockResolvedValue(0)
    mockResetWeekly.mockResolvedValue(undefined)
  })

  describe('refresh', () => {
    it('happy path: 拉两边 → 入库 → previous 都存在 → detect 调 2 次', async () => {
      const arkPrev: PricingRecord = { ...arkRecord, inputPrice: 0.005 }
      const minimaxPrev: PricingRecord = { ...minimaxRecord, inputPrice: 0.002 }
      // 第一次调 (ark) 返 arkPrev, 第二次调 (minimax) 返 minimaxPrev
      mockGetLatest.mockResolvedValueOnce(arkPrev).mockResolvedValueOnce(minimaxPrev)
      // detect 各返 1 条带 delta
      mockDetect
        .mockResolvedValueOnce([{ ...arkRecord, delta: -0.36 }])
        .mockResolvedValueOnce([{ ...minimaxRecord, delta: -0.5 }])

      const store = useInfraStore()
      await store.refresh()

      // 拉两边
      expect(mockGetArk).toHaveBeenCalledOnce()
      expect(mockGetMinimax).toHaveBeenCalledOnce()
      // 入库 2 条
      expect(mockSave).toHaveBeenCalledTimes(2)
      expect(mockSave).toHaveBeenCalledWith(arkRecord)
      expect(mockSave).toHaveBeenCalledWith(minimaxRecord)
      // detect 调 2 次 (每条 record 各一次, previous 都存在)
      expect(mockDetect).toHaveBeenCalledTimes(2)
      // lastChanges 收集
      expect(store.lastChanges).toHaveLength(2)
      // 配额刷新
      expect(mockResetWeekly).toHaveBeenCalledOnce()
      expect(mockGetWeeklyCount).toHaveBeenCalledOnce()
      // 状态
      expect(store.arkPricing).toEqual([arkRecord])
      expect(store.minimaxPricing).toEqual([minimaxRecord])
      expect(store.loading).toBe(false)
    })

    it('previous 存在且变化 → lastChanges 收集', async () => {
      const prev: PricingRecord = { ...arkRecord, inputPrice: 0.005 }
      mockGetLatest.mockResolvedValueOnce(prev)
      const changed: PricingRecord = { ...arkRecord, delta: -0.36 }
      mockDetect.mockResolvedValueOnce([changed])

      const store = useInfraStore()
      await store.refresh()

      expect(mockDetect).toHaveBeenCalledWith([arkRecord], [prev], expect.anything())
      expect(store.lastChanges).toContainEqual(changed)
    })

    it('previous 不存在 → detect 不调, 入库但 lastChanges 空', async () => {
      mockGetLatest.mockResolvedValue(null) // 2 条都返 null

      const store = useInfraStore()
      await store.refresh()

      // 入库仍调 (2 条)
      expect(mockSave).toHaveBeenCalledTimes(2)
      // detect 不调 (M2c if (previous) 守门)
      expect(mockDetect).not.toHaveBeenCalled()
      expect(store.lastChanges).toHaveLength(0)
    })

    it('配额: used 反映 weeklyCount', async () => {
      mockGetWeeklyCount.mockResolvedValueOnce(5)

      const store = useInfraStore()
      await store.refresh()

      expect(store.minimaxQuota.used).toBe(5)
    })
  })

  describe('getPriceChanges', () => {
    it('返 lastChanges 引用', async () => {
      const store = useInfraStore()
      expect(store.getPriceChanges()).toEqual([])
      expect(store.getPriceChanges(7)).toEqual([]) // days 参数被忽略
    })
  })

  describe('bumpWeeklySearch', () => {
    it('调 M2b 配额 +1', async () => {
      mockIncrementWeekly.mockResolvedValueOnce(1)

      const store = useInfraStore()
      const result = await store.bumpWeeklySearch()

      expect(mockIncrementWeekly).toHaveBeenCalledOnce()
      expect(result).toBe(1)
    })
  })

  describe('refreshQuotas (公开方法)', () => {
    it('standalone 调用 → resetWeekly + getWeeklyCount', async () => {
      mockGetWeeklyCount.mockResolvedValueOnce(3)

      const store = useInfraStore()
      await store.refreshQuotas()

      expect(mockResetWeekly).toHaveBeenCalledOnce()
      expect(mockGetWeeklyCount).toHaveBeenCalledOnce()
      expect(store.minimaxQuota.used).toBe(3)
    })
  })
})
