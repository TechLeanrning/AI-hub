// tests/unit/views/NotFoundView.test.ts
// M9 NotFoundView: 404 兜底页
// smoke 测试: 大字 404 + 3 个回首页链接

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { routerStubs } from '../../helpers/vue-router-stub'
import NotFoundView from '@/views/NotFoundView.vue'

describe('M9 NotFoundView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('渲染根节点 + 大字 404', () => {
    const w = mount(NotFoundView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="not-found-view"]').exists()).toBe(true)
    expect(w.find('[data-test="404"]').text()).toBe('404')
  })

  it('3 个回首页链接 (Home / Daily Brief / About)', () => {
    const w = mount(NotFoundView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="link-home"]').exists()).toBe(true)
    expect(w.find('[data-test="link-brief"]').exists()).toBe(true)
    expect(w.find('[data-test="link-about"]').exists()).toBe(true)
  })
})
