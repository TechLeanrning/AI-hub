// tests/unit/components/weekly/WeeklyDetail.test.ts
// M6 WeeklyDetail: 周报详情 (v1.1.1 美化版 — Hero + Top 5 Spotlight + 分段 Markdown)
// 测试要点:
//   - Hero header: 周区间 + itemCount + 生成日期 + traceId
//   - showMeta 开关: meta-section (含 weekly-meta + category breakdown slot)
//   - Markdown 切 H2 段落: 每段带 section-body-* data-test, v-html 内容渲染
//   - Top 5 spotlight: 没 items → 不显示区块

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import WeeklyDetail from '@/components/weekly/WeeklyDetail.vue'
import type { WeeklyInsight } from '@/types/intel'

const sampleInsight: WeeklyInsight = {
  id: 'wi-1',
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  // 必须以 ## 开头触发分段, 否则会被当作引言
  markdown: '## 本周要点\n\n本周有 [Claude 5.0](https://anthropic.com/claude-5) 发布.',
  meta: {
    itemCount: 25,
    byCategory: { L0: 2, L1: 5, L2: 8, L3: 6, L4: 4 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: 'tr-1'
}

// v1.1.39: 带 GitHub 板块的周报 (旧周报无 meta.github)
const insightWithGithub: WeeklyInsight = {
  ...sampleInsight,
  meta: {
    ...sampleInsight.meta,
    github: {
      weekStart: '2026-06-29',
      weekEnd: '2026-07-05',
      total: 10,
      typeDistribution: [{ label: 'Python', count: 6, percent: 60, repos: [] }],
      topRepos: [],
      generatedAt: '2026-07-06T10:00:00.000Z'
    }
  }
}

describe('M6 WeeklyDetail', () => {
  it('显示周区间 + itemCount + 生成日期', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    expect(w.text()).toContain('2026-06-29')
    expect(w.text()).toContain('2026-07-05')
    // v1.1.1 美化: "共 25 条情报" → "📊 25 条情报" (Hero stats chip)
    expect(w.text()).toContain('25 条情报')
    expect(w.text()).toContain('2026-07-06')
  })

  it('showMeta=true (默认) → 显示 meta-section (含 weekly-meta + 概况 dl)', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    expect(w.find('[data-test="meta-section"]').exists()).toBe(true)
    expect(w.find('[data-test="weekly-meta"]').exists()).toBe(true)
  })

  it('showMeta=false → 不显示 meta-section', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight, showMeta: false } })
    expect(w.find('[data-test="meta-section"]').exists()).toBe(false)
    expect(w.find('[data-test="weekly-meta"]').exists()).toBe(false)
  })

  it('Markdown 渲染 → 分段后每段标题在 <h2>, body 是 v-html', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    // v1.1.1 美化: markdown-sections 容器 + 每段 section-{idx} + section-body-{idx}
    const sections = w.find('[data-test="markdown-sections"]')
    expect(sections.exists()).toBe(true)
    // 段落 0 标题是 "本周要点" (用 ## 切分后第一段)
    const section0 = w.find('[data-test="section-0"]')
    expect(section0.exists()).toBe(true)
    expect(section0.find('h2').text()).toContain('本周要点')
    // body 含 markdown 渲染的链接
    const body = w.find('[data-test="section-body-0"]')
    expect(body.exists()).toBe(true)
    expect(body.html()).toContain('https://anthropic.com/claude-5')
  })

  it('Markdown 链接渲染为 <a> (含 href)', () => {
    // v1.1.1: 自定义 .weekly-prose 样式替代 prose, 链接默认无 target=_blank (周报是只读)
    //   - 仍含 https://anthropic.com/claude-5 href
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    const body = w.find('[data-test^="section-body-"]')
    expect(body.html()).toContain('<a href="https://anthropic.com/claude-5"')
  })

  it('insight 没有 topItems → 不显示 Top spotlight 区块', () => {
    const noTop: WeeklyInsight = { ...sampleInsight, meta: { ...sampleInsight.meta, topItems: [] } }
    const w = mount(WeeklyDetail, { props: { insight: noTop } })
    expect(w.find('[data-test="top-spotlight"]').exists()).toBe(false)
  })

  it('insight 有 topItems → 显示 Top spotlight (按分数排序)', () => {
    const withTop: WeeklyInsight = {
      ...sampleInsight,
      meta: {
        ...sampleInsight.meta,
        topItems: [
          {
            id: 'i1', category: 'L0', summary: 's', why_it_matters: 'w',
            impact_area: ['model'], time_sensitivity: 'short', score: 9.5,
            fetched_at: '2026-07-01', ai_processed_at: '2026-07-01',
            source: 'hn', external_id: 'e1', title: 'Top1', url: 'https://x.com',
            published_at: '2026-07-01'
          }
        ]
      }
    }
    const w = mount(WeeklyDetail, { props: { insight: withTop } })
    expect(w.find('[data-test="top-spotlight"]').exists()).toBe(true)
    expect(w.text()).toContain('Top1')
  })

  // v1.1.39: GitHub 周报板块
  it('insight.meta.github 存在 → markdown 下方渲染 GitHubWeeklyCard', () => {
    const w = mount(WeeklyDetail, { props: { insight: insightWithGithub } })
    expect(w.find('[data-test="github-weekly-card"]').exists()).toBe(true)
    expect(w.text()).toContain('GitHub 本周 AI 趋势')
  })

  it('insight 无 meta.github (旧周报) → 不渲染 GitHubWeeklyCard', () => {
    const w = mount(WeeklyDetail, { props: { insight: sampleInsight } })
    expect(w.find('[data-test="github-weekly-card"]').exists()).toBe(false)
  })
})
