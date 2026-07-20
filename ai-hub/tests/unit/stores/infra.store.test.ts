// tests/unit/stores/infra.store.test.ts
// M8 infra.store: v1.1.3 砍旧 ark/minimax pricing+quota 逻辑, 只剩 3 维度 LLM-driven 数据源
// 全部 mock 外部依赖 (M2c fetch)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { ModelRanking, VendorCampaign, PricingRecord } from '@/types/source'

// === Mock 依赖 ===
// v1.1.3: 砍 5 旧依赖: sources-pricing-ark / sources-pricing-minimax / storage-cache /
//         sources-pricing-utils / storage-queue (M4 weekly counter 不再用)
const mockGetLlmRanking = vi.fn()
const mockGetLlmCampaigns = vi.fn()
const mockGetLlmPricing = vi.fn()
const mockResetDailyQuota = vi.fn()
const mockGetDailyQuotaStatus = vi.fn()
vi.mock('@/lib/sources-ranking-llm', () => ({
  getLlmRanking: (...args: unknown[]) => mockGetLlmRanking(...args),
  getLlmCampaigns: (...args: unknown[]) => mockGetLlmCampaigns(...args),
  getLlmPricing: (...args: unknown[]) => mockGetLlmPricing(...args),
  // v1.1.3 dev 工具
  resetDailyQuota: (...args: unknown[]) => mockResetDailyQuota(...args),
  getDailyQuotaStatus: (...args: unknown[]) => mockGetDailyQuotaStatus(...args)
}))

import { useInfraStore } from '@/stores/infra.store'

// === 测试 fixtures ===
const sampleRanking: ModelRanking = {
  vendor: 'deepseek',
  model: 'deepseek-v3.1',
  dimension: 'coding',
  score: 10,
  reason: '代码强',
  source: 'llm',
  confidence: 0.9,
  generated_at: '2026-07-14T00:00:00Z'
}

const sampleCampaign: VendorCampaign = {
  vendor: 'deepseek',
  title: '新用户 $100 抵扣',
  summary: '注册即送 credits',
  audience: 'developer',
  deadline: '2026-08-31',
  link: 'https://deepseek.com/promo',
  type: 'credits',
  group: 'pricing',
  source: 'auto',
  confidence: 0.9,
  fetched_at: '2026-07-14T00:00:00Z'
}

const samplePricing: PricingRecord = {
  vendor: 'qwen',
  model: 'qwen-plus',
  inputPrice: 0.004,
  outputPrice: 0.012,
  changedAt: '2026-07-14T00:00:00Z',
  meta: { source: 'llm-fetched-v1.1.3' }
}

