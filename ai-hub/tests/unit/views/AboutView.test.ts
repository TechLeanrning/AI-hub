// tests/unit/views/AboutView.test.ts
// M9 AboutView: 静态关于页
// v1.1.41: 版本更新 + 开源/产品定位保留 + 功能介绍 (不暴露技术细节)

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { routerStubs } from '../../helpers/vue-router-stub'
import AboutView from '@/views/AboutView.vue'

describe('M9 AboutView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('渲染根节点 + 关键段落 (开源/赞赏码/产品定位/功能介绍)', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="about-view"]').exists()).toBe(true)
    expect(w.find('[data-test="open-source"]').exists()).toBe(true)
    expect(w.find('[data-test="reward"]').exists()).toBe(true)
    expect(w.find('[data-test="reward-qr"]').exists()).toBe(true)
    expect(w.find('[data-test="positioning"]').exists()).toBe(true)
    expect(w.find('[data-test="features"]').exists()).toBe(true)
  })

  it('版本更新为 v1.1.41', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.text()).toContain('v1.1.41')
  })

  it('显示免费开源声明 + 产品定位 + 5 个功能卡片', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.text()).toContain('免费开源')
    expect(w.text()).toContain('赞赏')
    expect(w.text()).toContain('AI 认知更新系统')
    expect(w.find('[data-test="feature-daily"]').exists()).toBe(true)
    expect(w.find('[data-test="feature-weekly"]').exists()).toBe(true)
    expect(w.find('[data-test="feature-infra"]').exists()).toBe(true)
    expect(w.find('[data-test="feature-decision"]').exists()).toBe(true)
    expect(w.find('[data-test="feature-admin"]').exists()).toBe(true)
  })

  it('不暴露技术细节 (无 DeepSeek/PRD/技术栈/数据源字样)', () => {
    const w = mount(AboutView, { global: { stubs: routerStubs } })
    expect(w.text()).not.toContain('DeepSeek')
    expect(w.text()).not.toContain('PRD')
    expect(w.text()).not.toContain('Vue')
    expect(w.text()).not.toContain('IndexedDB')
    expect(w.text()).not.toContain('博查')
    expect(w.text()).not.toContain('Tavily')
  })
})
