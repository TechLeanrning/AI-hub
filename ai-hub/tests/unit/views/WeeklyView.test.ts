// tests/unit/views/WeeklyView.test.ts
// M7 WeeklyView: 装配 WeeklyList + 接 useWeekly + 透传 events
// smoke 测试: 不验 store 内部逻辑 (M8 已 cover), 只验 view 层接线

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, computed } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { WeeklyInsight } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  insights: null as unknown,
  loading: null as unknown,
  loadAll: vi.fn(),
  generate: vi.fn(),
  getById: vi.fn(),
  getOrGenerate: vi.fn(),
  routerPush: vi.fn()
}))

vi.mock('@/composables/useWeekly', () => ({
  useWeekly: () => ({
    insights: mocks.insights,
    current: computed(() => {
      const v = (mocks.insights as { value: WeeklyInsight[] }).value
      return v[0] ?? null
    }),
    loading: mocks.loading,
    loadAll: mocks.loadAll,
    generate: mocks.generate,
    getById: mocks.getById,
    getOrGenerate: mocks.getOrGenerate
  })
}))

// v1.1.1 加: router mock (WeeklyView.onOpen 调 router.push, 不再是 no-op stub)
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.routerPush }),
  useRoute: () => ({ params: {} })
}))

mocks.insights = ref<WeeklyInsight[]>([])
mocks.loading = ref(false)

import WeeklyView from '@/views/WeeklyView.vue'

const makeInsight = (id: string): WeeklyInsight => ({
  id,
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  markdown: `## week ${id}`,
  meta: {
    itemCount: 10,
    byCategory: { L0: 1, L1: 2, L2: 3, L3: 2, L4: 2 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: `tr-${id}`
})

describe('M7 WeeklyView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (生成本周按钮可见)
    ;(mocks.insights as { value: WeeklyInsight[] }).value = []
    ;(mocks.loading as { value: boolean }).value = false
    mocks.loadAll.mockReset()
    mocks.generate.mockReset()
  })

  it('渲染根节点 + 内含 weekly-list', () => {
    const w = mount(WeeklyView)
    expect(w.find('[data-test="weekly-view"]').exists()).toBe(true)
    expect(w.find('[data-test="weekly-list"]').exists()).toBe(true)
  })

  it('mount 时自动 loadAll', () => {
    mount(WeeklyView)
    expect(mocks.loadAll).toHaveBeenCalledOnce()
  })

  it('loading=true → 骨架屏', () => {
    ;(mocks.loading as { value: boolean }).value = true
    const w = mount(WeeklyView)
    expect(w.find('[data-test="loading"]').exists()).toBe(true)
  })

  it('insights=[] + loading=false → 显示空提示', () => {
    const w = mount(WeeklyView)
    expect(w.find('[data-test="empty"]').exists()).toBe(true)
    expect(w.text()).toContain('暂无周报')
  })

  it('generate-button click → store.generate', async () => {
    const w = mount(WeeklyView)
    const btn = w.find('[data-test="generate-button"]')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    expect(mocks.generate).toHaveBeenCalledOnce()
  })

  it('insights 非空 → 显示 weekly-card 列表', () => {
    ;(mocks.insights as { value: WeeklyInsight[] }).value = [makeInsight('wi-1')]
    const w = mount(WeeklyView)
    const cards = w.findAll('[data-test="weekly-card"]')
    expect(cards).toHaveLength(1)
  })

  it('WeeklyList open 事件 → router.push 到 /weekly/:id (v1.1.1 改: 之前是 no-op stub)', async () => {
    const w = mount(WeeklyView)
    const inner = w.find('[data-test="weekly-list"]')
    const weeklyList = inner.findComponent({ name: 'WeeklyList' })
    await weeklyList.vm.$emit('open', 'wi-123')
    expect(mocks.routerPush).toHaveBeenCalledWith({ name: 'weekly-detail', params: { id: 'wi-123' } })
  })
})