describe('M8 infra.store (v1.1.3)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockGetLlmRanking.mockResolvedValue([])
    mockGetLlmCampaigns.mockResolvedValue([])
    mockGetLlmPricing.mockResolvedValue([])
  })

  describe('initial state', () => {
    it('modelRanking / campaigns / llmPricing 默认 []', () => {
      const store = useInfraStore()
      expect(store.modelRanking).toEqual([])
      expect(store.campaigns).toEqual([])
      expect(store.llmPricing).toEqual([])
      expect(store.lastAutoRefresh).toBeNull()
      expect(store.loading).toBe(false)
    })
  })

  describe('refreshRanking', () => {
    it('调 getLlmRanking → 写入 store.modelRanking', async () => {
      mockGetLlmRanking.mockResolvedValueOnce([sampleRanking])

      const store = useInfraStore()
      await store.refreshRanking()

      expect(mockGetLlmRanking).toHaveBeenCalledOnce()
      expect(store.modelRanking).toEqual([sampleRanking])
    })

    it('getLlmRanking 抛错 → store.modelRanking 保持上次, 不抛', async () => {
      mockGetLlmRanking.mockRejectedValueOnce(new Error('boom'))

      const store = useInfraStore()
      // 不抛
      await expect(store.refreshRanking()).resolves.toBeUndefined()
      expect(store.modelRanking).toEqual([])
    })
  })

  describe('refreshCampaigns', () => {
    it('调 getLlmCampaigns → 写入 store.campaigns', async () => {
      mockGetLlmCampaigns.mockResolvedValueOnce([sampleCampaign])

      const store = useInfraStore()
      await store.refreshCampaigns()

      expect(mockGetLlmCampaigns).toHaveBeenCalledOnce()
      expect(store.campaigns).toEqual([sampleCampaign])
    })

    it('getLlmCampaigns 抛错 → store.campaigns 保持上次', async () => {
      mockGetLlmCampaigns.mockRejectedValueOnce(new Error('fail'))

      const store = useInfraStore()
      await expect(store.refreshCampaigns()).resolves.toBeUndefined()
      expect(store.campaigns).toEqual([])
    })
  })

  describe('refreshLlmPricing', () => {
    it('调 getLlmPricing → 写入 store.llmPricing', async () => {
      mockGetLlmPricing.mockResolvedValueOnce([samplePricing])

      const store = useInfraStore()
      await store.refreshLlmPricing()

      expect(mockGetLlmPricing).toHaveBeenCalledOnce()
      expect(store.llmPricing).toEqual([samplePricing])
    })
  })

  describe('refreshAll (orchestrator)', () => {
    it('并行 refreshRanking + refreshCampaigns + refreshLlmPricing → 3 个都调 + lastAutoRefresh 写时间戳', async () => {
      mockGetLlmRanking.mockResolvedValueOnce([sampleRanking])
      mockGetLlmCampaigns.mockResolvedValueOnce([sampleCampaign])
      mockGetLlmPricing.mockResolvedValueOnce([samplePricing])

      const store = useInfraStore()
      await store.refreshAll()

      expect(mockGetLlmRanking).toHaveBeenCalledOnce()
      expect(mockGetLlmCampaigns).toHaveBeenCalledOnce()
      expect(mockGetLlmPricing).toHaveBeenCalledOnce()
      expect(store.modelRanking).toEqual([sampleRanking])
      expect(store.campaigns).toEqual([sampleCampaign])
      expect(store.llmPricing).toEqual([samplePricing])
      expect(store.lastAutoRefresh).not.toBeNull()
      expect(new Date(store.lastAutoRefresh!).getTime()).toBeGreaterThan(0)
    })

    it('某 action 失败不影响其他 (并行 + 各 try/catch)', async () => {
      mockGetLlmRanking.mockRejectedValueOnce(new Error('ranking fail'))
      mockGetLlmCampaigns.mockResolvedValueOnce([sampleCampaign])
      mockGetLlmPricing.mockResolvedValueOnce([samplePricing])

      const store = useInfraStore()
      await expect(store.refreshAll()).resolves.toBeUndefined()
      expect(mockGetLlmCampaigns).toHaveBeenCalledOnce()
      expect(mockGetLlmPricing).toHaveBeenCalledOnce()
    })
  })

  describe('v1.1.3 删除: 旧 M7 字段不再暴露', () => {
    it('store 上没有 arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges', () => {
      const store = useInfraStore()
      expect((store as unknown as Record<string, unknown>).arkPricing).toBeUndefined()
      expect((store as unknown as Record<string, unknown>).minimaxPricing).toBeUndefined()
      expect((store as unknown as Record<string, unknown>).arkQuota).toBeUndefined()
      expect((store as unknown as Record<string, unknown>).minimaxQuota).toBeUndefined()
      expect((store as unknown as Record<string, unknown>).lastChanges).toBeUndefined()
    })

    it('store 上没有 refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch 旧 actions', () => {
      const store = useInfraStore()
      expect((store as unknown as Record<string, unknown>).refresh).toBeUndefined()
      expect((store as unknown as Record<string, unknown>).refreshQuotas).toBeUndefined()
      expect((store as unknown as Record<string, unknown>).getPriceChanges).toBeUndefined()
      expect((store as unknown as Record<string, unknown>).bumpWeeklySearch).toBeUndefined()
    })
  })
})