// tests/unit/components/intel/FilterBar.test.ts
// M5 FilterBar: 分类过滤 (L0-L4 + 全部)

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import FilterBar from '@/components/intel/FilterBar.vue'

describe('M5 FilterBar', () => {
  it('默认 modelValue="all" → "全部" 按钮高亮', () => {
    const w = mount(FilterBar, { props: { modelValue: 'all' } })
    const allBtn = w.find('[data-category="all"]')
    expect(allBtn.attributes('data-active')).toBe('true')
    expect(allBtn.classes().join(' ')).toMatch(/bg-blue-500/)
  })

  it('点击 L1 → 触发 update:modelValue 事件 + L1 高亮', async () => {
    const w = mount(FilterBar, { props: { modelValue: 'all' } })
    await w.find('[data-category="L1"]').trigger('click')
    expect(w.emitted('update:modelValue')).toBeTruthy()
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['L1'])
  })

  it('5 个分类 + 全部 = 6 个按钮', () => {
    const w = mount(FilterBar, { props: { modelValue: 'all' } })
    const buttons = w.findAll('[data-category]')
    expect(buttons).toHaveLength(6)
  })

  it('所有分类按钮渲染正确', () => {
    const w = mount(FilterBar, { props: { modelValue: 'all' } })
    expect(w.text()).toContain('全部')
    expect(w.text()).toContain('L0 范式')
    expect(w.text()).toContain('L1 工程')
    expect(w.text()).toContain('L2 成本')
    expect(w.text()).toContain('L3 产品')
    expect(w.text()).toContain('L4 趋势')
  })

  it('未选中的按钮用灰样式', () => {
    const w = mount(FilterBar, { props: { modelValue: 'L2' } })
    const l0Btn = w.find('[data-category="L0"]')
    expect(l0Btn.classes().join(' ')).toMatch(/bg-gray-100/)
  })
})
