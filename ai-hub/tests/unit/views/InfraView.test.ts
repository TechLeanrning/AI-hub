// tests/unit/views/InfraView.test.ts
// M9 InfraView: 装配 5 个 M7 组件 + 接 useInfra composable
// smoke 测试: mount + 5 组件 data-test + refresh 触发 + changes 空时不渲染 alert

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { PricingRecord } from '@/types/source'

const mocks = vi.hoisted(() => ({
  arkPricing: null as unknown,
  minimaxPricing: null as unknown,
  arkQuota: null as unknown,
  minimaxQuota: null as unknown,
  lastChanges: null as unknown,
  loading: null as unknown,
  refresh: vi.fn(),
  refreshQuotas: vi.fn(),
  getPriceChanges: vi.fn(),
  bumpWeeklySearch: vi.fn()
}))

vi.mock('@/composables/useInfra', () => ({
  useInfra: () => ({
    arkPricing: mocks.arkPricing,
    minimaxPricing: mocks.minimaxPricing,
    arkQuota: mocks.arkQuota,
    minimaxQuota: mocks.minimaxQuota,
    lastChanges: mocks.lastChanges,
    loading: mocks.loading,
    refresh: mocks.refresh,
    refreshQuotas: mocks.refreshQuotas,
    getPriceChanges: mocks.getPriceChanges,
    bumpWeeklySearch: mocks.bumpWeeklySearch
  })
}))

mocks.arkPricing = ref<PricingRecord[]>([])
mocks.minimaxPricing = ref<PricingRecord[]>([])
mocks.arkQuota = ref({ used: 0, total: 20000, resetAt: undefined, warningThreshold: 0.2 })
mocks.minimaxQuota = ref({ used: 0, total: 100, warningThreshold: 0.2 })
mocks.lastChanges = ref<PricingRecord[]>([])
mocks.loading = ref(false)

import InfraView from '@/views/InfraView.vue'

const sampleRecord = (vendor: 'ark' | 'minimax', model: string): PricingRecord => ({
  vendor,
  model,
  inputPrice: 0.001,
  outputPrice: 0.002,
  contextWindow: 128000,
  changedAt: new Date().toISOString()
})

describe('M9 InfraView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ;(mocks.arkPricing as { value: PricingRecord[] }).value = []
    ;(mocks.minimaxPricing as { value: PricingRecord[] }).value = []
    ;(mocks.lastChanges as { value: PricingRecord[] }).value = []
    ;(mocks.loading as { value: boolean }).value = false
    mocks.refresh.mockReset()
  })

  it('渲染根节点 + 2 QuotaCard + Timeline + RefreshButton 存在', () => {
    const w = mount(InfraView)
    expect(w.find('[data-test="infra-view"]').exists()).toBe(true)
    const quotaCards = w.findAll('[data-test="quota-card"]')
    expect(quotaCards.length).toBe(2)
    expect(w.find('[data-test="pricing-timeline"]').exists()).toBe(true)
    expect(w.find('[data-test="refresh-pricing-button"]').exists()).toBe(true)
  })

  it('onMounted → 自动调 refresh', () => {
    mount(InfraView)
    expect(mocks.refresh).toHaveBeenCalledOnce()
  })

  it('lastChanges=[] → 不渲染 PricingChangeAlert', () => {
    const w = mount(InfraView)
    expect(w.find('[data-test="change-alert"]').exists()).toBe(false)
  })

  it('lastChanges 非空 → 渲染 PricingChangeAlert', () => {
    ;(mocks.lastChanges as { value: PricingRecord[] }).value = [sampleRecord('ark', 'm1')]
    const w = mount(InfraView)
    expect(w.find('[data-test="change-alert"]').exists()).toBe(true)
  })

  it('有 ark pricing 数据 → 渲染 PricingCard', () => {
    ;(mocks.arkPricing as { value: PricingRecord[] }).value = [sampleRecord('ark', 'doubao-pro')]
    const w = mount(InfraView)
    expect(w.text()).toContain('火山方舟 价格')
    expect(w.text()).toContain('doubao-pro')
  })
})
