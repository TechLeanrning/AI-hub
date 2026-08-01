// tests/unit/views/AboutView.test.ts
// M9 AboutView: 静态关于页
// smoke 测试: mount + 关键段落 (positioning / specs / llm-providers / license)

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { routerStubs } from '../../helpers/vue-router-stub'
import AboutView from '@/views/AboutView.vue'

describe('M9 AboutView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('渲染根节点 + 关键 4 段落', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="about-view"]').exists()).toBe(true)
    expect(w.find('[data-test="positioning"]').exists()).toBe(true)
    expect(w.find('[data-test="specs"]').exists()).toBe(true)
    expect(w.find('[data-test="llm-providers"]').exists()).toBe(true)
    expect(w.find('[data-test="license"]').exists()).toBe(true)
  })

  it('显示产品定位 + LLM 供应商描述 (v1.1.25: DeepSeek 主力, minimax 弃用)', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.text()).toContain('AI 认知更新系统')
    expect(w.text()).toContain('DeepSeek V4-Flash')
    expect(w.text()).not.toContain('Minimax')
  })
})
