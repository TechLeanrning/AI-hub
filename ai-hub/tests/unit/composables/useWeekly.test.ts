// tests/unit/composables/useWeekly.test.ts
// M6 useWeekly composable: 透传 weekly.store

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const mockStore = {
  insights: [] as unknown[],
  current: null as unknown,
  loading: false,
  loadAll: vi.fn(),
  generate: vi.fn(),
  getById: vi.fn(),
  getOrGenerate: vi.fn()
}

vi.mock('@/stores/weekly.store', () => ({
  useWeeklyStore: () => mockStore
}))

import { useWeekly } from '@/composables/useWeekly'

describe('M6 useWeekly composable', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mockStore.insights = []
    mockStore.current = null
    mockStore.loading = false
  })

  it('exposes store state as computed refs', () => {
    mockStore.insights = [{ id: 'wi-1' }]
    mockStore.current = { id: 'wi-1' }
    mockStore.loading = true
    const r = useWeekly()
    expect(r.insights.value).toEqual([{ id: 'wi-1' }])
    expect(r.current.value).toEqual({ id: 'wi-1' })
    expect(r.loading.value).toBe(true)
  })

  it('loadAll → 透传', async () => {
    const r = useWeekly()
    await r.loadAll()
    expect(mockStore.loadAll).toHaveBeenCalledOnce()
  })

  it('generate → 透传', async () => {
    const r = useWeekly()
    await r.generate()
    expect(mockStore.generate).toHaveBeenCalledOnce()
  })

  it('getById → 透传', () => {
    mockStore.getById.mockReturnValueOnce({ id: 'wi-1' })
    const r = useWeekly()
    const result = r.getById('wi-1')
    expect(mockStore.getById).toHaveBeenCalledWith('wi-1')
    expect(result).toEqual({ id: 'wi-1' })
  })

  it('getOrGenerate → 透传 2 参数', async () => {
    mockStore.getOrGenerate.mockResolvedValueOnce({ id: 'wi-99' })
    const r = useWeekly()
    const result = await r.getOrGenerate('2026-06-29', '2026-07-05')
    expect(mockStore.getOrGenerate).toHaveBeenCalledWith('2026-06-29', '2026-07-05')
    expect(result).toEqual({ id: 'wi-99' })
  })
})
