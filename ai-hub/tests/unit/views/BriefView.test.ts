// tests/unit/views/BriefView.test.ts
// M7 BriefView: 装配 IntelList + 接 useIntel + 透传 events
// M9: onItemClick 改成 router.push('/insight/:id') (M9 路由装配完成)
// smoke 测试: 不验 store 内部逻辑 (M8 已 cover), 只验 view 层接线
//
// v2 (2026-07-21): BriefView 默认渲染 EventList, ?legacy=classify 回退 IntelList
//   - 现有 7 case 都是 v1 IntelList 接线测试, 保持 ?legacy=classify 跑 v1 路径
//   - v2 EventList 接线测试后续单独加 (Phase 4 不扩, 保 v1 覆盖率)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { IntelItem } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  items: null as unknown,
  events: null as unknown,
  loading: null as unknown,
  queueStats: null as unknown,
  fetch: vi.fn(),
  loadFromStorage: vi.fn(),
  loadEventsFromStorage: vi.fn(),
  overrideScore: vi.fn(),
  filterByCategory: vi.fn(),
  classifyPending: vi.fn()
}))

vi.mock('@/composables/useIntel', () => ({
  useIntel: () => ({
    items: mocks.items,
    events: mocks.events,
    loading: mocks.loading,
    queueStats: mocks.queueStats,
    fetch: mocks.fetch,
    loadFromStorage: mocks.loadFromStorage,
    loadEventsFromStorage: mocks.loadEventsFromStorage,
    overrideScore: mocks.overrideScore,
    filterByCategory: mocks.filterByCategory,
    classifyPending: mocks.classifyPending
  })
}))

// M9: mock vue-router useRouter 返 spy push
const pushSpy = vi.fn()
vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRouter: () => ({ push: pushSpy })
  }
})

mocks.items = ref<IntelItem[]>([])
mocks.events = ref<IntelItem[]>([])
mocks.loading = ref(false)
mocks.queueStats = ref({ pending: 0, processing: 0, done: 0, failed: 0, total: 0 })

import BriefView from '@/views/BriefView.vue'

const itemsRef = () => mocks.items as { value: IntelItem[] }
const loadingRef = () => mocks.loading as { value: boolean }
const queueStatsRef = () => mocks.queueStats as { value: { pending: number; processing: number; done: number; failed: number; total: number } }

// v2: 保存原始 URL, beforeEach 设 ?legacy=classify 强制走 v1 IntelList 路径
const originalHref = typeof window !== 'undefined' ? window.location.href : ''

describe('M7 BriefView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    itemsRef().value = []
    loadingRef().value = false
    queueStatsRef().value = { pending: 0, processing: 0, done: 0, failed: 0, total: 0 }
    mocks.fetch.mockReset()
    mocks.loadFromStorage.mockReset()
    mocks.loadEventsFromStorage.mockReset()
    mocks.classifyPending.mockReset()
    pushSpy.mockReset()
    // v2: 强制 v1 路径 (?legacy=classify), 现有 7 case 都验 IntelList 接线
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/?legacy=classify')
    }
  })

  afterEach(() => {
    // 恢复原始 URL, 避免污染其他测试
    if (typeof window !== 'undefined' && originalHref) {
      window.history.replaceState({}, '', originalHref)
    }
  })

  it('渲染根节点 + 内含 intel-list', () => {
    const w = mount(BriefView)
    expect(w.find('[data-test="brief-view"]').exists()).toBe(true)
    expect(w.find('[data-test="intel-list"]').exists()).toBe(true)
  })

  it('mount 时自动 loadFromStorage', () => {
    mount(BriefView)
    expect(mocks.loadFromStorage).toHaveBeenCalledOnce()
  })

  it('loading=true -> IntelList 渲染骨架屏', () => {
    loadingRef().value = true
    const w = mount(BriefView)
    expect(w.find('[data-test="loading"]').exists()).toBe(true)
  })

  it('refresh-button click -> store.fetch', async () => {
    const w = mount(BriefView)
    const inner = w.find('[data-test="intel-list"]')
    const refresh = inner.find('[data-test="refresh-button"]')
    expect(refresh.exists()).toBe(true)
    await refresh.trigger('click')
    expect(mocks.fetch).toHaveBeenCalledOnce()
  })

  it('IntelList fetch 事件 -> store.fetch', async () => {
    const w = mount(BriefView)
    const inner = w.find('[data-test="intel-list"]')
    const intelList = inner.findComponent({ name: 'IntelList' })
    await intelList.vm.$emit('fetch')
    expect(mocks.fetch).toHaveBeenCalledOnce()
  })

  it('IntelList classify-pending 事件 -> store.classifyPending(5)', async () => {
    const w = mount(BriefView)
    const inner = w.find('[data-test="intel-list"]')
    const intelList = inner.findComponent({ name: 'IntelList' })
    await intelList.vm.$emit('classify-pending')
    expect(mocks.classifyPending).toHaveBeenCalledWith(5)
  })

  it('IntelList item-click 事件 -> router.push("/insight/:id") (M9)', async () => {
    const w = mount(BriefView)
    const inner = w.find('[data-test="intel-list"]')
    const intelList = inner.findComponent({ name: 'IntelList' })
    await intelList.vm.$emit('item-click', 'i-1')
    expect(pushSpy).toHaveBeenCalledWith('/insight/i-1')
  })
})
