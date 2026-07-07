// tests/unit/components/infra/QuotaCard.test.ts
// M7 QuotaCard: 4 状态 (未配置/正常/警告/严重) × resetAt 有/无

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import QuotaCard from '@/components/infra/QuotaCard.vue'

describe('M7 QuotaCard', () => {
  it('未配置 (total=0) → 显示"未配置"灰态, 不渲染进度条', () => {
    const w = mount(QuotaCard, { props: { provider: 'ark', used: 0, total: 0 } })
    expect(w.text()).toContain('未配置')
    expect(w.text()).toContain('未配置总额')
    expect(w.find('[data-test="quota-bar"]').exists()).toBe(false)
  })

  it('未配置 (total=-1 边界) → 兜底未配置状态', () => {
    const w = mount(QuotaCard, { props: { provider: 'minimax', used: 0, total: -1 } })
    expect(w.text()).toContain('未配置')
  })

  it('正常状态 (used=5000, total=20000) → 不显示警告/严重文案', () => {
    const w = mount(QuotaCard, { props: { provider: 'ark', used: 5000, total: 20000 } })
    expect(w.text()).toContain('25.0% 使用')
    expect(w.text()).not.toContain('警告')
    expect(w.text()).not.toContain('严重')
    expect(w.text()).not.toContain('⚠️')
    expect(w.text()).not.toContain('🚨')
  })

  it('警告状态 (remaining <= 20% > 10%) → 黄色边框 + 警告文案', () => {
    // remaining = 15% → warning (use% = 85.0%)
    const w = mount(QuotaCard, { props: { provider: 'ark', used: 17000, total: 20000 } })
    expect(w.text()).toContain('警告')
    expect(w.text()).toContain('⚠️')
    expect(w.text()).toContain('85.0% 使用')
  })

  it('严重状态 (remaining <= 10%) → 红色边框 + 严重文案', () => {
    // remaining = 5% → critical
    const w = mount(QuotaCard, { props: { provider: 'minimax', used: 95, total: 100 } })
    expect(w.text()).toContain('严重')
    expect(w.text()).toContain('🚨')
  })

  it('resetAt 提供 → 显示 MM-DD 日期', () => {
    const w = mount(QuotaCard, {
      props: { provider: 'ark', used: 100, total: 20000, resetAt: '2026-08-01T00:00:00Z' }
    })
    expect(w.text()).toContain('08-01')
  })

  it('resetAt 不提供 → 不显示重置日期', () => {
    const w = mount(QuotaCard, { props: { provider: 'ark', used: 100, total: 20000 } })
    expect(w.text()).not.toContain('重置')
  })

  it('自定义 criticalThreshold=0.3 → 30% 触发严重', () => {
    // remaining = 25% → 默认 critical (10%) 不触发, 自定义 30% 触发
    const w = mount(QuotaCard, {
      props: { provider: 'ark', used: 15000, total: 20000, criticalThreshold: 0.3 }
    })
    expect(w.text()).toContain('严重')
  })
})
