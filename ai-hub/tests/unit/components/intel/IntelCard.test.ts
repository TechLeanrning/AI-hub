// tests/unit/components/intel/IntelCard.test.ts
// M5 IntelCard: 单条情报卡, 显示 score/分类/相对时间/summary
// click 触发 open-detail, expanded 模式显示 why_it_matters

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import IntelCard from '@/components/intel/IntelCard.vue'
import type { IntelItem } from '@/types/intel'

const sampleItem: IntelItem = {
  id: 'intel-1',
  source: 'hn',
  external_id: 'hn-1',
  title: 'Claude 5.0 正式发布, 支持 1M context',
  url: 'https://example.com/claude-5',
  snippet: 'snippet',
  published_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(), // 3 小时前
  category: 'L0',
  summary: '代表推理能力的新上限, 直接影响 agentic coding 的可行性边界',
  why_it_matters: '这是 agentic coding 跨过工程化拐点的标志性事件',
  impact_area: ['model', 'tool'],
  time_sensitivity: 'short',
  score: 9.2,
  fetched_at: new Date().toISOString(),
  ai_processed_at: new Date().toISOString()
}

describe('M5 IntelCard', () => {
  it('默认模式: 显示 title + summary + 分类 + 分数 + 相对时间, 不显示 why_it_matters', () => {
    const w = mount(IntelCard, { props: { item: sampleItem } })
    expect(w.text()).toContain('Claude 5.0 正式发布')
    expect(w.text()).toContain('代表推理能力的新上限')
    expect(w.text()).toContain('L0 范式')
    expect(w.text()).toContain('9.2')
    expect(w.text()).toContain('小时前')
    expect(w.text()).not.toContain('agentic coding 跨过工程化拐点')
  })

  it('expanded=true → 显示 why_it_matters + 原文链接', () => {
    const w = mount(IntelCard, { props: { item: sampleItem, expanded: true } })
    expect(w.text()).toContain('agentic coding 跨过工程化拐点')
    const link = w.find('a[href="https://example.com/claude-5"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('target')).toBe('_blank')
  })

  it('click 触发 open-detail 事件, 带 item.id', async () => {
    const w = mount(IntelCard, { props: { item: sampleItem } })
    await w.trigger('click')
    expect(w.emitted('open-detail')).toBeTruthy()
    expect(w.emitted('open-detail')?.[0]).toEqual(['intel-1'])
  })

  it('showActions=true → 显示 footer 操作区 (原文/详情)', () => {
    const w = mount(IntelCard, { props: { item: sampleItem, showActions: true } })
    expect(w.text()).toContain('原文')
    expect(w.text()).toContain('详情')
  })

  it('user_score_override 优先于 score', () => {
    const overridden: IntelItem = { ...sampleItem, user_score_override: 7.0 }
    const w = mount(IntelCard, { props: { item: overridden } })
    expect(w.text()).toContain('7.0')
    expect(w.text()).not.toContain('9.2')
  })

  it('impact_area 渲染为中文标签', () => {
    const w = mount(IntelCard, { props: { item: sampleItem } })
    expect(w.text()).toContain('模型')
    expect(w.text()).toContain('工具')
  })

  it('无 impact_area → 不渲染标签区', () => {
    const noImpact: IntelItem = { ...sampleItem, impact_area: [] }
    const w = mount(IntelCard, { props: { item: noImpact } })
    // 不应有 · 分隔符 (impact_areaText 返 '')
    expect(w.text()).not.toContain('模型')
  })

  it('data-test="intel-card" 标识存在', () => {
    const w = mount(IntelCard, { props: { item: sampleItem } })
    expect(w.find('[data-test="intel-card"]').exists()).toBe(true)
  })

  describe('v1.1.14 lowPriority 徽章', () => {
    it('lowPriority=true -> 顶部灰色"低优先级 · 今日最高分 X.X"徽章', () => {
      const low: IntelItem = { ...sampleItem, score: 5.2 }
      const w = mount(IntelCard, { props: { item: low, lowPriority: true } })
      const badge = w.find('[data-test="low-priority"]')
      expect(badge.exists()).toBe(true)
      expect(badge.text()).toBe('低优先级 · 今日最高分 5.2')
    })

    it('lowPriority=true -> 卡片透明度 75% (opacity-75)', () => {
      const w = mount(IntelCard, { props: { item: sampleItem, lowPriority: true } })
      expect(w.find('[data-test="intel-card"]').classes()).toContain('opacity-75')
    })

    it('lowPriority=false (默认) -> 无徽章 + 无透明度降级', () => {
      const w = mount(IntelCard, { props: { item: sampleItem } })
      expect(w.find('[data-test="low-priority"]').exists()).toBe(false)
      expect(w.find('[data-test="intel-card"]').classes()).not.toContain('opacity-75')
    })

    it('徽章显示 user_score_override 分数 (effectiveScore)', () => {
      const low: IntelItem = { ...sampleItem, score: 5.2, user_score_override: 5.8 }
      const w = mount(IntelCard, { props: { item: low, lowPriority: true } })
      expect(w.find('[data-test="low-priority"]').text()).toBe('低优先级 · 今日最高分 5.8')
    })
  })
})
