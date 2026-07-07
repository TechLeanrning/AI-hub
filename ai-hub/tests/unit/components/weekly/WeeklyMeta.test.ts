// tests/unit/components/weekly/WeeklyMeta.test.ts
// M6 WeeklyMeta: itemCount + byCategory + Top Items

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import WeeklyMeta from '@/components/weekly/WeeklyMeta.vue'
import type { WeeklyInsight } from '@/types/intel'

const baseMeta: WeeklyInsight['meta'] = {
  itemCount: 25,
  byCategory: { L0: 2, L1: 5, L2: 8, L3: 6, L4: 4 },
  topItems: [
    {
      id: 'top-1',
      source: 'hn',
      external_id: 'top-1',
      title: 'Claude 5.0 发布',
      url: 'https://example.com/claude-5',
      snippet: '',
      published_at: '2026-07-03T00:00:00Z',
      category: 'L0',
      summary: '',
      why_it_matters: '',
      impact_area: ['model'],
      time_sensitivity: 'short',
      score: 9.5,
      fetched_at: '',
      ai_processed_at: ''
    }
  ]
}

describe('M6 WeeklyMeta', () => {
  it('显示 itemCount', () => {
    const w = mount(WeeklyMeta, { props: { meta: baseMeta } })
    expect(w.text()).toContain('共 25 条情报')
  })

  it('5 个分类计数全显示', () => {
    const w = mount(WeeklyMeta, { props: { meta: baseMeta } })
    expect(w.text()).toContain('L0: 2')
    expect(w.text()).toContain('L1: 5')
    expect(w.text()).toContain('L2: 8')
    expect(w.text()).toContain('L3: 6')
    expect(w.text()).toContain('L4: 4')
  })

  it('有 topItems → 显示 Top N 列表, 链接 target=_blank', () => {
    const w = mount(WeeklyMeta, { props: { meta: baseMeta } })
    expect(w.text()).toContain('Top 1')
    const link = w.find('a[href="https://example.com/claude-5"]')
    expect(link.exists()).toBe(true)
    expect(link.text()).toContain('Claude 5.0 发布')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
  })

  it('topItems 空 → 不显示 Top 列表', () => {
    const emptyMeta: WeeklyInsight['meta'] = { ...baseMeta, topItems: [] }
    const w = mount(WeeklyMeta, { props: { meta: emptyMeta } })
    expect(w.text()).not.toContain('Top')
  })
})
