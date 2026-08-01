// tests/unit/lib/sources-pricing-official.test.ts
// v1.1.20 (2026-08-01): 官方定价页 parser 测试
// 覆盖: DeepSeek HTML 解析 (模型/价格/上下文) / 结构变化降级 (返 []) / 价格数字提取

import { describe, it, expect } from 'vitest'
import { parseDeepseekPricing, EMBEDDED_DEEPSEEK_PRICING } from '@/lib/sources-pricing-official'

// 2026-08-01 实测 DeepSeek 定价页表格结构 (片段)
const DEEPSEEK_HTML = `
<div style="font-size:14px"><b><table style="text-align:center">
<tr><td colspan="2" style="text-align:center">模型</td><td>deepseek-v4-flash</td><td>deepseek-v4-pro</td></tr>
<tr><td colspan="2">BASE URL (OpenAI 格式)</td><td colspan="2"><a href="https://api.deepseek.com">https://api.deepseek.com</a></td></tr>
<tr><td colspan="2">上下文长度</td><td colspan="2">1M</td></tr>
<tr><td rowspan="3">价格<sup>(2)</sup></td><td>百万tokens输入（缓存命中）</td><td>0.02元</td><td>0.025元</td></tr>
<tr><td>百万tokens输入（缓存未命中）</td><td>1元</td><td>3元</td></tr>
<tr><td>百万tokens输出</td><td>2元</td><td>6元</td></tr>
</table></b></div>
`

describe('parseDeepseekPricing (v1.1.20)', () => {
  it('解析模型/输入/输出价格/上下文 (元/百万 tokens)', () => {
    const records = parseDeepseekPricing(DEEPSEEK_HTML)
    expect(records).toHaveLength(2)

    const flash = records.find((r) => r.model === 'deepseek-v4-flash')!
    expect(flash.vendor).toBe('deepseek')
    expect(flash.inputPrice).toBe(1)
    expect(flash.outputPrice).toBe(2)
    expect(flash.currency).toBe('CNY')
    expect(flash.contextWindow).toBe(1000000) // "1M"
    expect(flash.meta?.source).toBe('official-deepseek')

    const pro = records.find((r) => r.model === 'deepseek-v4-pro')!
    expect(pro.inputPrice).toBe(3)
    expect(pro.outputPrice).toBe(6)
  })

  it('只取缓存未命中输入价 (标准计费, 不取缓存命中 0.02)', () => {
    const records = parseDeepseekPricing(DEEPSEEK_HTML)
    const flash = records.find((r) => r.model === 'deepseek-v4-flash')!
    expect(flash.inputPrice).toBe(1)
    expect(flash.inputPrice).not.toBe(0.02)
  })

  it('页面结构变化 (模型行缺失) → 返 [] 不抛错', () => {
    expect(parseDeepseekPricing('<html><body>页面改版</body></html>')).toEqual([])
  })

  it('价格数字提取: 小数/整数/千分位', () => {
    // 通过 parseDeepseekPricing 间接验证 (构造不同价格, 精确匹配 >X元< 避免 "0.02元" 误替换)
    const html = DEEPSEEK_HTML
      .replace('>1元<', '>1,234.56元<')
      .replace('>2元<', '>0.5元<')
    const records = parseDeepseekPricing(html)
    const flash = records.find((r) => r.model === 'deepseek-v4-flash')!
    expect(flash.inputPrice).toBe(1234.56)
    expect(flash.outputPrice).toBe(0.5)
  })
})

// v1.1.23: EMBEDDED_DEEPSEEK_PRICING — 官方页直连失败时的内置官方价 (2026-08-01 官方实测)
describe('EMBEDDED_DEEPSEEK_PRICING (v1.1.23)', () => {
  it('含 v4-flash (1/2) + v4-pro (3/6) 元/百万, source=official-embedded', () => {
    expect(EMBEDDED_DEEPSEEK_PRICING).toHaveLength(2)
    const flash = EMBEDDED_DEEPSEEK_PRICING.find((r) => r.model === 'deepseek-v4-flash')!
    expect(flash.inputPrice).toBe(1)
    expect(flash.outputPrice).toBe(2)
    expect(flash.currency).toBe('CNY')
    expect(flash.meta?.source).toBe('official-embedded')
    const pro = EMBEDDED_DEEPSEEK_PRICING.find((r) => r.model === 'deepseek-v4-pro')!
    expect(pro.inputPrice).toBe(3)
    expect(pro.outputPrice).toBe(6)
  })
})
