// tests/unit/views/InsightDetailView.test.ts
// M9 InsightDetailView: 路由 param → useIntel().getById → 渲染
// mock useIntel + useRoute, 验证 getById 调用 + 渲染 title/summary/why_it_matters + 返回按钮

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import type { IntelItem } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  getById: vi.fn()
}))

vi.mock('@/composables/useIntel', () => ({
  useIntel: () => ({
    getById: mocks.getById
  })
}))

// vue-router mock: 返固定 id + router.back spy
const backSpy = vi.fn()
vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return {
    ...actual,
    useRoute: () => ({ params: { id: 'target-id' } }),
    useRouter: () => ({ back: backSpy, push: vi.fn() })
  }
})

import InsightDetailView from '@/views/InsightDetailView.vue'

const sampleItem: IntelItem = {
  id: 'target-id',
  source: 'hn',
  external_id: 'hn-1',
  title: 'Test Title',
  url: 'https://example.com/1',
  snippet: '',
  published_at: '2026-07-07T10:00:00.000Z',
  category: 'L1',
  summary: 'Test summary content',
  why_it_matters: 'Test why it matters',
  impact_area: ['model', 'tool'],
  time_sensitivity: 'short',
  score: 8.5,
  fetched_at: '2026-07-07T09:00:00.000Z',
  ai_processed_at: '2026-07-07T09:01:00.000Z'
}

describe('M9 InsightDetailView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.getById.mockReset()
    backSpy.mockReset()
  })

  it('渲染根节点 + mount 后调 getById("target-id")', async () => {
    mocks.getById.mockResolvedValueOnce(sampleItem)
    mount(InsightDetailView)
    await flushPromises()
    expect(mocks.getById).toHaveBeenCalledWith('target-id')
  })

  it('getById 命中 → 渲染 title + summary + why_it_matters', async () => {
    mocks.getById.mockResolvedValueOnce(sampleItem)
    const w = mount(InsightDetailView)
    await flushPromises()
    const detail = w.find('[data-test="insight-detail"]')
    expect(detail.exists()).toBe(true)
    expect(detail.text()).toContain('Test Title')
    expect(detail.text()).toContain('Test summary content')
    expect(w.find('[data-test="why-it-matters"]').exists()).toBe(true)
  })

  it('getById miss → 渲染 not-found 状态', async () => {
    mocks.getById.mockResolvedValueOnce(null)
    const w = mount(InsightDetailView)
    await flushPromises()
    expect(w.find('[data-test="not-found"]').exists()).toBe(true)
    expect(w.find('[data-test="insight-detail"]').exists()).toBe(false)
  })

  it('返回按钮 click → router.back()', async () => {
    mocks.getById.mockResolvedValueOnce(sampleItem)
    const w = mount(InsightDetailView)
    await flushPromises()
    const back = w.find('[data-test="back-button"]')
    expect(back.exists()).toBe(true)
    await back.trigger('click')
    expect(backSpy).toHaveBeenCalledOnce()
  })

  describe('v1.1.15 decision 决策卡', () => {
    it('item.decision 存在 → 渲染 AI 建议卡 (推荐/影响等级/行动/风险)', async () => {
      const withDecision: IntelItem = {
        ...sampleItem,
        decision: {
          recommendation: 'act_now',
          impact_level: 5,
          action_items: ['评估升级成本', '5% 流量 A/B 测'],
          risks: ['API 成本 +20%'],
          timeframe: 'this_week'
        }
      }
      mocks.getById.mockResolvedValueOnce(withDecision)
      const w = mount(InsightDetailView)
      await flushPromises()
      const card = w.find('[data-test="decision-card"]')
      expect(card.exists()).toBe(true)
      expect(card.find('[data-test="decision-recommendation"]').text()).toBe('立即行动')
      expect(card.find('[data-test="decision-impact-level"]').text()).toBe('★★★★★')
      expect(card.text()).toContain('评估升级成本')
      expect(card.text()).toContain('API 成本 +20%')
      expect(card.text()).toContain('本周')
    })

    it('item 无 decision (旧数据) → 不渲染决策卡', async () => {
      mocks.getById.mockResolvedValueOnce(sampleItem)
      const w = mount(InsightDetailView)
      await flushPromises()
      expect(w.find('[data-test="decision-card"]').exists()).toBe(false)
    })
  })
})
