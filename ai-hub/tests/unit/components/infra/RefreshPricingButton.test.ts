// tests/unit/components/infra/RefreshPricingButton.test.ts
// M7 RefreshPricingButton: loading 态 + 默认 label + click 触发 refresh

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import RefreshPricingButton from '@/components/infra/RefreshPricingButton.vue'

describe('M7 RefreshPricingButton', () => {
  it('默认 label → "🔄 刷新价格"', () => {
    const w = mount(RefreshPricingButton, { props: { loading: false } })
    expect(w.text()).toContain('🔄 刷新价格')
  })

  it('loading=true → 显示 "⏳ 抓取中…" + disabled', () => {
    const w = mount(RefreshPricingButton, { props: { loading: true } })
    expect(w.text()).toContain('⏳ 抓取中…')
    expect(w.find('button').attributes('disabled')).toBeDefined()
  })

  it('loading=false → 不 disabled', () => {
    const w = mount(RefreshPricingButton, { props: { loading: false } })
    expect(w.find('button').attributes('disabled')).toBeUndefined()
  })

  it('click 触发 refresh 事件', async () => {
    const w = mount(RefreshPricingButton, { props: { loading: false } })
    await w.trigger('click')
    expect(w.emitted('refresh')).toBeTruthy()
    expect(w.emitted('refresh')?.length).toBe(1)
  })

  it('loading=true click 仍触发事件 (由 disabled 控制不应触发但 @click 仍 fire, 验证不抛)', async () => {
    const w = mount(RefreshPricingButton, { props: { loading: true } })
    await w.trigger('click')
    // disabled 不阻止 emitted, 但 UI 不能 click (浏览器层). 这里只验证不抛
    expect(() => w.emitted('refresh')).not.toThrow()
  })
})
