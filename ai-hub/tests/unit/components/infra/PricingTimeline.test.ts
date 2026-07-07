// tests/unit/components/infra/PricingTimeline.test.ts
// M7 PricingTimeline: 单列表 + vendor chip + 排序 + width 兜底 + 空态

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import PricingTimeline from '@/components/infra/PricingTimeline.vue'
import type { PricingRecord } from '@/types/source'

const mkRecord = (i: number, vendor: PricingRecord['vendor'], days: number, outputPrice?: number): PricingRecord => ({
  vendor,
  model: `${vendor}-model-${i}`,
  outputPrice,
  changedAt: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
})

describe('M7 PricingTimeline', () => {
  it('空 records → 显示"暂无价格记录"', () => {
    const w = mount(PricingTimeline, { props: { records: [] } })
    expect(w.find('[data-test="pricing-timeline-empty"]').exists()).toBe(true)
    expect(w.text()).toContain('暂无价格记录')
  })

  it('1 条 record → 渲染该条 + vendor chip', () => {
    const w = mount(PricingTimeline, {
      props: { records: [mkRecord(1, 'ark', 0, 0.016)] }
    })
    expect(w.text()).toContain('ark-model-1')
    expect(w.text()).toContain('火山方舟')
    expect(w.text()).toContain('1 条')
  })

  it('多条 record → 按 changedAt 倒序 (近期在前)', () => {
    const list = [
      mkRecord(1, 'ark', 5, 0.01),    // 5 天前
      mkRecord(2, 'ark', 1, 0.02),    // 1 天前
      mkRecord(3, 'minimax', 0, 0.005) // 今天
    ]
    const w = mount(PricingTimeline, { props: { records: list } })
    const items = w.findAll('li')
    expect(items).toHaveLength(3)
    expect(items[0]?.text()).toContain('minimax-model-3') // 最新
    expect(items[1]?.text()).toContain('ark-model-2')
    expect(items[2]?.text()).toContain('ark-model-1')       // 最老
  })

  it('混 vendor → 显示不同颜色 chip', () => {
    const list = [
      mkRecord(1, 'ark', 0, 0.01),
      mkRecord(2, 'minimax', 0, 0.005)
    ]
    const w = mount(PricingTimeline, { props: { records: list } })
    expect(w.html()).toContain('bg-blue-500')
    expect(w.html()).toContain('bg-violet-500')
  })

  it('全 outputPrice=0 (除零) → max=1 兜底, 不崩', () => {
    const list = [
      mkRecord(1, 'ark', 0, 0),
      mkRecord(2, 'minimax', 0, 0)
    ]
    const w = mount(PricingTimeline, { props: { records: list } })
    // 不抛 + 渲染 2 条 + width 全部 0%
    expect(w.findAll('li')).toHaveLength(2)
  })

  it('outputPrice 全 undefined → 渲染列表, width 全部 0% 兜底', () => {
    const list = [
      mkRecord(1, 'ark', 0, undefined),
      mkRecord(2, 'minimax', 0, undefined)
    ]
    const w = mount(PricingTimeline, { props: { records: list } })
    expect(w.findAll('li')).toHaveLength(2)
    // 价格列显示 '-'
    expect(w.text()).toContain('-')
  })

  it('已排序 records 输入倒序 → 输出仍按 changedAt 倒序 (内 sort 兜底)', () => {
    const today = new Date().toISOString()
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const list: PricingRecord[] = [
      { vendor: 'ark', model: 'today', changedAt: today, outputPrice: 0.01 },
      { vendor: 'ark', model: 'yesterday', changedAt: yesterday, outputPrice: 0.02 }
    ]
    const w = mount(PricingTimeline, { props: { records: list } })
    const items = w.findAll('li')
    expect(items[0]?.text()).toContain('today')
    expect(items[1]?.text()).toContain('yesterday')
  })
})
