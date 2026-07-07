// tests/unit/views/SettingsView.test.ts
// M9 SettingsView: 装配 ConfigForm + DebugPanel (M0 调试入口迁入)
// smoke 测试: mount + ConfigForm + DebugPanel details 渲染

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { routerStubs } from '../../helpers/vue-router-stub'

vi.mock('@/components/common/ConfigForm.vue', () => ({
  default: {
    name: 'ConfigForm',
    template: '<div data-test="config-form-stub">ConfigForm</div>'
  }
}))

vi.mock('@/components/common/DebugPanel.vue', () => ({
  default: {
    name: 'DebugPanel',
    template: '<div data-test="debug-panel-stub">DebugPanel</div>'
  }
}))

import SettingsView from '@/views/SettingsView.vue'

describe('M9 SettingsView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('渲染根节点 + ConfigForm + DebugPanel details 存在', () => {
    const w = mount(SettingsView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="settings-view"]').exists()).toBe(true)
    expect(w.find('[data-test="config-form-stub"]').exists()).toBe(true)
    expect(w.find('[data-test="debug-section"]').exists()).toBe(true)
    expect(w.find('[data-test="debug-panel-stub"]').exists()).toBe(true)
  })

  it('底部 footer 有 About 链接', () => {
    const w = mount(SettingsView, { global: { stubs: routerStubs } })
    const links = w.findAll('a')
    const aboutLink = links.find((l) => l.attributes('href') === '/about')
    expect(aboutLink).toBeTruthy()
  })
})
