// tests/unit/composables/useInfra.test.ts
// M7 useInfra composable: 包装 infra.store, 验证 6 state + 4 action 透传
// 全部 mock infra.store (跟 M5/M6 同款模式)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { PricingRecord } from '@/types/source'

const mockStore = {
  arkPricing: [] as PricingRecord[],
  minimaxPricing: [] as PricingRecord[],
  arkQuota: { used: 0, total: 20000 },
  minimaxQuota: { used: 0, total: 100, warningThreshold: 0.2 },
  lastChanges: [] as PricingRecord[],
  loading: false,
  refresh: vi.fn(),
  refreshQuotas: vi.fn(),
  getPriceChanges: vi.fn(),
  bumpWeeklySearch: vi.fn()
}

vi.mock('@/stores/infra.store', () => ({
  useInfraStore: () => mockStore
}))

import { useInfra } from '@/composables/useInfra'

describe('M7 useInfra composable', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockStore.arkPricing = []
    mockStore.minimaxPricing = []
    mockStore.arkQuota = { used: 0, total: 20000 }
    mockStore.minimaxQuota = { used: 0, total: 100, warningThreshold: 0.2 }
    mockStore.lastChanges = []
    mockStore.loading = false
  })

  it('exposes 6 store state as computed refs', () => {
    const ark: PricingRecord = { vendor: 'ark', model: 'doubao-pro', changedAt: '2026-07-07T00:00:00Z' }
    const minimax: PricingRecord = { vendor: 'minimax', model: 'M2.7', changedAt: '2026-07-07T00:00:00Z' }
    mockStore.arkPricing = [ark]
    mockStore.minimaxPricing = [minimax]
    mockStore.arkQuota = { used: 5000, total: 20000 }
    mockStore.minimaxQuota = { used: 30, total: 100, warningThreshold: 0.2 }
    mockStore.lastChanges = [ark]
    mockStore.loading = true

    const r = useInfra()

    expect(r.arkPricing.value).toEqual([ark])
    expect(r.minimaxPricing.value).toEqual([minimax])
    expect(r.arkQuota.value).toEqual({ used: 5000, total: 20000 })
    expect(r.minimaxQuota.value).toEqual({ used: 30, total: 100, warningThreshold: 0.2 })
    expect(r.lastChanges.value).toEqual([ark])
    expect(r.loading.value).toBe(true)
  })

  it('refresh → 透传 store.refresh', async () => {
    const r = useInfra()
    await r.refresh()
    expect(mockStore.refresh).toHaveBeenCalledOnce()
  })

  it('refreshQuotas → 透传 store.refreshQuotas', async () => {
    const r = useInfra()
    await r.refreshQuotas()
    expect(mockStore.refreshQuotas).toHaveBeenCalledOnce()
  })

  it('getPriceChanges(days=7) → 透传 days 参数', () => {
    mockStore.getPriceChanges.mockReturnValueOnce([])
    const r = useInfra()
    r.getPriceChanges(7)
    expect(mockStore.getPriceChanges).toHaveBeenCalledWith(7)
  })

  it('getPriceChanges() 不传 days → 透传 undefined', () => {
    mockStore.getPriceChanges.mockReturnValueOnce([])
    const r = useInfra()
    r.getPriceChanges()
    expect(mockStore.getPriceChanges).toHaveBeenCalledWith(undefined)
  })

  it('bumpWeeklySearch → 透传 + 返 number', async () => {
    mockStore.bumpWeeklySearch.mockResolvedValueOnce(3)
    const r = useInfra()
    const result = await r.bumpWeeklySearch()
    expect(mockStore.bumpWeeklySearch).toHaveBeenCalledOnce()
    expect(result).toBe(3)
  })

  it('arkQuota 默认 total=20000 (火山方舟 small 月配额)', () => {
    const r = useInfra()
    expect(r.arkQuota.value.total).toBe(20000)
  })

  it('minimaxQuota.warningThreshold 默认 0.2 (20% 剩余阈值, PRD §9.4)', () => {
    const r = useInfra()
    expect(r.minimaxQuota.value.warningThreshold).toBe(0.2)
  })
})
