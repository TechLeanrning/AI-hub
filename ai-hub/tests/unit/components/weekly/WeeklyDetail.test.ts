// tests/unit/components/weekly/WeeklyDetail.test.ts
// M6 WeeklyDetail: 周报详情 (Markdown 渲染)

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import WeeklyDetail from '@/components/weekly/WeeklyDetail.vue'
import type { WeeklyInsight } from '@/types/intel'

const sampleInsight: WeeklyInsight = {
  id: 'wi-1',
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  markdown: '## 本周要点\n\n本周有 [Claude 5.0](https://anthropic.com/claude-5) 发布.',
  meta: {
    itemCount: 25,
    byCategory: { L0: 2, L1: 5, L2: 8, L3: 6, L4: 4 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: 'tr-1'
}

describe('M6 WeeklyDetail', () => {
  it('显示周区间 + itemCount + 生成日期', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    expect(w.text()).toContain('2026-06-29')
    expect(w.text()).toContain('2026-07-05')
    expect(w.text()).toContain('共 25 条情报')
    expect(w.text()).toContain('2026-07-06')
  })

  it('showMeta=true (默认) → 显示 WeeklyMeta + CategoryBreakdown', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    expect(w.find('[data-test="weekly-meta"]').exists()).toBe(true)
    expect(w.find('[data-test="category-breakdown"]').exists()).toBe(true)
  })

  it('showMeta=false → 不显示 meta + breakdown', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight, showMeta: false } })
    expect(w.find('[data-test="weekly-meta"]').exists()).toBe(false)
    expect(w.find('[data-test="category-breakdown"]').exists()).toBe(false)
  })

  it('Markdown 渲染 → v-html 内容含 <h2>', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    const content = w.find('[data-test="markdown-content"]')
    expect(content.html()).toContain('<h2>')
    expect(content.html()).toContain('本周要点')
  })

  it('Markdown 链接 → target=_blank', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    const content = w.find('[data-test="markdown-content"]')
    expect(content.html()).toContain('target="_blank"')
    expect(content.html()).toContain('rel="noopener noreferrer"')
  })

  it('insight 没有 topItems → 不显示 Top 区块', () => {
    const noTop: WeeklyInsight = { ...sampleInsight, meta: { ...sampleInsight.meta, topItems: [] } }
    const w = mount(WeeklyDetail, { props: { insight: noTop } })
    expect(w.text()).not.toContain('Top')
  })
})
