// tests/unit/components/intel/IntelList.test.ts
// M5 IntelList: 核心装配, 圣经 §B.4 5 分钟仪式 (Top 10 + 展开全部)
// 验证排序 / 过滤 / 加载 / 空状态 / 队列提示

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import IntelList from '@/components/intel/IntelList.vue'
import type { IntelItem } from '@/types/intel'

const make = (id: string, overrides: Partial<IntelItem> = {}): IntelItem => ({
  id,
  source: 'hn',
  external_id: id,
  title: `Title ${id}`,
  url: `https://example.com/${id}`,
  snippet: '',
  published_at: new Date().toISOString(),
  category: 'L1',
  summary: `Summary ${id}`,
  why_it_matters: '',
  impact_area: ['model'],
  time_sensitivity: 'short',
  score: 7.0,
  fetched_at: new Date().toISOString(),
  ai_processed_at: new Date().toISOString(),
  ...overrides
})

const emptyQueue = { pending: 0, processing: 0, done: 0, failed: 0, total: 0 }

describe('M5 IntelList', () => {
  describe('加载态', () => {
    it('loading=true → 显示骨架屏 (3 个 placeholder)', () => {
      const w = mount(IntelList, {
        props: { items: [], loading: true, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="loading"]').exists()).toBe(true)
      const placeholders = w.findAll('[data-test="loading"] > div')
      expect(placeholders.length).toBe(3)
    })
  })

  describe('空状态', () => {
    it('items=[] + loading=false → 显示空提示', () => {
      const w = mount(IntelList, {
        props: { items: [], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(true)
      expect(w.text()).toContain('暂无数据')
    })

    it('自定义 emptyMessage', () => {
      const w = mount(IntelList, {
        props: { items: [], loading: false, emptyMessage: '自定义提示', queueStats: emptyQueue }
      })
      expect(w.text()).toContain('自定义提示')
    })
  })

  describe('5 分钟仪式: Top 10 (圣经 §B.4 硬约束)', () => {
    it('15 条 items → 默认只显示 Top 10 (按 score 倒序)', () => {
      const items = Array.from({ length: 15 }, (_, i) =>
        make(`i-${i}`, { score: 5 + i * 0.1 })
      )
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(10)
      // 第一张应是 score 最高的 (i=14 → 5 + 1.4 = 6.4)
      expect(cards[0]?.text()).toContain('i-14')
    })

    it('> 10 条 → 显示 "展开全部 (X 条)" 按钮', () => {
      const items = Array.from({ length: 15 }, (_, i) =>
        make(`i-${i}`, { score: 5 + i * 0.1 })
      )
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="expand-all"]').exists()).toBe(true)
      expect(w.text()).toContain('展开全部 (5 条)')
    })

    it('点击 "展开全部" → 显示全部 15 条', async () => {
      const items = Array.from({ length: 15 }, (_, i) =>
        make(`i-${i}`, { score: 5 + i * 0.1 })
      )
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      await w.find('[data-test="expand-all"]').trigger('click')
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(15)
    })

    it('<= 10 条 → 不显示 "展开全部"', () => {
      const items = Array.from({ length: 5 }, (_, i) =>
        make(`i-${i}`, { score: 7 + i })
      )
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="expand-all"]').exists()).toBe(false)
    })
  })

  describe('user_score_override 优先排序', () => {
    it('override 后的 item 排到前面', () => {
      const items = [
        make('a', { score: 9.0 }),
        make('b', { score: 7.0, user_score_override: 10.0 }), // override 10 > 9
        make('c', { score: 8.0 })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards[0]?.text()).toContain('b') // 排序第一
    })
  })

  describe('分类过滤', () => {
    it('点击 L1 → 只显示 L1', async () => {
      const items = [
        make('a', { category: 'L0' }),
        make('b', { category: 'L1' }),
        make('c', { category: 'L1' }),
        make('d', { category: 'L2' })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      await w.find('[data-category="L1"]').trigger('click')
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(2)
    })

    it('showFilter=false → 不显示 FilterBar', () => {
      const w = mount(IntelList, {
        props: { items: [], loading: false, showFilter: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="filter-bar"]').exists()).toBe(false)
    })
  })

  describe('事件转发', () => {
    it('点击 RefreshButton → 触发 fetch 事件', async () => {
      const w = mount(IntelList, {
        props: { items: [], loading: false, queueStats: emptyQueue }
      })
      await w.find('[data-test="refresh-button"]').trigger('click')
      expect(w.emitted('fetch')).toBeTruthy()
    })

    it('点击 IntelCard → 触发 item-click 事件, 带 id', async () => {
      const items = [make('click-me', { score: 9.0 })]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      await w.find('[data-test="intel-card"]').trigger('click')
      expect(w.emitted('item-click')).toBeTruthy()
      expect(w.emitted('item-click')?.[0]).toEqual(['click-me'])
    })
  })

  describe('v1.1.1 分数门槛 ≥ 5', () => {
    it('score < 5 的 item 不渲染 (4.9 隐)', () => {
      const items = [
        make('low', { score: 4.9 }),
        make('hi', { score: 7.0 })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(1)
      expect(cards[0]?.text()).toContain('hi')
    })

    it('边界 score=5.0 显示, score=4.999 隐藏', () => {
      const items = [
        make('edge-low', { score: 4.999 }),
        make('edge-hi', { score: 5.0 })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(1)
      expect(cards[0]?.text()).toContain('edge-hi')
    })

    it('override 拉起: 原 score=3.0 override=8.0 → 显示', () => {
      const items = [
        make('boosted', { score: 3.0, user_score_override: 8.0 })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(1)
      expect(cards[0]?.text()).toContain('boosted')
    })

    it('override 压低: 原 score=8.0 override=2.0 → 隐藏', () => {
      const items = [
        make('demoted', { score: 8.0, user_score_override: 2.0 })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(0)
    })

    it('全部低分 → 显示 emptyMessage', () => {
      const items = [make('a', { score: 3.0 }), make('b', { score: 4.0 })]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(true)
      expect(w.text()).toContain('暂无数据')
    })

    it('过滤后 Top 10 仍生效 (15 条混合, 8 条 ≥ 5 → 只显示 8 条, 无展开按钮)', () => {
      const items = [
        ...Array.from({ length: 7 }, (_, i) => make(`low-${i}`, { score: 1 + i * 0.5 })), // 1.0, 1.5, ..., 4.0
        ...Array.from({ length: 8 }, (_, i) => make(`hi-${i}`, { score: 6 + i * 0.5 }))   // 6.0, 6.5, ..., 9.5
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(8)
      expect(w.find('[data-test="expand-all"]').exists()).toBe(false)
    })
  })

  describe('队列提示', () => {
    it('pending > 0 → 显示补处理 banner + 触发 classify-pending', async () => {
      const w = mount(IntelList, {
        props: {
          items: [],
          loading: false,
          queueStats: { pending: 5, processing: 0, done: 0, failed: 0, total: 5 }
        }
      })
      expect(w.text()).toContain('队列中还有 5 条待解析')
      // @vue/test-utils 不支持 :has-text, 改用 findAll 过滤
      const btns = w.findAll('button').filter((b) => b.text().includes('立即补处理'))
      expect(btns).toHaveLength(1)
      await btns[0]!.trigger('click')
      expect(w.emitted('classify-pending')).toBeTruthy()
    })
  })
})
