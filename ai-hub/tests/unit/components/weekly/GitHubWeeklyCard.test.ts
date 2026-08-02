// tests/unit/components/weekly/GitHubWeeklyCard.test.ts
// v1.1.39: GitHub 周报板块组件 — 饼图/legend/万星 Top3 链接/交互展开/空态/兜底徽标

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import GitHubWeeklyCard from '@/components/weekly/GitHubWeeklyCard.vue'
import type { GitHubWeeklyStat } from '@/types/intel'

const baseStat: GitHubWeeklyStat = {
  weekStart: '2026-07-27',
  weekEnd: '2026-08-02',
  total: 42,
  typeDistribution: [
    { label: 'Python', count: 20, percent: 47.6, repos: [{ fullName: 'py/a', url: 'https://github.com/py/a', stars: 500 }] },
    { label: 'TypeScript', count: 12, percent: 28.6, repos: [] },
    { label: 'Rust', count: 10, percent: 23.8, repos: [] }
  ],
  topRepos: [
    { fullName: 'openai/agent-sdk', url: 'https://github.com/openai/agent-sdk', stars: 32000, description: 'Agent SDK', language: 'Python', fallback: false },
    { fullName: 'meta/llama-stack', url: 'https://github.com/meta/llama-stack', stars: 15000, description: null, language: 'Python', fallback: false }
  ],
  generatedAt: '2026-08-02T00:00:00Z'
}

function mountCard(stat: GitHubWeeklyStat) {
  return mount(GitHubWeeklyCard, { props: { stat } })
}

describe('v1.1.39 GitHubWeeklyCard', () => {
  it('渲染卡片: 标题 + 周区间 + 样本数', () => {
    const w = mountCard(baseStat)
    expect(w.find('[data-test="github-weekly-card"]').exists()).toBe(true)
    expect(w.text()).toContain('GitHub 本周 AI 趋势')
    expect(w.text()).toContain('2026-07-27 ~ 2026-08-02')
    expect(w.text()).toContain('样本 42 个')
  })

  it('饼图: 扇区数 = typeDistribution 数, 每扇区有填充色', () => {
    const w = mountCard(baseStat)
    const slices = w.findAll('[data-test^="pie-slice-"]')
    expect(slices).toHaveLength(3)
    expect(slices[0]!.attributes('fill')).toBeTruthy()
  })

  it('legend: 显示 label + count + percent', () => {
    const w = mountCard(baseStat)
    const legends = w.findAll('[data-test^="legend-"]')
    expect(legends).toHaveLength(3)
    expect(w.text()).toContain('Python')
    expect(w.text()).toContain('47.6%')
    expect(w.text()).toContain('TypeScript')
  })

  it('万星 Top3: 渲染链接 + star 格式化 (万)', () => {
    const w = mountCard(baseStat)
    const top = w.findAll('[data-test^="top-repo-"]')
    expect(top).toHaveLength(2)
    expect(top[0]!.find('a').exists()).toBe(false) // 卡片本身就是 a
    expect(top[0]!.attributes('href')).toBe('https://github.com/openai/agent-sdk')
    expect(w.text()).toContain('3.2 万')
    expect(w.text()).toContain('1.5 万')
  })

  it('点击 legend → 展开该类 Top5 repo 列表; 再点收起', async () => {
    const w = mountCard(baseStat)
    expect(w.find('[data-test="expand-list-0"]').exists()).toBe(false)

    await w.find('[data-test="legend-0"]').trigger('click')
    const list = w.find('[data-test="expand-list-0"]')
    expect(list.exists()).toBe(true)
    expect(list.text()).toContain('py/a')
    expect(list.find('a').attributes('href')).toBe('https://github.com/py/a')

    await w.find('[data-test="legend-0"]').trigger('click')
    expect(w.find('[data-test="expand-list-0"]').exists()).toBe(false)
  })

  it('hover 扇区 → 其他扇区淡化 (activeIdx 联动)', async () => {
    const w = mountCard(baseStat)
    const slices = w.findAll('[data-test^="pie-slice-"]')
    await slices[0]!.trigger('mouseenter')
    expect(slices[1]!.classes()).toContain('opacity-40')
    await slices[0]!.trigger('mouseleave')
    expect(slices[1]!.classes()).not.toContain('opacity-40')
  })

  it('无类型数据 → 空态提示, 不渲染饼图', () => {
    const w = mountCard({ ...baseStat, typeDistribution: [], topRepos: [] })
    expect(w.find('[data-test="github-empty"]').exists()).toBe(true)
    expect(w.find('[data-test="github-pie"]').exists()).toBe(false)
  })

  it('fallback 兜底 repo → 显示 "本周活跃" 徽标', () => {
    const w = mountCard({
      ...baseStat,
      topRepos: [{ fullName: 'active/star', url: 'https://github.com/active/star', stars: 89000, description: undefined, language: 'TypeScript', fallback: true }]
    })
    expect(w.text()).toContain('本周活跃热门项目')
    expect(w.text()).toContain('本周活跃')
  })
})
