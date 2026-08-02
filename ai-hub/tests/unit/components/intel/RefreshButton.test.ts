// tests/unit/components/intel/RefreshButton.test.ts
// M5 RefreshButton: 抓取按钮 + loading 态

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import RefreshButton from '@/components/intel/RefreshButton.vue'

describe('M5 RefreshButton', () => {
  beforeEach(() => {
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (按钮可见)
    setActivePinia(createPinia())
  })
  it('默认: 显示自定义 label 或默认 "🔄 抓取最新"', () => {
    const w = mount(RefreshButton, { props: { loading: false } })
    expect(w.text()).toContain('🔄 抓取最新')
  })

  it('自定义 label', () => {
    const w = mount(RefreshButton, { props: { loading: false, label: '刷新' } })
    expect(w.text()).toContain('刷新')
  })

  it('loading=true → 显示 "抓取中…" + 禁用 + 灰样式', () => {
    const w = mount(RefreshButton, { props: { loading: true } })
    expect(w.text()).toContain('抓取中')
    expect(w.attributes('disabled')).toBeDefined()
    expect(w.classes().join(' ')).toMatch(/cursor-not-allowed/)
    expect(w.classes().join(' ')).toMatch(/bg-gray-300/)
  })

  it('loading=false → 可点击 + 蓝色样式', () => {
    const w = mount(RefreshButton, { props: { loading: false } })
    expect(w.attributes('disabled')).toBeUndefined()
    expect(w.classes().join(' ')).toMatch(/bg-blue-500/)
  })

  it('click 触发 click 事件', async () => {
    const w = mount(RefreshButton, { props: { loading: false } })
    await w.trigger('click')
    expect(w.emitted('click')).toBeTruthy()
    expect(w.emitted('click')).toHaveLength(1)
  })
})
