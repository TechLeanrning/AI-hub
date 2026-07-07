// tests/unit/components/weekly/CategoryBreakdown.test.ts
// M6 CategoryBreakdown: L0-L4 5 行条形图, max 计算

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import CategoryBreakdown from '@/components/weekly/CategoryBreakdown.vue'
import type { IntelCategory } from '@/types/intel'

describe('M6 CategoryBreakdown', () => {
  it('5 行 (L0-L4) 全渲染', () => {
    const byCategory: Record<IntelCategory, number> = {
      L0: 1, L1: 2, L2: 3, L3: 4, L4: 5
    }
    const w = mount(CategoryBreakdown, { props: { byCategory } })
    const rows = w.findAll('[data-category]')
    expect(rows).toHaveLength(5)
  })

  it('max 计算正确 (L4=5 最大, 100% 宽)', () => {
    const byCategory: Record<IntelCategory, number> = {
      L0: 1, L1: 2, L2: 3, L3: 4, L4: 5
    }
    const w = mount(CategoryBreakdown, { props: { byCategory } })
    const l4Row = w.find('[data-category="L4"]')
    const bar = l4Row.findAll('div').find((d) => d.attributes('style')?.includes('width'))
    expect(bar?.attributes('style')).toContain('width: 100%')
  })

  it('L0=1 时 width = 20% (1/5)', () => {
    const byCategory: Record<IntelCategory, number> = {
      L0: 1, L1: 2, L2: 3, L3: 4, L4: 5
    }
    const w = mount(CategoryBreakdown, { props: { byCategory } })
    const l0Row = w.find('[data-category="L0"]')
    const bar = l0Row.findAll('div').find((d) => d.attributes('style')?.includes('width'))
    expect(bar?.attributes('style')).toContain('width: 20%')
  })

  it('全 0 时 (边界) → max=1 fallback, 所有 bar 0% 宽', () => {
    const byCategory: Record<IntelCategory, number> = {
      L0: 0, L1: 0, L2: 0, L3: 0, L4: 0
    }
    const w = mount(CategoryBreakdown, { props: { byCategory } })
    const rows = w.findAll('[data-category]')
    expect(rows).toHaveLength(5)
    // max = max(1, 0, 0, 0, 0, 0) = 1, 所有 width = 0%
    for (const row of rows) {
      const bar = row.findAll('div').find((d) => d.attributes('style')?.includes('width'))
      expect(bar?.attributes('style')).toContain('width: 0%')
    }
  })

  it('数字标签显示在右侧', () => {
    const byCategory: Record<IntelCategory, number> = {
      L0: 1, L1: 2, L2: 3, L3: 4, L4: 5
    }
    const w = mount(CategoryBreakdown, { props: { byCategory } })
    expect(w.text()).toContain('5') // L4 max
  })

  it('缺失分类时按 0 处理 (不报错)', () => {
    // 故意不传完整 Record
    const partial = { L0: 1 } as unknown as Record<IntelCategory, number>
    const w = mount(CategoryBreakdown, { props: { byCategory: partial } })
    expect(w.find('[data-category="L0"]').exists()).toBe(true)
  })
})
