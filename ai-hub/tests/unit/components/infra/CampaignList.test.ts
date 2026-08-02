// tests/unit/components/infra/CampaignList.test.ts
// M7 (v1.1.3 重做) CampaignList 组件 — 按 group 分桶渲染
// proposal §2.3: 数据源 useInfra().campaigns (VendorCampaign[], 含 group 字段)

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import CampaignList from '@/components/infra/CampaignList.vue'
import type { VendorCampaign } from '@/types/source'

const makeCampaign = (overrides: Partial<VendorCampaign> = {}): VendorCampaign => ({
  vendor: 'deepseek',
  title: '新用户 $100 抵扣',
  summary: '注册即送 credits',
  audience: 'developer',
  deadline: '2026-08-31',
  link: 'https://deepseek.com/promo',
  type: 'credits',
  group: 'pricing',
  source: 'auto',
  confidence: 0.95,
  fetched_at: '2026-07-14T00:00:00Z',
  ...overrides
})

describe('M7 CampaignList (v1.1.3 group 分桶)', () => {
  beforeEach(() => {
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (刷新按钮可见)
    setActivePinia(createPinia())
  })
  it('空数据 → 显示 "暂无活动数据"', () => {
    const w = mount(CampaignList, { props: { items: [], loading: false } })
    expect(w.text()).toContain('暂无活动数据')
    expect(w.find('[data-test="campaigns-refresh-btn"]').exists()).toBe(true)
  })

  it('渲染: 按 group 分桶 (plan / pricing / event / education / community / other)', () => {
    const items = [
      makeCampaign({ vendor: 'deepseek', type: 'credits', group: 'pricing', title: '送 $100' }),
      makeCampaign({ vendor: 'anthropic', type: 'token_plan', group: 'plan', title: 'Claude Pro' }),
      makeCampaign({ vendor: 'qwen', type: 'hackathon', group: 'event', title: '千问黑客松', confidence: 0.5 }),
      makeCampaign({ vendor: 'openai', type: 'tutorial', group: 'education', title: 'GPT 教程' }),
      makeCampaign({ vendor: 'gemini', type: 'meetup', group: 'community', title: 'Gemini 社区' }),
      makeCampaign({ vendor: 'mistral', type: 'misc', group: 'other', title: '其他活动' })
    ]
    const w = mount(CampaignList, { props: { items, loading: false } })

    // 6 个 group section 都存在 (data-group 属性)
    expect(w.find('[data-group="plan"]').exists()).toBe(true)
    expect(w.find('[data-group="pricing"]').exists()).toBe(true)
    expect(w.find('[data-group="event"]').exists()).toBe(true)
    expect(w.find('[data-group="education"]').exists()).toBe(true)
    expect(w.find('[data-group="community"]').exists()).toBe(true)
    expect(w.find('[data-group="other"]').exists()).toBe(true)

    // 每条 campaign title 都渲染
    expect(w.text()).toContain('送 $100')
    expect(w.text()).toContain('Claude Pro')
    expect(w.text()).toContain('千问黑客松')
    expect(w.text()).toContain('GPT 教程')
    expect(w.text()).toContain('Gemini 社区')
    expect(w.text()).toContain('其他活动')

    // type 显示 (LLM 自由分类)
    expect(w.text()).toContain('credits')
    expect(w.text()).toContain('token_plan')
    expect(w.text()).toContain('hackathon')
  })

  it('空 group 自动隐藏 (v-show 写入 display:none)', () => {
    const items = [
      makeCampaign({ vendor: 'deepseek', type: 'credits', group: 'pricing', title: '送 $100' })
    ]
    const w = mount(CampaignList, { props: { items, loading: false } })

    // pricing section 存在并显示
    const pricing = w.find('[data-group="pricing"]')
    expect(pricing.exists()).toBe(true)
    expect((pricing.element as HTMLElement).style.display).not.toBe('none')

    // plan section DOM 存在但 v-show 隐藏 (display: none)
    // happy-dom isVisible() 不识别 v-show inline style (已知兼容问题), 改查 style.display
    const plan = w.find('[data-group="plan"]')
    expect(plan.exists()).toBe(true)
    expect((plan.element as HTMLElement).style.display).toBe('none')
  })

  it('filter: audience=developer → 只显示 developer', async () => {
    const items = [
      makeCampaign({ vendor: 'deepseek', audience: 'developer', title: 'dev1' }),
      makeCampaign({ vendor: 'qwen', audience: 'user', title: 'user1' })
    ]
    const w = mount(CampaignList, { props: { items, loading: false } })
    await w.find('[data-test="audience-filter"]').setValue('developer')

    expect(w.text()).toContain('dev1')
    expect(w.text()).not.toContain('user1')
  })

  it('低置信度 (confidence < 0.6) 标 ⚠️', () => {
    const items = [
      makeCampaign({ vendor: 'qwen', type: 'hackathon', group: 'event', title: '低置信度活动', confidence: 0.4 })
    ]
    const w = mount(CampaignList, { props: { items, loading: false } })
    expect(w.text()).toContain('低置信度')
  })

  it('refresh 按钮 → emit refresh', async () => {
    const w = mount(CampaignList, { props: { items: [], loading: false } })
    await w.find('[data-test="campaigns-refresh-btn"]').trigger('click')
    expect(w.emitted('refresh')).toBeTruthy()
  })
})