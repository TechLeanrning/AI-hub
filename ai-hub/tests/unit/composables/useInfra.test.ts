// tests/unit/composables/useInfra.test.ts
// M7 useInfra composable: v1.1.3 砍 9 旧 passthrough, 只剩 4 state + 4 action
// 全部 mock infra.store (跟 M5/M6 同款模式)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { ModelRanking, VendorCampaign, PricingRecord } from '@/types/source'

const mockStore = {
  // v1.1.3: 砍 arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges
  modelRanking: [] as ModelRanking[],
  campaigns: [] as VendorCampaign[],
  llmPricing: [] as PricingRecord[],
  lastAutoRefresh: null as string | null,
  loading: false,
  // v1.1.3: 砍 refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch
  refreshRanking: vi.fn(),
  refreshCampaigns: vi.fn(),
  refreshLlmPricing: vi.fn(),
  // v1.1.39: 定时专用 IfDue (refreshAll 已移除)
  refreshRankingIfDue: vi.fn(),
  refreshCampaignsIfDue: vi.fn(),
  refreshLlmPricingIfDue: vi.fn()
}

vi.mock('@/stores/infra.store', () => ({
  useInfraStore: () => mockStore
}))

import { useInfra } from '@/composables/useInfra'

describe('M7 useInfra composable (v1.1.3)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockStore.modelRanking = []
    mockStore.campaigns = []
    mockStore.llmPricing = []
    mockStore.lastAutoRefresh = null
    mockStore.loading = false
  })

  it('exposes 4 store state as computed refs (modelRanking / campaigns / llmPricing / lastAutoRefresh / loading)', () => {
    const ranking: ModelRanking = { vendor: 'deepseek', model: 'v3.1', dimension: 'coding', score: 10, reason: '强', source: 'llm', confidence: 0.9, generated_at: '2026-07-14T00:00:00Z' }
    const campaign: VendorCampaign = { vendor: 'deepseek', title: '送 $100', summary: '注册即送', audience: 'developer', link: 'https://x.com', type: 'credits', group: 'pricing', source: 'auto', confidence: 0.9, fetched_at: '2026-07-14T00:00:00Z' }
    const pricing: PricingRecord = { vendor: 'qwen', model: 'qwen-plus', inputPrice: 0.004, outputPrice: 0.012, changedAt: '2026-07-14T00:00:00Z' }
    mockStore.modelRanking = [ranking]
    mockStore.campaigns = [campaign]
    mockStore.llmPricing = [pricing]
    mockStore.lastAutoRefresh = '2026-07-14T03:00:00Z'
    mockStore.loading = true

    const r = useInfra()

    expect(r.modelRanking.value).toEqual([ranking])
    expect(r.campaigns.value).toEqual([campaign])
    expect(r.llmPricing.value).toEqual([pricing])
    expect(r.lastAutoRefresh.value).toBe('2026-07-14T03:00:00Z')
    expect(r.loading.value).toBe(true)
  })

  it('refreshRanking → 透传 store.refreshRanking', async () => {
    const r = useInfra()
    await r.refreshRanking()
    expect(mockStore.refreshRanking).toHaveBeenCalledOnce()
  })

  it('refreshCampaigns → 透传 store.refreshCampaigns', async () => {
    const r = useInfra()
    await r.refreshCampaigns()
    expect(mockStore.refreshCampaigns).toHaveBeenCalledOnce()
  })

  it('refreshLlmPricing → 透传 store.refreshLlmPricing', async () => {
    const r = useInfra()
    await r.refreshLlmPricing()
    expect(mockStore.refreshLlmPricing).toHaveBeenCalledOnce()
  })

  it('v1.1.39: refreshRankingIfDue → 透传 store.refreshRankingIfDue', async () => {
    const r = useInfra()
    await r.refreshRankingIfDue()
    expect(mockStore.refreshRankingIfDue).toHaveBeenCalledOnce()
  })

  it('v1.1.39: refreshCampaignsIfDue → 透传 store.refreshCampaignsIfDue', async () => {
    const r = useInfra()
    await r.refreshCampaignsIfDue()
    expect(mockStore.refreshCampaignsIfDue).toHaveBeenCalledOnce()
  })

  it('v1.1.39: refreshLlmPricingIfDue → 透传 store.refreshLlmPricingIfDue', async () => {
    const r = useInfra()
    await r.refreshLlmPricingIfDue()
    expect(mockStore.refreshLlmPricingIfDue).toHaveBeenCalledOnce()
  })

  it('v1.1.39: useInfra 返回对象上不再有 refreshAll', () => {
    const r = useInfra() as unknown as Record<string, unknown>
    expect(r.refreshAll).toBeUndefined()
  })

  it('v1.1.3 砍: useInfra 返回对象上没有 9 个旧字段', () => {
    const r = useInfra() as unknown as Record<string, unknown>
    // 旧 state
    expect(r.arkPricing).toBeUndefined()
    expect(r.minimaxPricing).toBeUndefined()
    expect(r.arkQuota).toBeUndefined()
    expect(r.minimaxQuota).toBeUndefined()
    expect(r.lastChanges).toBeUndefined()
    // 旧 actions
    expect(r.refresh).toBeUndefined()
    expect(r.refreshQuotas).toBeUndefined()
    expect(r.getPriceChanges).toBeUndefined()
    expect(r.bumpWeeklySearch).toBeUndefined()
  })
})