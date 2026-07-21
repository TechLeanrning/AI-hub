// tests/unit/components/EventCard.test.ts
// v2 (2026-07-21): EventCard 渲染测试
// 验: CategoryBadge + ScoreIndicator + recommendation badge + impact mini bar + 多源 badge + emit open-detail

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import type { Event } from '@/types/event'
import type { RawItem } from '@/types/intel'
import EventCard from '@/components/intel/EventCard.vue'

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
    evaluated_at: new Date().toISOString(),
    ...over
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('v2 EventCard', () => {
  it('渲染根节点 + title + summary', () => {
    const e = makeEvent()
    const w = mount(EventCard, { props: { event: e } })
    expect(w.find('[data-test="event-card"]').exists()).toBe(true)
    expect(w.text()).toContain('GPT-5 发布')
    expect(w.text()).toContain('OpenAI 发布 GPT-5, 支持 1M context')
  })

  it('渲染 recommendation badge (act_now=红)', () => {
    const e = makeEvent({ recommendation: 'act_now' })
    const w = mount(EventCard, { props: { event: e } })
    const badge = w.find('[data-test="recommendation"]')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('立即行动')
    expect(badge.classes()).toContain('bg-red-100')
  })

  it('recommendation=monitor -> 蓝色 badge', () => {
    const e = makeEvent({ recommendation: 'monitor' })
    const w = mount(EventCard, { props: { event: e } })
    const badge = w.find('[data-test="recommendation"]')
    expect(badge.text()).toBe('持续关注')
    expect(badge.classes()).toContain('bg-blue-100')
  })

  it('recommendation=wait_for_more_info -> 橙色 badge', () => {
    const e = makeEvent({ recommendation: 'wait_for_more_info' })
    const w = mount(EventCard, { props: { event: e } })
    expect(w.find('[data-test="recommendation"]').text()).toBe('待验证')
  })

  it('recommendation=ignore -> 灰色 badge', () => {
    const e = makeEvent({ recommendation: 'ignore' })
    const w = mount(EventCard, { props: { event: e } })
    expect(w.find('[data-test="recommendation"]').text()).toBe('可忽略')
  })

  it('多源 badge: source_count >= 2 显示 N 源 + 置信度%', () => {
    const e = makeEvent({ source_count: 3, confidence: 0.97 })
    const w = mount(EventCard, { props: { event: e } })
    expect(w.text()).toContain('3 源')
    expect(w.text()).toContain('97%')
  })

  it('单源 (source_count=1) 不显示多源 badge', () => {
    const e = makeEvent({ source_count: 1, confidence: 0.43 })
    const w = mount(EventCard, { props: { event: e } })
    expect(w.text()).not.toContain('1 源')
  })

  it('impact 4 维 label 都渲染 (模型/工具/成本/生态)', () => {
    const e = makeEvent({ impact: { model: 10, tool: 8, cost: 5, ecosystem: 9 } })
    const w = mount(EventCard, { props: { event: e } })
    expect(w.text()).toContain('模型')
    expect(w.text()).toContain('工具')
    expect(w.text()).toContain('成本')
    expect(w.text()).toContain('生态')
  })

  it('expanded=true -> 渲染 why_it_matters + sources', () => {
    const e = makeEvent()
    const w = mount(EventCard, { props: { event: e, expanded: true } })
    expect(w.text()).toContain('GPT-5 是行业里程碑')
    expect(w.text()).toContain('关联来源')
    expect(w.text()).toContain('OpenAI 发布 GPT-5')
  })

  it('expanded=false -> 不渲染 why_it_matters', () => {
    const e = makeEvent()
    const w = mount(EventCard, { props: { event: e, expanded: false } })
    expect(w.text()).not.toContain('GPT-5 是行业里程碑')
  })

  it('expanded=true -> 渲染 timeframe 中文 (today=今天)', () => {
    const e = makeEvent({ timeframe: 'today' })
    const w = mount(EventCard, { props: { event: e, expanded: true } })
    expect(w.text()).toContain('时间窗口: 今天')
  })

  it('article click -> emit open-detail with id', async () => {
    const e = makeEvent({ id: 'evt-click-test' })
    const w = mount(EventCard, { props: { event: e } })
    await w.find('[data-test="event-card"]').trigger('click')
    expect(w.emitted('open-detail')).toBeTruthy()
    expect(w.emitted('open-detail')![0]).toEqual(['evt-click-test'])
  })

  it('showActions=true -> 渲染详情按钮, click 也 emit open-detail', async () => {
    const e = makeEvent({ id: 'evt-action-test' })
    const w = mount(EventCard, { props: { event: e, showActions: true } })
    const btn = w.find('button')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    expect(w.emitted('open-detail')![0]).toEqual(['evt-action-test'])
  })
})
