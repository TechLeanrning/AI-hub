// tests/unit/components/EventList.test.ts
// v1.1.14 (2026-08-01): EventList Today's Pick Top 1 回归测试
// 验: 只显示今日 1 条 / score<6 低优先级徽章且永远显示 / 今日无事件空状态 / loading 1 骨架 / 事件转发

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import type { Event } from '@/types/event'
import type { RawItem } from '@/types/intel'
import EventList from '@/components/intel/EventList.vue'

function makeEvent(over: Partial<Event> = {}): Event {
  const raw: RawItem = {
    source: 'rss-mirror',
    external_id: 'openai-1',
    title: 'OpenAI 发布 GPT-5',
    url: 'https://openai.com/blog/gpt-5',
    snippet: 'GPT-5 1M context',
    published_at: '2026-07-21T00:00:00.000Z',
    meta: { source_type: 'official' }
  }
  return {
    id: 'evt-1',
    signature: 'evt:gpt5|openai|release|2026-07',
    title: 'GPT-5 发布',
    summary: 'OpenAI 发布 GPT-5, 支持 1M context',
    sources: [{ raw, weight: 9.6, snippet: raw.snippet! }],
    entities: { model: 'GPT-5', vendor: 'openai', action: 'release' },
    embedding: [],
    first_seen: new Date().toISOString(),
    last_updated: new Date().toISOString(),
    source_count: 3,
    source_types: ['official', 'media'],
    confidence: 0.97,
    category: 'L0',
    impact: { model: 10, tool: 8, cost: 5, ecosystem: 9 },
    impact_score: 8.3,
    final_score: 8.69,
    why_it_matters: 'GPT-5 是行业里程碑, 1M context 改变应用形态',
    recommendation: 'act_now',
    timeframe: 'today',
    evaluated_at: new Date().toISOString(),
    ...over
  }
}

// 昨天的事件 (evaluated_at 昨天, 不应成为 Today's Pick)
function makeYesterdayEvent(id: string, over: Partial<Event> = {}): Event {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  d.setHours(10, 0, 0, 0)
  return makeEvent({ id, title: `昨日事件 ${id}`, evaluated_at: d.toISOString(), ...over })
}

const emptyQueue = { pending: 0, processing: 0, done: 0, failed: 0, total: 0 }

beforeEach(() => {
  localStorage.setItem('ai-hub:auth', '1')
  setActivePinia(createPinia())
})

