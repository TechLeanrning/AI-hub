// tests/unit/views/HomeView.test.ts
// M9 HomeView: 欢迎页 (圣经 §A 定位 + K.5a 四问入口)
// smoke 测试: mount + 4 router-link + 系统状态摘要 (3 store 摘要数)
//
// v1.1.3 改造: arkQuota 已砍, 第 3 张状态卡改 llmPricing (LLM 抓取价格记录数)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { routerStubs } from '../../helpers/vue-router-stub'

const mocks = vi.hoisted(() => ({
  // v1.1.18: HomeView 系统状态改显示 events (v2 默认流程), items 不再使用
  events: null as unknown,
  insights: null as unknown,
  llmPricing: null as unknown
}))

vi.mock('@/composables/useIntel', () => ({
  useIntel: () => ({
    events: mocks.events
  })
}))

vi.mock('@/composables/useWeekly', () => ({
  useWeekly: () => ({
    insights: mocks.insights
  })
}))

vi.mock('@/composables/useInfra', () => ({
  useInfra: () => ({
    llmPricing: mocks.llmPricing
  })
}))

mocks.events = ref<Array<{ id: string }>>([])
mocks.insights = ref<Array<{ id: string }>>([])
mocks.llmPricing = ref<Array<{ id: string }>>([])

import HomeView from '@/views/HomeView.vue'

describe('M9 HomeView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ;(mocks.events as { value: Array<{ id: string }> }).value = []
    ;(mocks.insights as { value: Array<{ id: string }> }).value = []
    ;(mocks.llmPricing as { value: Array<{ id: string }> }).value = []
  })

  it('渲染根节点 + 4 个 router-link 入口卡片', () => {
    const w = mount(HomeView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="home-view"]').exists()).toBe(true)
    expect(w.find('[data-test="cta-brief"]').exists()).toBe(true)
    expect(w.find('[data-test="cta-weekly"]').exists()).toBe(true)
    expect(w.find('[data-test="cta-infra"]').exists()).toBe(true)
    expect(w.find('[data-test="cta-settings"]').exists()).toBe(true)
  })

  it('系统状态摘要: 3 个数字 + "今日尚未抓取" 提示 (events=0)', () => {
    const w = mount(HomeView, { global: { stubs: routerStubs } })
    const status = w.find('[data-test="system-status"]')
    expect(status.exists()).toBe(true)
    expect(status.text()).toContain('0')
    expect(status.text()).toContain('今日尚未抓取')
  })

  it('v1.1.18: 系统状态显示 events 数量 (v2 事件数)', () => {
    ;(mocks.events as { value: Array<{ id: string }> }).value = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const w = mount(HomeView, { global: { stubs: routerStubs } })
    const status = w.find('[data-test="system-status"]')
    expect(status.text()).toContain('3')
    expect(status.text()).not.toContain('今日尚未抓取')
  })

  it('不内联 DebugPanel (调试入口已迁到 Settings)', () => {
    const w = mount(HomeView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="debug-section"]').exists()).toBe(false)
  })
})
