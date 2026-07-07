// tests/unit/composables/useIntel.test.ts
// M5 useIntel composable: 包装 intel.store, 验证透传正确
// 全部 mock intel.store, composable 自身不调任何外部资源

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const mockStore = {
  items: [] as Array<{ id: string; title: string }>,
  loading: false,
  lastFetchAt: null as string | null,
  queueStats: { pending: 0, processing: 0, done: 0, failed: 0, total: 0 },
  triggerFetch: vi.fn(),
  loadFromStorage: vi.fn(),
  overrideScore: vi.fn(),
  filterByCategory: vi.fn(),
  classifyPending: vi.fn(),
  getById: vi.fn()
}

vi.mock('@/stores/intel.store', () => ({
  useIntelStore: () => mockStore
}))

import { useIntel } from '@/composables/useIntel'

describe('M5 useIntel composable', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockStore.items = []
    mockStore.loading = false
    mockStore.lastFetchAt = null
    mockStore.queueStats = { pending: 0, processing: 0, done: 0, failed: 0, total: 0 }
  })

  it('exposes store state as computed refs', () => {
    mockStore.items = [{ id: '1', title: 't1' }]
    mockStore.loading = true
    mockStore.lastFetchAt = '2026-07-07T00:00:00Z'
    mockStore.queueStats = { pending: 3, processing: 0, done: 0, failed: 0, total: 3 }

    const r = useIntel()

    expect(r.items.value).toEqual([{ id: '1', title: 't1' }])
    expect(r.loading.value).toBe(true)
    expect(r.lastFetchAt.value).toBe('2026-07-07T00:00:00Z')
    expect(r.queueStats.value).toEqual({ pending: 3, processing: 0, done: 0, failed: 0, total: 3 })
  })

  it('fetch → 透传 triggerFetch', async () => {
    const r = useIntel()
    await r.fetch()
    expect(mockStore.triggerFetch).toHaveBeenCalledOnce()
  })

  it('loadFromStorage → 透传 loadFromStorage', async () => {
    const r = useIntel()
    await r.loadFromStorage()
    expect(mockStore.loadFromStorage).toHaveBeenCalledOnce()
  })

  it('overrideScore → 透传 store.overrideScore', async () => {
    const r = useIntel()
    await r.overrideScore('intel-1', 9.0)
    expect(mockStore.overrideScore).toHaveBeenCalledWith('intel-1', 9.0)
  })

  it('filterByCategory → 透传 store.filterByCategory', () => {
    mockStore.filterByCategory.mockReturnValueOnce([{ id: 'l1', title: 't' }])
    const r = useIntel()
    const result = r.filterByCategory('L1')
    expect(mockStore.filterByCategory).toHaveBeenCalledWith('L1')
    expect(result).toEqual([{ id: 'l1', title: 't' }])
  })

  it('classifyPending → 透传 store.classifyPending', async () => {
    mockStore.classifyPending.mockResolvedValueOnce(3)
    const r = useIntel()
    const result = await r.classifyPending(5)
    expect(mockStore.classifyPending).toHaveBeenCalledWith(5)
    expect(result).toBe(3)
  })

  it('getById → 透传 store.getById', async () => {
    const target = { id: 'i-42', title: 't' }
    mockStore.getById.mockResolvedValueOnce(target)
    const r = useIntel()
    const result = await r.getById('i-42')
    expect(mockStore.getById).toHaveBeenCalledWith('i-42')
    expect(result).toBe(target)
  })
})
