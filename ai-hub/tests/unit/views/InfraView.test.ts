// tests/unit/views/InfraView.test.ts
// M9 InfraView: v1.1.3 只装配 3 个新组件 (RankingList / CampaignList / PricingBoard)
// smoke 测试: mount + 3 组件 data-test + onMounted 调 refreshAll

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { ModelRanking, VendorCampaign, PricingRecord } from '@/types/source'

const mocks = vi.hoisted(() => ({
  // v1.1.3 砍 arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges
  // v1.1.3 砍 refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch
  loading: null as unknown,
  // v1.1.3 state
  modelRanking: null as unknown,
  campaigns: null as unknown,
  llmPricing: null as unknown,
  lastAutoRefresh: null as unknown,
  // v1.1.3 actions
  refreshRanking: vi.fn(),
  refreshCampaigns: vi.fn(),
  refreshLlmPricing: vi.fn(),
  refreshAll: vi.fn(),
  // v1.1.13: 初始化从 IndexedDB 读缓存回填 state (2026-08-01 补: v1.1.13 加 action 时未同步测试 mock)
  initFromCache: vi.fn(),
  // v1.1.3 dev 工具
  resetDailyQuota: vi.fn(),
  getDailyQuotaStatus: vi.fn().mockResolvedValue({ used: 0, limit: 30, resetAt: '2026-07-15T00:00:00Z' })
}))

vi.mock('@/composables/useInfra', () => ({
  useInfra: () => ({
    loading: mocks.loading,
    // v1.1.3
    modelRanking: mocks.modelRanking,
    campaigns: mocks.campaigns,
    llmPricing: mocks.llmPricing,
    lastAutoRefresh: mocks.lastAutoRefresh,
    refreshRanking: mocks.refreshRanking,
    refreshCampaigns: mocks.refreshCampaigns,
    refreshLlmPricing: mocks.refreshLlmPricing,
    refreshAll: mocks.refreshAll,
    initFromCache: mocks.initFromCache,
    resetDailyQuota: mocks.resetDailyQuota,
    getDailyQuotaStatus: mocks.getDailyQuotaStatus
  })
}))

mocks.loading = ref(false)
mocks.modelRanking = ref<ModelRanking[]>([])
mocks.campaigns = ref<VendorCampaign[]>([])
mocks.llmPricing = ref<PricingRecord[]>([])
mocks.lastAutoRefresh = ref<string | null>(null)

import InfraView from '@/views/InfraView.vue'

describe('M9 InfraView (v1.1.3)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ;(mocks.loading as { value: boolean }).value = false
    ;(mocks.modelRanking as { value: ModelRanking[] }).value = []
    ;(mocks.campaigns as { value: VendorCampaign[] }).value = []
    ;(mocks.llmPricing as { value: PricingRecord[] }).value = []
    ;(mocks.lastAutoRefresh as { value: string | null }).value = null
    mocks.refreshAll.mockReset()
    mocks.refreshRanking.mockReset()
    mocks.refreshCampaigns.mockReset()
    mocks.refreshLlmPricing.mockReset()
  })

  it('渲染根节点 + RankingList + CampaignList + PricingBoard 3 个 section 都存在', () => {
    const w = mount(InfraView)
    expect(w.find('[data-test="infra-view"]').exists()).toBe(true)
    expect(w.find('[data-test="ranking-section"]').exists()).toBe(true)
    expect(w.find('[data-test="campaigns-section"]').exists()).toBe(true)
    expect(w.find('[data-test="pricing-board-section"]').exists()).toBe(true)
  })

  it('v1.1.3 砍: 不再有 quota-card / pricing-timeline / refresh-pricing-button / change-alert', () => {
    const w = mount(InfraView)
    expect(w.find('[data-test="quota-card"]').exists()).toBe(false)
    expect(w.find('[data-test="pricing-timeline"]').exists()).toBe(false)
    expect(w.find('[data-test="refresh-pricing-button"]').exists()).toBe(false)
    expect(w.find('[data-test="change-alert"]').exists()).toBe(false)
  })

  it('v1.1.4: 不再 onMounted 自动 refreshAll — 进页面默认不调 LLM', () => {
    mount(InfraView)
    expect(mocks.refreshAll).not.toHaveBeenCalled()
    expect(mocks.refreshRanking).not.toHaveBeenCalled()
    expect(mocks.refreshCampaigns).not.toHaveBeenCalled()
    expect(mocks.refreshLlmPricing).not.toHaveBeenCalled()
  })

  // v1.1.5: 页面级 "刷新全部" 按钮 — 一次点击并行刷 3 section (解决 "没有同步刷新" 反馈)
  it('v1.1.5: header 有 "刷新全部" 按钮 → 点击触发 refreshAll', async () => {
    mocks.refreshAll.mockResolvedValue(undefined)
    const w = mount(InfraView)
    const btn = w.find('[data-test="refresh-all-btn"]')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toContain('刷新全部')

    await btn.trigger('click')
    expect(mocks.refreshAll).toHaveBeenCalledOnce()
  })

  it('v1.1.5: loading=true → "刷新全部" 按钮禁用', async () => {
    ;(mocks.loading as { value: boolean }).value = true
    const w = mount(InfraView)
    const btn = w.find('[data-test="refresh-all-btn"]')
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.text()).toContain('刷新中...')
  })

  // v1.1.5: PricingBoard 绑了 refresh → click 应触发 refreshLlmPricing
  it('v1.1.5: PricingBoard refresh 按钮 → 触发 refreshLlmPricing', async () => {
    mocks.refreshLlmPricing.mockResolvedValue(undefined)
    const w = mount(InfraView)
    const btn = w.find('[data-test="pricing-refresh-btn"]')
    expect(btn.exists()).toBe(true)

    await btn.trigger('click')
    expect(mocks.refreshLlmPricing).toHaveBeenCalledOnce()
  })

  it('lastAutoRefresh 非空 → header 显示时间', () => {
    ;(mocks.lastAutoRefresh as { value: string | null }).value = '2026-07-14T03:00:00Z'
    const w = mount(InfraView)
    expect(w.text()).toContain('上次自动刷新')
    expect(w.text()).toContain('2026-07-14T03:00:00Z')
  })
})