describe('v1.1.14 EventList Today\'s Pick', () => {
  describe('加载态', () => {
    it('loading=true → 显示骨架屏 (1 个 placeholder)', () => {
      const w = mount(EventList, {
        props: { events: [], loading: true, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="loading"]').exists()).toBe(true)
      const placeholders = w.findAll('[data-test="loading"] > div')
      expect(placeholders.length).toBe(1)
    })

    // v1.1.43: 今日有数据时 loading 不再整页骨架 (prefetch 合并 / 手动抓取不闪骨架)
    it('v1.1.43: loading=true + events 非空 → 保留事件列表 + 局部刷新提示, 不显示骨架', () => {
      const w = mount(EventList, {
        props: { events: [makeEvent({ id: 'evt-refresh', final_score: 8.0 })], loading: true, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="loading"]').exists()).toBe(false)
      expect(w.find('[data-test="empty"]').exists()).toBe(false)
      expect(w.find('[data-test="refreshing-badge"]').exists()).toBe(true)
      expect(w.text()).toContain('刷新中')
      const cards = w.findAll('[data-test="events"] > [data-test="event-card"]')
      expect(cards).toHaveLength(1)
      expect(cards[0]?.text()).toContain('GPT-5 发布')
    })

    it('v1.1.43: loading=true + events 空 → 仍显示骨架屏 (无旧数据可保留)', () => {
      const w = mount(EventList, {
        props: { events: [], loading: true, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="loading"]').exists()).toBe(true)
      expect(w.find('[data-test="refreshing-badge"]').exists()).toBe(false)
    })
  })

  describe('空状态', () => {
    it('events=[] + loading=false → 显示今日空提示', () => {
      const w = mount(EventList, {
        props: { events: [], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(true)
      expect(w.text()).toContain('今日暂无 AI 情报')
    })

    it('只有昨日事件 → 也显示空状态 (今天 0 条)', () => {
      const w = mount(EventList, {
        props: { events: [makeYesterdayEvent('y-1', { final_score: 9.9 })], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(true)
    })

    it('自定义 emptyMessage', () => {
      const w = mount(EventList, {
        props: { events: [], loading: false, emptyMessage: '自定义提示', queueStats: emptyQueue }
      })
      expect(w.text()).toContain('自定义提示')
    })
  })

  describe('Today\'s Pick Top 1', () => {
    it('标题为 Today\'s Pick, 今日多事件只显示 final_score 最高 1 条', () => {
      const events = [
        makeEvent({ id: 'evt-low', title: '低分事件', final_score: 5.2 }),
        makeEvent({ id: 'evt-high', title: '高分事件', final_score: 9.4 })
      ]
      const w = mount(EventList, {
        props: { events, loading: false, queueStats: emptyQueue }
      })
      expect(w.text()).toContain("Today's Pick")
      const cards = w.findAll('[data-test="events"] > [data-test="event-card"]')
      expect(cards).toHaveLength(1)
      expect(cards[0]?.text()).toContain('高分事件')
      expect(w.text()).not.toContain('低分事件')
    })

    it('今日高分 1 条 + 昨日更高分 → 仍选今日 (Top 1 of the day)', () => {
      const events = [
        makeEvent({ id: 'today', title: '今日事件', final_score: 6.1 }),
        makeYesterdayEvent('yesterday', { final_score: 9.9 })
      ]
      const w = mount(EventList, {
        props: { events, loading: false, queueStats: emptyQueue }
      })
      const cards = w.findAll('[data-test="events"] > [data-test="event-card"]')
      expect(cards).toHaveLength(1)
      expect(cards[0]?.text()).toContain('今日事件')
    })

    it('不显示 "展开全部" 按钮 (Top 1 不需要展开)', () => {
      const events = Array.from({ length: 5 }, (_, i) => makeEvent({ id: `e-${i}`, final_score: 7 + i }))
      const w = mount(EventList, {
        props: { events, loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="expand-all"]').exists()).toBe(false)
    })
  })

  describe('低优先级降级 (score < 6)', () => {
    it('final_score=5.2 → 永远显示 + 灰色低优先级徽章', () => {
      const w = mount(EventList, {
        props: { events: [makeEvent({ final_score: 5.2 })], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="empty"]').exists()).toBe(false)
      const badge = w.find('[data-test="low-priority"]')
      expect(badge.exists()).toBe(true)
      expect(badge.text()).toContain('低优先级 · 今日最高分 5.2')
    })

    it('final_score=7.0 → 不显示低优先级徽章', () => {
      const w = mount(EventList, {
        props: { events: [makeEvent({ final_score: 7.0 })], loading: false, queueStats: emptyQueue }
      })
      expect(w.find('[data-test="low-priority"]').exists()).toBe(false)
    })

    it('v1.1.18: 自定义阈值 (7.0) → final_score=6.5 显示徽章 (Settings 重要性阈值接入)', () => {
      const w = mount(EventList, {
        props: {
          events: [makeEvent({ final_score: 6.5 })],
          loading: false,
          queueStats: emptyQueue,
          lowPriorityThreshold: 7.0
        }
      })
      const badge = w.find('[data-test="low-priority"]')
      expect(badge.exists()).toBe(true)
      expect(badge.text()).toContain('低优先级 · 今日最高分 6.5')
    })

    it('v1.1.18: 自定义阈值 (4.0) → final_score=5.0 不显示徽章', () => {
      const w = mount(EventList, {
        props: {
          events: [makeEvent({ final_score: 5.0 })],
          loading: false,
          queueStats: emptyQueue,
          lowPriorityThreshold: 4.0
        }
      })
      expect(w.find('[data-test="low-priority"]').exists()).toBe(false)
    })
  })

  describe('事件转发', () => {
    it('点击 RefreshButton → 触发 fetch 事件', async () => {
      const w = mount(EventList, {
        props: { events: [], loading: false, queueStats: emptyQueue }
      })
      await w.find('[data-test="refresh-button"]').trigger('click')
      expect(w.emitted('fetch')).toBeTruthy()
    })

    it('点击 EventCard → 触发 item-click 事件, 带 id', async () => {
      const w = mount(EventList, {
        props: { events: [makeEvent({ id: 'evt-click' })], loading: false, queueStats: emptyQueue }
      })
      await w.find('[data-test="event-card"]').trigger('click')
      expect(w.emitted('item-click')).toBeTruthy()
      expect(w.emitted('item-click')?.[0]).toEqual(['evt-click'])
    })
  })
})
