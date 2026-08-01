// tests/unit/views/EventDetailView.test.ts
// v1.1.15 (2026-08-01): 新建 EventDetailView 独立测试 (v2 事件详情)
// 覆盖: getEventById 调用 / 渲染 title+summary+why_it_matters / 决策卡渲染 / 无 decision 字段降级 / not-found / 返回

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import type { Event } from '@/types/event'
import type { RawItem } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  getEventById: vi.fn()
}))

vi.mock('@/composables/useIntel', () => ({
  useIntel: () => ({
    getEventById: mocks.getEventById
  })
}))

// vue-router mock: 返固定 id + router.back spy
const backSpy = vi.fn()
vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRoute: () => ({ params: { id: 'evt-target' } }),
    useRouter: () => ({ back: backSpy, push: vi.fn() })
  }
})

import EventDetailView from '@/views/EventDetailView.vue'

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
    id: 'evt-target',
    signature: 'evt:gpt5|openai|release|2026-07',
    title: 'GPT-5 发布',
    summary: 'OpenAI 发布 GPT-5, 支持 1M context',
    sources: [{ raw, weight: 9.6, snippet: raw.snippet! }],
    entities: { model: 'GPT-5', vendor: 'openai', action: 'release' },
    embedding: [],
    first_seen: '2026-07-21T00:00:00.000Z',
    last_updated: '2026-07-21T00:00:00.000Z',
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
    evaluated_at: '2026-07-21T00:00:00.000Z',
    ...over
  }
}

describe('v1.1.15 EventDetailView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.getEventById.mockReset()
    backSpy.mockReset()
  })

  it('渲染根节点 + mount 后调 getEventById("evt-target")', async () => {
    mocks.getEventById.mockResolvedValueOnce(makeEvent())
    mount(EventDetailView)
    await flushPromises()
    expect(mocks.getEventById).toHaveBeenCalledWith('evt-target')
  })

  it('命中 → 渲染 title + summary + why_it_matters', async () => {
    mocks.getEventById.mockResolvedValueOnce(makeEvent())
    const w = mount(EventDetailView)
    await flushPromises()
    const detail = w.find('[data-test="event-detail"]')
    expect(detail.exists()).toBe(true)
    expect(detail.text()).toContain('GPT-5 发布')
    expect(detail.text()).toContain('支持 1M context')
    expect(w.find('[data-test="why-it-matters"]').exists()).toBe(true)
  })

  it('命中 + decision 字段 → 渲染 AI 建议卡 (推荐/影响等级/行动/风险)', async () => {
    mocks.getEventById.mockResolvedValueOnce(
      makeEvent({
        impact_level: 5,
        action_items: ['评估升级成本', '5% 流量 A/B 测'],
        risks: ['API 成本 +20%']
      })
    )
    const w = mount(EventDetailView)
    await flushPromises()
    const card = w.find('[data-test="decision-card"]')
    expect(card.exists()).toBe(true)
    expect(card.find('[data-test="decision-recommendation"]').text()).toBe('立即行动')
    expect(card.find('[data-test="decision-impact-level"]').text()).toBe('★★★★★')
    expect(card.text()).toContain('评估升级成本')
    expect(card.text()).toContain('API 成本 +20%')
  })

  it('无 decision 字段 (旧数据) → 决策卡降级为 recommendation/timeframe, 无行动列表', async () => {
    mocks.getEventById.mockResolvedValueOnce(makeEvent({}))
    const w = mount(EventDetailView)
    await flushPromises()
    expect(w.find('[data-test="decision-card"]').exists()).toBe(true)
    expect(w.find('[data-test="decision-actions"]').exists()).toBe(false)
    expect(w.find('[data-test="decision-risks"]').exists()).toBe(false)
  })

  it('getEventById miss → 渲染 not-found 状态', async () => {
    mocks.getEventById.mockResolvedValueOnce(null)
    const w = mount(EventDetailView)
    await flushPromises()
    expect(w.find('[data-test="not-found"]').exists()).toBe(true)
    expect(w.find('[data-test="event-detail"]').exists()).toBe(false)
  })

  it('返回按钮 click → router.back()', async () => {
    mocks.getEventById.mockResolvedValueOnce(makeEvent())
    const w = mount(EventDetailView)
    await flushPromises()
    await w.find('[data-test="back-button"]').trigger('click')
    expect(backSpy).toHaveBeenCalledOnce()
  })
})
