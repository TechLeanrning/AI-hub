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

  it('渲染根节点 + 关键段落 (v1.1.41: license → open-source + reward 赞赏码)', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="about-view"]').exists()).toBe(true)
    expect(w.find('[data-test="open-source"]').exists()).toBe(true)
    expect(w.find('[data-test="reward"]').exists()).toBe(true)
    expect(w.find('[data-test="reward-qr"]').exists()).toBe(true)
    expect(w.find('[data-test="positioning"]').exists()).toBe(true)
    expect(w.find('[data-test="specs"]').exists()).toBe(true)
    expect(w.find('[data-test="llm-providers"]').exists()).toBe(true)
  })

  it('显示免费开源声明 + 产品定位 + LLM 供应商描述 (v1.1.25: DeepSeek 主力)', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.text()).toContain('免费开源')
    expect(w.text()).toContain('赞赏')
    expect(w.text()).toContain('AI 认知更新系统')
    expect(w.text()).toContain('DeepSeek V4-Flash')
  })
})
