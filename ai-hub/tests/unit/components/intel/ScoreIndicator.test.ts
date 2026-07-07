// tests/unit/components/intel/ScoreIndicator.test.ts
// M5 ScoreIndicator: 分数可视化 (1-10 → 星星 + 数字)

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ScoreIndicator from '@/components/intel/ScoreIndicator.vue'

describe('M5 ScoreIndicator', () => {
  it('高分 (>= 8) → 红色样式', () => {
    const w = mount(ScoreIndicator, { props: { score: 9.0 } })
    expect(w.classes().join(' ')).toMatch(/text-red/)
    expect(w.text()).toContain('9.0')
  })

  it('中等 (6-8) → 橙色样式', () => {
    const w = mount(ScoreIndicator, { props: { score: 7.0 } })
    expect(w.classes().join(' ')).toMatch(/text-orange/)
    expect(w.text()).toContain('7.0')
  })

  it('低分 (< 6) → 灰色样式', () => {
    const w = mount(ScoreIndicator, { props: { score: 4.0 } })
    expect(w.classes().join(' ')).toMatch(/text-gray/)
    expect(w.text()).toContain('4.0')
  })

  it('满分 10 → 5 颗实心星', () => {
    const w = mount(ScoreIndicator, { props: { score: 10 } })
    const stars = w.text().match(/[★☆]/g) ?? []
    expect(stars.filter(s => s === '★')).toHaveLength(5)
    expect(stars.filter(s => s === '☆')).toHaveLength(0)
  })

  it('0 分 → 5 颗空心星', () => {
    const w = mount(ScoreIndicator, { props: { score: 0 } })
    const stars = w.text().match(/[★☆]/g) ?? []
    expect(stars.filter(s => s === '★')).toHaveLength(0)
    expect(stars.filter(s => s === '☆')).toHaveLength(5)
  })

  it('6 分 → 3 颗实心 + 2 颗空心 (6/2=3 round)', () => {
    const w = mount(ScoreIndicator, { props: { score: 6 } })
    const stars = w.text().match(/[★☆]/g) ?? []
    expect(stars.filter(s => s === '★')).toHaveLength(3)
    expect(stars.filter(s => s === '☆')).toHaveLength(2)
  })

  it('title 属性包含分数', () => {
    const w = mount(ScoreIndicator, { props: { score: 8.5 } })
    expect(w.attributes('title')).toContain('8.5')
  })
})
