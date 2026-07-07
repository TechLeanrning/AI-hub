// tests/unit/components/infra/PricingChangeAlert.test.ts
// M7 PricingChangeAlert: 空(不渲染) / 1 条 / 多条 / dismiss

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import PricingChangeAlert from '@/components/infra/PricingChangeAlert.vue'
import type { PricingRecord } from '@/types/source'

const sample = (i: number): PricingRecord => ({
  vendor: 'ark',
  model: `doubao-${i}`,
  inputPrice: 0.003 + i * 0.001,
  outputPrice: 0.016 + i * 0.001,
  changedAt: '2026-07-07T00:00:00.000Z'
})

describe('M7 PricingChangeAlert', () => {
  it('空 changes → 不渲染 banner', () => {
    const w = mount(PricingChangeAlert, { props: { changes: [] } })
    expect(w.find('[data-test="pricing-change-alert"]').exists()).toBe(false)
  })

  it('1 条 change → 显示 "火山方舟 · doubao-1 价格变化"', () => {
    const w = mount(PricingChangeAlert, { props: { changes: [sample(1)] } })
    expect(w.text()).toContain('火山方舟')
    expect(w.text()).toContain('doubao-1')
    expect(w.text()).toContain('价格变化')
  })

  it('多条 (3条) change → 摘要包含数量', () => {
    const w = mount(PricingChangeAlert, { props: { changes: [sample(1), sample(2), sample(3)] } })
    expect(w.text()).toContain('3 个模型')
    expect(w.text()).toContain('价格变化')
  })

  it('dismiss 按钮 click → 触发 dismiss 事件', async () => {
    const w = mount(PricingChangeAlert, { props: { changes: [sample(1)] } })
    await w.find('button[aria-label="关闭提醒"]').trigger('click')
    expect(w.emitted('dismiss')).toBeTruthy()
    expect(w.emitted('dismiss')?.length).toBe(1)
  })

  it('minimax 1条 → 显示 "Minimax Plus · model 价格变化"', () => {
    const w = mount(PricingChangeAlert, {
      props: { changes: [{ vendor: 'minimax', model: 'M2.7', changedAt: '2026-07-07T00:00:00Z' }] }
    })
    expect(w.text()).toContain('Minimax Plus')
    expect(w.text()).toContain('M2.7')
  })

  it('多条 (5+条) → 仍显示摘要, 不折叠 (v1 简化)', () => {
    const list = Array.from({ length: 6 }, (_, i) => sample(i))
    const w = mount(PricingChangeAlert, { props: { changes: list } })
    expect(w.text()).toContain('6 个模型')
  })
})
