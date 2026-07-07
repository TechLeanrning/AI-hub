// tests/unit/components/infra/PricingCard.test.ts
// M7 PricingCard: vendor 4 × prev 有/无 × delta 三值 × context 三种

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import PricingCard from '@/components/infra/PricingCard.vue'
import type { PricingRecord } from '@/types/source'

const baseRecord: PricingRecord = {
  vendor: 'ark',
  model: 'doubao-pro',
  inputPrice: 0.003,
  outputPrice: 0.016,
  contextWindow: 128000,
  changedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() // 2 小时前
}

describe('M7 PricingCard', () => {
  it('渲染: 标题 + vendor chip + 输入/输出价 + 上下文 + 相对时间', () => {
    const w = mount(PricingCard, { props: { record: baseRecord } })
    expect(w.text()).toContain('doubao-pro')
    expect(w.text()).toContain('火山方舟')
    expect(w.text()).toContain('¥0.003')
    expect(w.text()).toContain('128.0K')
    expect(w.text()).toContain('小时前')
  })

  it('vendor=ark → 蓝色 chip', () => {
    const w = mount(PricingCard, { props: { record: baseRecord } })
    const chip = w.find('[data-vendor="ark"]')
    expect(chip.exists()).toBe(true)
    expect(chip.classes()).toContain('bg-blue-500')
  })

  it('vendor=minimax → 紫色 chip', () => {
    const w = mount(PricingCard, { props: { record: { ...baseRecord, vendor: 'minimax' } } })
    const chip = w.find('[data-vendor="minimax"]')
    expect(chip.exists()).toBe(true)
    expect(chip.classes()).toContain('bg-violet-500')
  })

  it('previous 存在且 input 上涨 → 显示红色 ↑ X%', () => {
    const prev: PricingRecord = { ...baseRecord, inputPrice: 0.001 }
    const w = mount(PricingCard, { props: { record: baseRecord, previous: prev } })
    expect(w.text()).toMatch(/↑.*200\.0%/)
    // 红色 class 必含
    expect(w.html()).toContain('text-red-500')
  })

  it('previous 存在且 input 下跌 → 显示绿色 ↓ X%', () => {
    const prev: PricingRecord = { ...baseRecord, inputPrice: 0.006 }
    const w = mount(PricingCard, { props: { record: baseRecord, previous: prev } })
    expect(w.text()).toMatch(/↓.*50\.0%/)
    expect(w.html()).toContain('text-green-500')
  })

  it('previous 不存在 → 不显示 delta (输入输出都)', () => {
    const w = mount(PricingCard, { props: { record: baseRecord } })
    expect(w.text()).not.toMatch(/[↑↓]/)
  })

  it('showDelta=false → 即便 previous 存在也不显示 delta', () => {
    const prev: PricingRecord = { ...baseRecord, inputPrice: 0.001 }
    const w = mount(PricingCard, { props: { record: baseRecord, previous: prev, showDelta: false } })
    expect(w.text()).not.toMatch(/[↑↓]/)
  })

  it('previous inputPrice=0 (除零) → 不显示 delta (兜底)', () => {
    const prev: PricingRecord = { ...baseRecord, inputPrice: 0 }
    const w = mount(PricingCard, { props: { record: baseRecord, previous: prev } })
    expect(w.text()).not.toMatch(/[↑↓]/)
  })

  it('previous 与当前价格相同 (delta=0) → 不显示 delta (避免 ↑0.0% 视觉噪声)', () => {
    const prev: PricingRecord = { ...baseRecord, inputPrice: 0.003, outputPrice: 0.016 }
    const w = mount(PricingCard, { props: { record: baseRecord, previous: prev } })
    // 0 delta 不显示, 不是显示 ↓ 0.0% / ↑ 0.0%
    expect(w.text()).not.toMatch(/[↑↓]/)
    expect(w.text()).not.toMatch(/0\.0%/)
  })

  it('contextWindow=500 → 显示 500 (小于 1000 不带 K)', () => {
    const w = mount(PricingCard, {
      props: { record: { ...baseRecord, contextWindow: 500 } }
    })
    expect(w.text()).toContain('500')
    expect(w.text()).not.toContain('500.0K')
  })

  it('contextWindow=undefined → 显示 "-"', () => {
    const w = mount(PricingCard, {
      props: { record: { ...baseRecord, contextWindow: undefined } }
    })
    expect(w.text()).toContain('上下文: -')
  })
})
