// tests/unit/components/infra/RankingList.test.ts
// M7 (v1.1.5) RankingList 组件 — 综合排名 + 8 维表格 (cost→tool, score 字段)
// v1.1.5: 8 维能力评分, score 1-10 (10=最强, 1=最弱), 比例 7:3 国内:海外

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import RankingList from '@/components/infra/RankingList.vue'
import type { ModelRanking, RankingDimension } from '@/types/source'

const makeRanking = (overrides: Partial<ModelRanking> = {}): ModelRanking => ({
  vendor: 'deepseek',
  model: 'deepseek-v4',
  dimension: 'coding',
  score: 9,
  reason: '代码强',
  source: 'llm',
  confidence: 0.9,
  generated_at: '2026-07-14T00:00:00Z',
  ...overrides
})

describe('M7 RankingList (v1.1.5 综合排名 + 8 维评分)', () => {
  beforeEach(() => {
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (刷新按钮可见)
    setActivePinia(createPinia())
  })
  it('渲染: 空数据 → 占位 + refresh 按钮', () => {
    const w = mount(RankingList, { props: { items: [], loading: false } })
    expect(w.find('[data-test="ranking-list"]').exists()).toBe(true)
    expect(w.text()).toContain('暂无排名数据')
    expect(w.find('[data-test="ranking-refresh-btn"]').exists()).toBe(true)
  })

  it('渲染: 有数据 → 8 dim 列 + 多 model 行 + ⚠️ AI 推测 disclaimer + 综合排名区', () => {
    const items = [
      makeRanking({ vendor: 'deepseek', model: 'deepseek-v4', dimension: 'coding', score: 10, confidence: 0.95, reason: '代码最强' }),
      makeRanking({ vendor: 'anthropic', model: 'claude-opus-4.8', dimension: 'reasoning', score: 10, confidence: 0.9, reason: '推理最强' }),
      makeRanking({ vendor: 'qwen', model: 'qwen3-max', dimension: 'general', score: 8, confidence: 0.8, reason: '中文强' })
    ]
    const w = mount(RankingList, { props: { items, loading: false } })

    // ⚠️ AI 推测 disclaimer 必须显示 (v1.1.3 重要标注)
    expect(w.text()).toContain('AI 推测')
    expect(w.text()).toContain('仅供参考')
    // v1.1.5: 7:3 比例标注
    expect(w.text()).toContain('7 国内')
    expect(w.text()).toContain('3 海外')

    // v1.1.4: 综合排名区存在
    expect(w.find('[data-test="overall-ranking"]').exists()).toBe(true)

    // 表格存在
    expect(w.find('[data-test="ranking-table"]').exists()).toBe(true)

    // 渲染 3 行 (3 个 unique model)
    const rows = w.findAll('tbody tr')
    expect(rows.length).toBeGreaterThanOrEqual(3)
    // 数据属性: data-vendor / data-model
    expect(w.find('[data-vendor="deepseek"]').exists()).toBe(true)
    expect(w.find('[data-vendor="anthropic"]').exists()).toBe(true)
    expect(w.find('[data-vendor="qwen"]').exists()).toBe(true)

    // v1.1.5: 8 dim 列 (含 tool, 砍 cost)
    const dimensionsShown = new Set<string>()
    w.findAll('[data-dim]').forEach((el) => {
      dimensionsShown.add(el.attributes('data-dim') || '')
    })
    expect(dimensionsShown.size).toBe(8)
    expect(dimensionsShown.has('tool')).toBe(true)
    expect(dimensionsShown.has('cost')).toBe(false)
  })

  it('v1.1.5: 综合排名按 8 维平均 score 降序, 高分靠前 (与表格完全一致)', () => {
    // a1: avg (10+9+8+7+6+5+4+3)/8 = 6.5
    // b1: avg (10+10+10+10+10+10+10+10)/8 = 10.0 ← 综合最强
    // c1: avg (5+5+5+5+5+5+5+5)/8 = 5.0
    const allDims: RankingDimension[] = ['coding', 'agent', 'reasoning', 'math', 'multimodal', 'general', 'speed', 'tool']
    const items: ModelRanking[] = []
    // a1: scores [10, 9, 8, 7, 6, 5, 4, 3] → avg 6.5
    allDims.forEach((d, i) => items.push(makeRanking({ vendor: 'a', model: 'a1', dimension: d, score: 10 - i })))
    // b1: scores all 10 → avg 10.0
    allDims.forEach((d) => items.push(makeRanking({ vendor: 'b', model: 'b1', dimension: d, score: 10 })))
    // c1: scores all 5 → avg 5.0
    allDims.forEach((d) => items.push(makeRanking({ vendor: 'c', model: 'c1', dimension: d, score: 5 })))

    const w = mount(RankingList, { props: { items, loading: false } })
    const overallItems = w.findAll('[data-test="overall-ranking"] li')
    expect(overallItems.length).toBe(3)
    // v1.1.5: 降序 → b (avg 10) 第一
    expect(overallItems[0]!.attributes('data-vendor')).toBe('b')
    expect(overallItems[0]!.attributes('data-rank')).toBe('1')
    expect(overallItems[1]!.attributes('data-vendor')).toBe('a')  // avg 6.5
    expect(overallItems[1]!.attributes('data-rank')).toBe('2')
    expect(overallItems[2]!.attributes('data-vendor')).toBe('c')  // avg 5.0
    expect(overallItems[2]!.attributes('data-rank')).toBe('3')
  })

  it('v1.1.5: 单元格按 score 上色 — 8-10 绿, 5-7 黄, 1-4 灰 (高分=强)', () => {
    const items = [
      makeRanking({ vendor: 'a', model: 'a1', dimension: 'coding', score: 9 }),    // 绿
      makeRanking({ vendor: 'a', model: 'a1', dimension: 'agent', score: 6 }),     // 黄
      makeRanking({ vendor: 'a', model: 'a1', dimension: 'math', score: 3 }),      // 灰
      makeRanking({ vendor: 'a', model: 'a1', dimension: 'reasoning', score: 10 }),// 绿
      // multimodal 缺位 → 显示 "—"
      makeRanking({ vendor: 'a', model: 'a1', dimension: 'tool', score: 8 })       // 绿
    ]
    const w = mount(RankingList, { props: { items, loading: false } })

    const codingCell = w.find('[data-dim="coding"]')
    expect(codingCell.text()).toBe('9')
    expect(codingCell.html()).toContain('emerald') // 8-10 绿

    const agentCell = w.find('[data-dim="agent"]')
    expect(agentCell.text()).toBe('6')
    expect(agentCell.html()).toContain('yellow') // 5-7 黄

    const multimodalCell = w.find('[data-dim="multimodal"]')
    expect(multimodalCell.text()).toBe('—') // 缺位
    expect(multimodalCell.html()).not.toContain('emerald')

    const toolCell = w.find('[data-dim="tool"]')
    expect(toolCell.text()).toBe('8')
    expect(toolCell.html()).toContain('emerald') // tool dim 工作

    // 验证所有 8 dim 列都渲染 (含 tool, 不含 cost)
    const allDims: RankingDimension[] = ['coding', 'agent', 'reasoning', 'math', 'multimodal', 'general', 'speed', 'tool']
    allDims.forEach((d) => {
      expect(w.find(`[data-dim="${d}"]`).exists()).toBe(true)
    })
    expect(w.find('[data-dim="cost"]').exists()).toBe(false)
  })

  it('tooltip: score 单元格 title 是 reason', () => {
    const items = [
      makeRanking({ vendor: 'a', model: 'a1', dimension: 'coding', score: 10, reason: '代码最强, 通用强' })
    ]
    const w = mount(RankingList, { props: { items, loading: false } })
    const cell = w.find('[data-dim="coding"]')
    expect(cell.find('span').attributes('title')).toBe('代码最强, 通用强')
  })

  it('refresh 按钮 → emit refresh', async () => {
    const w = mount(RankingList, { props: { items: [], loading: false } })
    await w.find('[data-test="ranking-refresh-btn"]').trigger('click')
    expect(w.emitted('refresh')).toBeTruthy()
    expect(w.emitted('refresh')).toHaveLength(1)
  })

  it('loading=true → 按钮禁用 + 显示 "刷新中..."', () => {
    const w = mount(RankingList, { props: { items: [], loading: true } })
    const btn = w.find('[data-test="ranking-refresh-btn"]')
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.text()).toBe('刷新中...')
  })
})