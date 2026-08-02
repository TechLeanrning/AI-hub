// tests/unit/components/intel/IntelList.test.ts
// M5 IntelList: 核心装配, 圣经 §B.4 5 分钟仪式
// v1.1.14 (2026-08-01) 回归 Today's Pick Top 1: 只显示今日最高分 1 条, score<6 降级徽章, 永远显示

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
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

// 昨天处理的情报 (ai_processed_at 昨天, 不应成为 Today's Pick)
function makeYesterday(id: string, overrides: Partial<IntelItem> = {}): IntelItem {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  d.setHours(10, 0, 0, 0)
  return make(id, { title: `昨日情报 ${id}`, ai_processed_at: d.toISOString(), ...overrides })
}

const emptyQueue = { pending: 0, processing: 0, done: 0, failed: 0, total: 0 }

describe('M5 IntelList', () => {
  beforeEach(() => {
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (刷新按钮可见)
    setActivePinia(createPinia())
  })
  describe('加载态', () => {
    it('loading=true → 显示骨架屏 (1 个 placeholder)', () => {
      const w = mount(IntelList, {
        props: { items: [], loading: true, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="loading"]').exists()).toBe(true)
      const placeholders = w.findAll('[data-test="loading"] > div')
      expect(placeholders.length).toBe(1)
    })
  })

  describe('空状态', () => {
    it('items=[] + loading=false → 显示今日空提示', () => {
      const w = mount(IntelList, {
        props: { items: [], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(true)
      expect(w.text()).toContain('今日暂无 AI 情报')
    })

    it('只有昨日情报 → 也显示空状态 (今天 0 条)', () => {
      const w = mount(IntelList, {
        props: { items: [makeYesterday('y-1', { score: 9.9 })], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(true)
    })

    it('自定义 emptyMessage', () => {
      const w = mount(IntelList, {
        props: { items: [], loading: false, emptyMessage: '自定义提示', queueStats: emptyQueue }
      })
      expect(w.text()).toContain('自定义提示')
    })
  })

  describe("Today's Pick Top 1 (圣经 §B.4 硬约束)", () => {
    it('标题为 Today\'s Pick, 今日 15 条 → 只显示最高分 1 条', () => {
      const items = Array.from({ length: 15 }, (_, i) => make(`i-${i}`, { score: 5 + i * 0.1 }))
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      expect(w.text()).toContain("Today's Pick")
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(1)
      // 最高分是 i=14 → 5 + 1.4 = 6.4
      expect(cards[0]?.text()).toContain('i-14')
    })

    it('今日高分 1 条 + 昨日更高分 → 仍选今日 (Top 1 of the day)', () => {
      const items = [
        make('today', { score: 6.1 }),
        makeYesterday('yesterday', { score: 9.9 })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(1)
      expect(cards[0]?.text()).toContain('today')
    })

    it('不显示 "展开全部" 按钮 (Top 1 不需要展开)', () => {
      const items = Array.from({ length: 15 }, (_, i) => make(`i-${i}`, { score: 7 + i }))
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="expand-all"]').exists()).toBe(false)
    })
  })

  describe('user_score_override 优先排序', () => {
    it('override 后的 item 成为 Today\'s Pick', () => {
      const items = [
        make('a', { score: 9.0 }),
        make('b', { score: 7.0, user_score_override: 10.0 }), // override 10 > 9
        make('c', { score: 8.0 })
      ]
      const w = mount(IntelList, {
        props: { items, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards[0]?.text()).toContain('b')
    })
  })

  describe('低优先级降级 (score < 6)', () => {
    it('score=4.9 → 永远显示 + 灰色低优先级徽章 (不丢弃)', () => {
      const w = mount(IntelList, {
        props: { items: [make('low', { score: 4.9 })], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(false)
      const badge = w.find('[data-test="low-priority"]')
      expect(badge.exists()).toBe(true)
      expect(badge.text()).toContain('低优先级 · 今日最高分 4.9')
    })

    it('score=7.0 → 不显示低优先级徽章', () => {
      const w = mount(IntelList, {
        props: { items: [make('hi', { score: 7.0 })], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="low-priority"]').exists()).toBe(false)
    })

    it('override 拉起: 原 score=3.0 override=8.0 → 无徽章 (按 effectiveScore 判断)', () => {
      const w = mount(IntelList, {
        props: { items: [make('boosted', { score: 3.0, user_score_override: 8.0 })], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="low-priority"]').exists()).toBe(false)
      const cards = w.findAll('[data-test="items"] > [data-test="intel-card"]')
      expect(cards).toHaveLength(1)
    })

    it('v1.1.18: 自定义阈值 (7.0) → score=6.5 显示徽章 (Settings 重要性阈值接入)', () => {
      const w = mount(IntelList, {
        props: {
          items: [make('mid', { score: 6.5 })],
          loading: false,
          queueStats: emptyQueue,
          lowPriorityThreshold: 7.0
        }
      })
      const badge = w.find('[data-test="low-priority"]')
      expect(badge.exists()).toBe(true)
      expect(badge.text()).toContain('低优先级 · 今日最高分 6.5')
    })
  })

  describe('分类过滤', () => {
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
      const btns = w.findAll('button').filter((b) => b.text().includes('立即补处理'))
      expect(btns).toHaveLength(1)
      await btns[0]!.trigger('click')
      expect(w.emitted('classify-pending')).toBeTruthy()
    })
  })
})
