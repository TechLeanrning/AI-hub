// tests/unit/views/WeeklyDetailView.test.ts
// M9 (v1.1.1 提前实装) WeeklyDetailView: 路由 param.id → useWeekly → 渲染 WeeklyDetail
// smoke 测试: 不验 WeeklyDetail 内部 (M6 已 cover), 只验 view 层接线

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { WeeklyInsight } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  insights: null as unknown,
  loadAll: vi.fn(),
  getById: vi.fn(),
  routerPush: vi.fn(),
  routeId: 'wi-123' as string
}))

vi.mock('@/composables/useWeekly', () => ({
  useWeekly: () => ({
    insights: mocks.insights,
    loadAll: mocks.loadAll,
    getById: mocks.getById
  })
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mocks.routerPush }),
  useRoute: () => ({ params: { id: mocks.routeId } })
}))

mocks.insights = ref<WeeklyInsight[]>([])

import WeeklyDetailView from '@/views/WeeklyDetailView.vue'

const makeInsight = (id: string): WeeklyInsight => ({
  id,
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  markdown: `## week ${id}\n\n这是 ${id} 的详细内容, 至少应该 800 字.`,
  meta: {
    itemCount: 10,
    byCategory: { L0: 1, L1: 2, L2: 3, L3: 2, L4: 2 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: `tr-${id}`
})

describe('M9 WeeklyDetailView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ;(mocks.insights as { value: WeeklyInsight[] }).value = []
    mocks.loadAll.mockReset()
    mocks.getById.mockReset()
    mocks.routerPush.mockReset()
    mocks.routeId = 'wi-123'
  })

  it('命中 → 渲染 WeeklyDetail', async () => {
    const insight = makeInsight('wi-123')
    ;(mocks.insights as { value: WeeklyInsight[] }).value = [insight]
    mocks.getById.mockReturnValueOnce(insight)

    const w = mount(WeeklyDetailView)
    await flushPromises()

    expect(w.find('[data-test="weekly-detail"]').exists()).toBe(true)
    expect(w.text()).toContain('wi-123')
    expect(w.find('[data-test="not-found"]').exists()).toBe(false)
  })

  it('store 空 → 自动 loadAll (深链兼容)', async () => {
    mocks.loadAll.mockImplementationOnce(async () => {
      ;(mocks.insights as { value: WeeklyInsight[] }).value = [makeInsight('wi-123')]
    })
    mocks.getById.mockReturnValueOnce(makeInsight('wi-123'))

    const w = mount(WeeklyDetailView)
    await flushPromises()

    expect(mocks.loadAll).toHaveBeenCalledOnce()
    expect(w.find('[data-test="weekly-detail"]').exists()).toBe(true)
  })

  it('store 非空 → 不重复 loadAll (WeeklyView 已 load)', async () => {
    ;(mocks.insights as { value: WeeklyInsight[] }).value = [makeInsight('wi-123')]
    mocks.getById.mockReturnValueOnce(makeInsight('wi-123'))

    mount(WeeklyDetailView)
    await flushPromises()

    expect(mocks.loadAll).not.toHaveBeenCalled()
  })

  it('miss (id 不在 store) → 显示 not-found', async () => {
    mocks.getById.mockReturnValueOnce(null)

    const w = mount(WeeklyDetailView)
    await flushPromises()

    expect(w.find('[data-test="not-found"]').exists()).toBe(true)
    expect(w.text()).toContain('未找到该周报')
  })

  it('返回按钮 → router.push /weekly', async () => {
    ;(mocks.insights as { value: WeeklyInsight[] }).value = [makeInsight('wi-123')]
    mocks.getById.mockReturnValueOnce(makeInsight('wi-123'))

    const w = mount(WeeklyDetailView)
    await flushPromises()

    await w.find('[data-test="back-button"]').trigger('click')
    expect(mocks.routerPush).toHaveBeenCalledWith('/weekly')
  })

  // v1.1.1.2 修 (per bug 2026-07-13):
  //   WeeklyDetail 的 sticky action bar 内嵌 ← 返回按钮, 原 emit('back') 但 WeeklyDetailView 没绑定
  //   表现: 点内嵌按钮没反应 (用户能看到的"周报点击箭头返回没有用")
  //   修法: WeeklyDetailView @back="goBack" 透传到 router.push('/weekly')
  it('WeeklyDetail 内嵌 action-back 按钮 → router.push /weekly (@back 透传)', async () => {
    ;(mocks.insights as { value: WeeklyInsight[] }).value = [makeInsight('wi-123')]
    mocks.getById.mockReturnValueOnce(makeInsight('wi-123'))

    const w = mount(WeeklyDetailView)
    await flushPromises()

    // data-test="action-back" 是 WeeklyDetail sticky action bar 内的 ← 返回按钮 (与外层 back-button 区分)
    await w.find('[data-test="action-back"]').trigger('click')
    expect(mocks.routerPush).toHaveBeenCalledWith('/weekly')
  })
})