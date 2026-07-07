// tests/unit/components/weekly/WeeklyCard.test.ts
// M6 WeeklyCard: 单篇周报卡 (列表用)

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import WeeklyCard from '@/components/weekly/WeeklyCard.vue'
import type { WeeklyInsight } from '@/types/intel'

const sampleInsight: WeeklyInsight = {
  id: 'wi-1',
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  markdown: '## 本周要点\n\n本周 AI 行业发生 5 件大事: Claude 5.0、MCP 生态扩展、OpenAI 降价等...'.repeat(3),
  meta: {
    itemCount: 25,
    byCategory: { L0: 2, L1: 5, L2: 8, L3: 6, L4: 4 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: 'tr-1'
}

describe('M6 WeeklyCard', () => {
  it('显示周区间 + itemCount', () => {
    const w = mount(WeeklyCard, { props: { insight: sampleInsight } })
    expect(w.text()).toContain('2026-06-29')
    expect(w.text()).toContain('2026-07-05')
    expect(w.text()).toContain('25 条情报')
  })

  it('长 markdown → 显示前 120 字 + 省略号 (预览)', () => {
    const w = mount(WeeklyCard, { props: { insight: sampleInsight } })
    const text = w.text()
    expect(text).toContain('…')
    // 实际 markdown 长度 > 120
    expect(sampleInsight.markdown.length).toBeGreaterThan(120)
  })

  it('短 markdown → 完整显示, 无省略号', () => {
    const short: WeeklyInsight = {
      ...sampleInsight,
      markdown: '## 简短'
    }
    const w = mount(WeeklyCard, { props: { insight: short } })
    expect(w.text()).toContain('简短')
    expect(w.text()).not.toContain('…')
  })

  it('showMeta=true → 显示 WeeklyMeta', () => {
    const w = mount(WeeklyCard, { props: { insight: sampleInsight, showMeta: true } })
    expect(w.find('[data-test="weekly-meta"]').exists()).toBe(true)
  })

  it('showMeta=false (默认) → 不显示 WeeklyMeta', () => {
    const w = mount(WeeklyCard, { props: { insight: sampleInsight } })
    expect(w.find('[data-test="weekly-meta"]').exists()).toBe(false)
  })

  it('click 触发 open 事件, 带 id', async () => {
    const w = mount(WeeklyCard, { props: { insight: sampleInsight } })
    await w.trigger('click')
    expect(w.emitted('open')?.[0]).toEqual(['wi-1'])
  })
})
