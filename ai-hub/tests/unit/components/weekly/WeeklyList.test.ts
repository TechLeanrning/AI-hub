// tests/unit/components/weekly/WeeklyList.test.ts
// M6 WeeklyList: 列表 + "生成本周" 按钮 + 5 状态

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import WeeklyList from '@/components/weekly/WeeklyList.vue'
import type { WeeklyInsight } from '@/types/intel'

const makeInsight = (id: string): WeeklyInsight => ({
  id,
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  markdown: `## 周报 ${id}\n\n内容`,
  meta: {
    itemCount: 10,
    byCategory: { L0: 1, L1: 2, L2: 3, L3: 2, L4: 2 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: `tr-${id}`
})

describe('M6 WeeklyList', () => {
  beforeEach(() => {
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (生成本周按钮可见)
    setActivePinia(createPinia())
  })
  describe('5 状态切换', () => {
    it('loading=true → 显示骨架屏 3 个 placeholder', () => {
      const w = mount(WeeklyList, { props: { insights: [], loading: true } })
      expect(w.find('[data-test="loading"]').exists()).toBe(true)
      const placeholders = w.findAll('[data-test="loading"] > div')
      expect(placeholders).toHaveLength(3)
    })

    it('insights=[] + loading=false → 显示空提示', () => {
      const w = mount(WeeklyList, { props: { insights: [], loading: false } })
      expect(w.find('[data-test="empty"]').exists()).toBe(true)
      expect(w.text()).toContain('暂无周报')
    })

    it('有 insights → 显示卡片列表', () => {
      const insights = [makeInsight('wi-1'), makeInsight('wi-2')]
      const w = mount(WeeklyList, { props: { insights, loading: false } })
      const cards = w.findAll('[data-test="items"] > [data-test="weekly-card"]')
      expect(cards).toHaveLength(2)
    })
  })

  describe('生成本周 按钮', () => {
    it('loading=false → 显示 "🪄 生成本周"', () => {
      const w = mount(WeeklyList, { props: { insights: [], loading: false } })
      const btn = w.find('[data-test="generate-button"]')
      expect(btn.text()).toContain('生成本周')
      expect(btn.attributes('disabled')).toBeUndefined()
    })

    it('loading=true → 显示 "生成中…" + 禁用', () => {
      const w = mount(WeeklyList, { props: { insights: [], loading: true } })
      const btn = w.find('[data-test="generate-button"]')
      expect(btn.text()).toContain('生成中')
      expect(btn.attributes('disabled')).toBeDefined()
    })

    it('click 触发 generate 事件', async () => {
      const w = mount(WeeklyList, { props: { insights: [], loading: false } })
      await w.find('[data-test="generate-button"]').trigger('click')
      expect(w.emitted('generate')).toBeTruthy()
    })
  })

  describe('卡片 click → open 事件转发', () => {
    it('点击 WeeklyCard 触发 open 事件, 带 id', async () => {
      const insights = [makeInsight('wi-99')]
      const w = mount(WeeklyList, { props: { insights, loading: false } })
      await w.find('[data-test="weekly-card"]').trigger('click')
      expect(w.emitted('open')?.[0]).toEqual(['wi-99'])
    })
  })
})
