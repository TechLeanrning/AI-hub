// tests/unit/components/intel/CategoryBadge.test.ts
// M5 CategoryBadge: L0-L4 分类颜色

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import CategoryBadge from '@/components/intel/CategoryBadge.vue'
import type { IntelCategory } from '@/types/intel'

describe('M5 CategoryBadge', () => {
  it.each<[IntelCategory, string]>([
    ['L0', 'L0 范式'],
    ['L1', 'L1 工程'],
    ['L2', 'L2 成本'],
    ['L3', 'L3 产品'],
    ['L4', 'L4 趋势']
  ])('渲染 %s → 显示 "%s" 标签', (category, expectedLabel) => {
    const w = mount(CategoryBadge, { props: { category } })
    expect(w.text()).toBe(expectedLabel)
    expect(w.attributes('data-category')).toBe(category)
  })

  it('size=sm → 字号最小', () => {
    const w = mount(CategoryBadge, { props: { category: 'L0', size: 'sm' } })
    expect(w.classes().join(' ')).toMatch(/text-xs/)
  })

  it('size=md → 默认 (无 text-xs 也不 text-base)', () => {
    const w = mount(CategoryBadge, { props: { category: 'L0' } })
    expect(w.classes().join(' ')).toMatch(/text-sm/)
    expect(w.classes().join(' ')).not.toMatch(/text-xs/)
    expect(w.classes().join(' ')).not.toMatch(/text-base/)
  })

  it('size=lg → 字号最大', () => {
    const w = mount(CategoryBadge, { props: { category: 'L0', size: 'lg' } })
    expect(w.classes().join(' ')).toMatch(/text-base/)
  })
})
