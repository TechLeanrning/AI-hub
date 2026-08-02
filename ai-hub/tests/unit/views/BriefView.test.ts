// tests/unit/views/BriefView.test.ts
// M7 BriefView: 装配 IntelList + 接 useIntel + 透传 events
// M9: onItemClick 改成 router.push('/insight/:id') (M9 路由装配完成)
// smoke 测试: 不验 store 内部逻辑 (M8 已 cover), 只验 view 层接线
//
// v2 (2026-07-21): BriefView 默认渲染 EventList, ?legacy=classify 回退 IntelList
//   - 现有 7 case 都是 v1 IntelList 接线测试, 保持 ?legacy=classify 跑 v1 路径
//   - v2 EventList 接线测试后续单独加 (Phase 4 不扩, 保 v1 覆盖率)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { IntelItem } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  items: null as unknown,
  events: null as unknown,
  loading: null as unknown,
  lastFetchAt: null as unknown,
  queueStats: null as unknown,
  fetch: vi.fn(),
  loadFromStorage: vi.fn(),
  loadEventsFromStorage: vi.fn(),
  // v1.1.39: 今日数据判定 (默认 false = 今天无数据, 保持既有 stale 测试语义)
  hasTodayData: vi.fn(),
  overrideScore: vi.fn(),
  filterByCategory: vi.fn(),
  classifyPending: vi.fn(),
  // v1.1.17: prefetch mock
  fetchPrefetchEvents: vi.fn()
}))

vi.mock('@/composables/useIntel', () => ({
  useIntel: () => ({
    items: mocks.items,
    events: mocks.events,
    loading: mocks.loading,
    lastFetchAt: mocks.lastFetchAt,
    queueStats: mocks.queueStats,
    fetch: mocks.fetch,
    loadFromStorage: mocks.loadFromStorage,
    loadEventsFromStorage: mocks.loadEventsFromStorage,
    hasTodayData: mocks.hasTodayData,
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

// v1.1.17: mock prefetch (默认 missing 降级, 不干扰既有 stale 逻辑)
vi.mock('@/lib/prefetch', () => ({
  fetchPrefetchEvents: (...args: unknown[]) => mocks.fetchPrefetchEvents(...args)
}))

mocks.items = ref<IntelItem[]>([])
mocks.events = ref<IntelItem[]>([])
mocks.loading = ref(false)
// v1.1.16: lastFetchAt 新鲜值 (现在) — 默认不触发 stale 自动抓取, 保持既有测试语义
mocks.lastFetchAt = ref<string | null>(new Date().toISOString())
mocks.queueStats = ref({ pending: 0, processing: 0, done: 0, failed: 0, total: 0 })

import BriefView from '@/views/BriefView.vue'

const itemsRef = () => mocks.items as { value: IntelItem[] }
const loadingRef = () => mocks.loading as { value: boolean }
const lastFetchAtRef = () => mocks.lastFetchAt as { value: string | null }
const queueStatsRef = () => mocks.queueStats as { value: { pending: number; processing: number; done: number; failed: number; total: number } }

// v2: 保存原始 URL, beforeEach 设 ?legacy=classify 强制走 v1 IntelList 路径
const originalHref = typeof window !== 'undefined' ? window.location.href : ''

describe('M7 BriefView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear() // v1.1.16: config.store 默认 daily, 清残留
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (刷新按钮可见)
    itemsRef().value = []
    loadingRef().value = false
    lastFetchAtRef().value = new Date().toISOString() // 新鲜 → 不 stale
    queueStatsRef().value = { pending: 0, processing: 0, done: 0, failed: 0, total: 0 }
    mocks.fetchPrefetchEvents.mockResolvedValue({ merged: false, reason: 'missing', eventCount: 0 })
    mocks.fetch.mockReset()
    mocks.loadFromStorage.mockReset()
    mocks.loadEventsFromStorage.mockReset()
    mocks.classifyPending.mockReset()
    // v1.1.39: 默认今天无数据 (走 stale 判定); 需要跳过自动抓取的用例单独 mock true
    mocks.hasTodayData.mockResolvedValue(false)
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

  describe('v1.1.16 stale 自动抓取', () => {
    it('lastFetchAt 为空 (从未抓过) → mount 后自动 fetch', async () => {
      lastFetchAtRef().value = null
      const w = mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).toHaveBeenCalledOnce()
      void w
    })

    it('lastFetchAt 新鲜 (现在) → 不自动 fetch', async () => {
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).not.toHaveBeenCalled()
    })

    it('lastFetchAt 过期 (2 天前, 默认 daily=24h) → 自动 fetch', async () => {
      const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
      lastFetchAtRef().value = twoDaysAgo
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).toHaveBeenCalledOnce()
    })
  })

  describe('v1.1.17 服务端预抓取', () => {
    it('prefetch 新鲜 (merged=true) + 今日有数据 → 跳过 stale 自动抓取 (省 LLM 配额)', async () => {
      lastFetchAtRef().value = null // 本来会 stale
      mocks.hasTodayData.mockResolvedValue(true)
      mocks.fetchPrefetchEvents.mockResolvedValue({ merged: true, reason: 'fresh', eventCount: 5 })
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).not.toHaveBeenCalled()
      expect(mocks.hasTodayData).toHaveBeenCalledOnce()
    })

    it('prefetch 降级 (missing) → 走今日数据判定 + 原 stale 逻辑 (lastFetchAt 空 → 自动抓)', async () => {
      lastFetchAtRef().value = null
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).toHaveBeenCalledOnce()
    })
  })

  describe('v1.1.39 今日数据去重 (当天有数据就不用更新)', () => {
    it('今天已有数据 (hasTodayData=true) → 即使 lastFetchAt 过期也不自动 fetch', async () => {
      lastFetchAtRef().value = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
      mocks.hasTodayData.mockResolvedValue(true)
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).not.toHaveBeenCalled()
    })

    it('今天已有数据 (hasTodayData=true) + 从未抓过 → 不自动 fetch', async () => {
      lastFetchAtRef().value = null
      mocks.hasTodayData.mockResolvedValue(true)
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).not.toHaveBeenCalled()
    })

    it('今天无数据 (hasTodayData=false) + lastFetchAt 过期 → 自动 fetch', async () => {
      lastFetchAtRef().value = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
      mocks.hasTodayData.mockResolvedValue(false)
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).toHaveBeenCalledOnce()
    })

    it('今天无数据 (hasTodayData=false) + lastFetchAt 新鲜 → 不自动 fetch', async () => {
      mocks.hasTodayData.mockResolvedValue(false)
      mount(BriefView)
      await flushPromises()
      expect(mocks.fetch).not.toHaveBeenCalled()
    })
  })
})
