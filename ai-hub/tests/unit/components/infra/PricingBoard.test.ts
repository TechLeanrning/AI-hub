// tests/unit/components/infra/PricingBoard.test.ts
// M7 (v1.1.3 重做) PricingBoard 组件 — 只显示 LLM 抓取价格, 砍 legacyPricing prop

import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import PricingBoard from '@/components/infra/PricingBoard.vue'
import type { PricingRecord } from '@/types/source'

const makeLlmRecord = (overrides: Partial<PricingRecord> = {}): PricingRecord => ({
  vendor: 'qwen',
  model: 'qwen-plus',
  inputPrice: 0.004,
  outputPrice: 0.012,
  changedAt: '2026-07-14T00:00:00Z',
  meta: { source: 'llm-fetched-v1.1.3' },
  ...overrides
})

describe('M7 PricingBoard (v1.1.3)', () => {
  beforeEach(() => {
    localStorage.setItem('ai-hub:auth', '1') // v1.1.41: 管理员登录态 (刷新按钮可见)
    setActivePinia(createPinia())
  })
  it('空数据 → 显示 "暂无价格数据"', () => {
    const w = mount(PricingBoard, { props: { llmPricing: [] } })
    expect(w.text()).toContain('暂无价格数据')
  })

  it('显示 vendor chip / model / 输入价 / 输出价 / 来源 chip', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [makeLlmRecord({ vendor: 'qwen', model: 'qwen-plus' })]
      }
    })
    expect(w.text()).toContain('通义千问') // qwen → vendor label
    expect(w.text()).toContain('qwen-plus')
    // v1.1.20: 单位统一"元/百万" — LLM 抓取 (llm-fetched) 原 /千 × 1000
    expect(w.text()).toContain('¥4/百万')    // 输入价 0.004/千 → 4/百万
    expect(w.text()).toContain('¥12/百万')   // 输出价 0.012/千 → 12/百万
    expect(w.text()).toContain('LLM 抓取')   // 来源 chip (llm-fetched-v1.1.3)
  })

  it('v1.1.20: 官方定价 (official-*) 原生 /百万 不换算', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [
          makeLlmRecord({
            vendor: 'deepseek', model: 'deepseek-v4-flash',
            inputPrice: 1, outputPrice: 2,
            meta: { source: 'official-deepseek' }
          })
        ]
      }
    })
    expect(w.text()).toContain('¥1/百万')
    expect(w.text()).toContain('¥2/百万')
  })

  it('v1.1.20: OpenRouter (USD) → 显示 $X/百万 + tooltip 换算 ≈¥', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [
          makeLlmRecord({
            vendor: 'openai', model: 'gpt-5.6',
            inputPrice: 1.11, outputPrice: 3.33, currency: 'USD',
            meta: { source: 'openrouter' }
          })
        ]
      }
    })
    expect(w.text()).toContain('$1.11/百万')
    expect(w.text()).toContain('$3.33/百万')
    // tooltip 换算 (7.2 汇率)
    const inputCell = w.findAll('td')[2]!
    expect(inputCell.find('span').attributes('title')).toContain('≈¥7.99/百万')
  })

  it('未知 vendor → 显示原字符串 (UNKNOWN_COLOR fallback)', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [makeLlmRecord({ vendor: 'unknown_vendor_xyz', model: 'm1' })]
      }
    })
    // 未知 vendor 显示原字符串 (getVendorColor fallback)
    expect(w.text()).toContain('unknown_vendor_xyz')
  })

  it('多 vendor 多 model → 表格多行', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [
          makeLlmRecord({ vendor: 'qwen', model: 'qwen-plus' }),
          makeLlmRecord({ vendor: 'deepseek', model: 'deepseek-v3.1', inputPrice: 0.001, outputPrice: 0.002 }),
          makeLlmRecord({ vendor: 'anthropic', model: 'claude-opus-4.1', inputPrice: 0.06, outputPrice: 0.3 })
        ]
      }
    })
    const rows = w.findAll('tbody tr')
    expect(rows).toHaveLength(3)
    expect(w.text()).toContain('DeepSeek')
    expect(w.text()).toContain('Anthropic')
    expect(w.text()).toContain('通义千问')
  })

  it('v1.1.3 砍: PricingBoard 没有 legacyPricing prop', () => {
    const w = mount(PricingBoard, { props: { llmPricing: [] } })
    // 组件本身渲染时不报 "legacyPricing" 相关的 console.error
    expect(w.exists()).toBe(true)
    // 表格没有 ark/minimax 硬编码数据行 (只有 header)
    expect(w.findAll('tbody tr')).toHaveLength(0)
  })

  it('来源 chip: llm-fetched-v1.1.2 历史数据也识别为 "LLM 抓取"', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [makeLlmRecord({ meta: { source: 'llm-fetched-v1.1.2' } })]
      }
    })
    expect(w.text()).toContain('LLM 抓取')
  })

  // v1.1.23: fallback 兜底数据 — 原生 /百万 不换算 + 来源 chip 标 "兜底"
  it('v1.1.23: fallback 兜底价 (元/百万 原生) 不 ×1000 + chip 标 "兜底"', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [
          makeLlmRecord({
            vendor: 'deepseek', model: 'deepseek-v4-flash',
            inputPrice: 1, outputPrice: 2,
            meta: { source: 'fallback' }
          })
        ]
      }
    })
    expect(w.text()).toContain('¥1/百万')   // 不换算 (旧 bug: 0.27/千 ×1000 = 270)
    expect(w.text()).toContain('¥2/百万')
    expect(w.text()).toContain('兜底')
  })

  // v1.1.36: official-embedded (官方页直连/内置实测) → chip 标 "官方" (旧版"兜底"误导用户
  //   把官方实测价当成估值; fallback 才标"兜底")
  it('v1.1.36: official-embedded 内置官方价 → chip 标 "官方" + 原生单位', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [
          makeLlmRecord({
            vendor: 'deepseek', model: 'deepseek-v4-pro',
            inputPrice: 3, outputPrice: 6,
            meta: { source: 'official-embedded' }
          })
        ]
      }
    })
    expect(w.text()).toContain('¥3/百万')
    expect(w.text()).toContain('¥6/百万')
    expect(w.text()).toContain('官方')
    expect(w.text()).not.toContain('兜底')
  })

  // v1.1.36: official-ref (人工核对参考价) → chip 标 "参考"
  it('v1.1.36: official-ref 参考价 → chip 标 "参考"', () => {
    const w = mount(PricingBoard, {
      props: {
        llmPricing: [
          makeLlmRecord({
            vendor: 'glm', model: 'glm-5.2',
            inputPrice: 20, outputPrice: 100,
            meta: { source: 'official-ref' }
          })
        ]
      }
    })
    expect(w.text()).toContain('¥20/百万')
    expect(w.text()).toContain('参考')
    expect(w.text()).not.toContain('兜底')
  })

  // v1.1.5: PricingBoard 加 refresh 按钮 (之前没有, 解决 user 反馈 "LLM 价格市场没有同步刷新")
  it('v1.1.5: 渲染 refresh 按钮', () => {
    const w = mount(PricingBoard, { props: { llmPricing: [] } })
    const btn = w.find('[data-test="pricing-refresh-btn"]')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toBe('刷新价格')
  })

  it('v1.1.5: refresh 按钮 → emit refresh', async () => {
    const w = mount(PricingBoard, { props: { llmPricing: [], loading: false } })
    await w.find('[data-test="pricing-refresh-btn"]').trigger('click')
    expect(w.emitted('refresh')).toBeTruthy()
    expect(w.emitted('refresh')).toHaveLength(1)
  })

  it('v1.1.5: loading=true → 按钮禁用 + 显示 "刷新中..."', () => {
    const w = mount(PricingBoard, { props: { llmPricing: [], loading: true } })
    const btn = w.find('[data-test="pricing-refresh-btn"]')
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.text()).toBe('刷新中...')
  })
})