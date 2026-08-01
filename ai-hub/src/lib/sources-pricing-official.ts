// src/lib/sources-pricing-official.ts
// v1.1.20 (2026-08-01): 官方定价页直连 (L1 可信数据) — 治本"非旗舰" + 真实价格 + 统一单位
//
// 背景 (用户 2026-08-01 反馈 Infra 准确度): LLM 搜索抓价是"推测", 可能非旗舰/编造价格/单位混乱
// 方案: 直连厂商官方定价页, 解析出真实旗舰 + 真实价格
// - 官方页天然只列旗舰 (根治"很多不是旗舰")
// - 价格真实 (非 LLM 编造)
// - 单位天然统一: 元/百万 tokens (国内厂商标准)
//
// 数据源 (每家一个 fetch + parse 函数):
// - deepseek: https://api-docs.deepseek.com/zh-cn/quick_start/pricing (2026-08-01 验证可抓)
// - 智谱/Kimi/火山方舟/阿里/腾讯: 待验证 (下轮补)
//
// 走相对路径 /api/official/{vendor} (dev vite proxy / prod nginx 反代 — 官方页无 CORS 头, 必须 proxy)
// 失败: 抛错由调用方 (getLlmPricing 合并层) safeCall 兜底, 不影响 LLM 搜索兜底

import type { PricingRecord } from '@/types/source'
import { createLogger } from './debug-logger'

const log = createLogger('M2c-official')

/** DeepSeek 定价页 (相对路径, proxy 接) */
const DEEPSEEK_URL = '/api/official/deepseek'

/** 价格数字提取: "1元" / "0.02元" / "3元" → 1 / 0.02 / 3 (支持小数) */
function parsePriceCNY(text: string): number | undefined {
  const m = String(text).replace(/,/g, '').match(/(\d+(?:\.\d+)?)/)
  if (!m) return undefined
  const n = parseFloat(m[1])
  return Number.isFinite(n) ? n : undefined
}

/**
 * 解析 DeepSeek 官方定价页 HTML → PricingRecord[]
 * - 表格结构 (2026-08-01 实测):
 *   <tr><td colspan="2">模型</td><td>deepseek-v4-flash</td><td>deepseek-v4-pro</td></tr>
 *   <tr><td colspan="2">上下文长度</td><td colspan="2">1M</td></tr>
 *   <tr><td rowspan="3">价格</td><td>百万tokens输入（缓存未命中）</td><td>1元</td><td>3元</td></tr>
 *   <tr><td>百万tokens输出</td><td>2元</td><td>6元</td></tr>
 * - 单位: 元/百万 tokens (官方标准)
 * - 只取"缓存未命中"输入价 (标准计费)
 */
export function parseDeepseekPricing(html: string): PricingRecord[] {
  const rows = html.split('<tr>')
  const now = new Date().toISOString()

  // 1. 模型名 (第一个 tr 内: "模型" 后跟 2 个 td)
  let models: string[] = []
  for (const row of rows) {
    const m = row.match(/<td[^>]*>模型<\/td><td[^>]*>([^<]+)<\/td><td[^>]*>([^<]+)<\/td>/)
    if (m) {
      models = [m[1]!.trim(), m[2]!.trim()]
      break
    }
  }
  if (models.length === 0) {
    log.warn('deepseek pricing: model row not found', { fn: 'parseDeepseekPricing' })
    return []
  }

  // 2. 上下文长度 (colspan=2 行: "上下文长度" 后直接是值 td)
  let contextWindow: number | undefined
  for (const row of rows) {
    const m = row.match(/<td[^>]*>上下文长度<\/td><td[^>]*>([^<]+)<\/td>/)
    if (m) {
      const ctxText = m[1]!.trim()
      const num = parsePriceCNY(ctxText)
      // "1M" → 1,000,000; "128K" → 128,000
      if (/k/i.test(ctxText)) contextWindow = Math.round((num ?? 0) * 1000)
      else if (/m/i.test(ctxText)) contextWindow = Math.round((num ?? 0) * 1000000)
      else contextWindow = num
      break
    }
  }

  // 3. 输入价格 (缓存未命中) + 输出价格
  let inputPrices: Array<number | undefined> = []
  let outputPrices: Array<number | undefined> = []
  for (const row of rows) {
    const inputMatch = row.match(/百万tokens输入（缓存未命中）<\/td><td[^>]*>([^<]+)<\/td><td[^>]*>([^<]+)<\/td>/)
    if (inputMatch) {
      inputPrices = [parsePriceCNY(inputMatch[1]!), parsePriceCNY(inputMatch[2]!)]
      continue
    }
    const outputMatch = row.match(/百万tokens输出<\/td><td[^>]*>([^<]+)<\/td><td[^>]*>([^<]+)<\/td>/)
    if (outputMatch) {
      outputPrices = [parsePriceCNY(outputMatch[1]!), parsePriceCNY(outputMatch[2]!)]
    }
  }
  if (inputPrices.length === 0 || outputPrices.length === 0) {
    log.warn('deepseek pricing: price rows not found', { fn: 'parseDeepseekPricing' })
    return []
  }

  const records: PricingRecord[] = models.map((model, i) => ({
    vendor: 'deepseek',
    model,
    inputPrice: inputPrices[i],
    outputPrice: outputPrices[i],
    currency: 'CNY',
    contextWindow,
    changedAt: now,
    meta: { source: 'official-deepseek' }
  }))
  log.info('deepseek official pricing parsed', { fn: 'parseDeepseekPricing', meta: { count: records.length, models } })
  return records
}

/**
 * 拉取 DeepSeek 官方定价 (走 proxy: dev vite / prod nginx)
 * - 无 CORS 头, 浏览器必须走相对路径
 * - 失败抛错 (由合并层兜底, 降级到 LLM 搜索)
 */
export async function fetchOfficialPricingDeepseek(): Promise<PricingRecord[]> {
  const res = await fetch(DEEPSEEK_URL, {
    headers: { Accept: 'text/html' }
  })
  if (!res.ok) throw new Error(`deepseek pricing page ${res.status}`)
  const html = await res.text()
  return parseDeepseekPricing(html)
}

/**
 * v1.1.23: DeepSeek 官方价内置兜底 (2026-08-01 官方页实测, 单位 元/百万 tokens)
 * - 用于官方页直连失败时 (prod nginx 未配 /api/official/deepseek、HTML 结构变更、CORS 等)
 * - 保证 deepseek 价格永不落入过时的 FALLBACK_PRICING (旧数据 v4 0.27/1.1 元/千 → 显示 270 元/百万 错误)
 * - meta.source = 'official-embedded' (前端按官方原生单位处理, 不 ×1000)
 */
export const EMBEDDED_DEEPSEEK_PRICING: readonly PricingRecord[] = [
  { vendor: 'deepseek', model: 'deepseek-v4-flash', inputPrice: 1, outputPrice: 2, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'official-embedded' } },
  { vendor: 'deepseek', model: 'deepseek-v4-pro', inputPrice: 3, outputPrice: 6, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'official-embedded' } }
]

/**
 * v1.1.31: 国产 4 家内置参考价 (智谱/Kimi/火山方舟/阿里百炼)
 * - 背景: 4 家官方定价页均 JS 渲染/登录墙, HTML 直连解析不可行 (2026-08-01 实测:
 *   zhipu/volc 空壳, kimi Mintlify JS, 阿里价格 JS 注入)
 * - v1.1.32: source 改 'official-ref' (参考值, 非官方实测) — 优先级低于 OpenRouter 网站真实数据
 * - v1.1.36: 价格修正 — 旧值 (glm-5.2 1000/3000, kimi-k3 1000/3000, doubao 800/2000,
 *   qwen 400/1200) 是 FALLBACK 时代按"元/千"语义的估值, ×1000 显示后错 100-1000 倍
 *   (用户反馈 2026-08-01 "一百万 token 怎么这么贵, 是不是单位问题").
 *   修正为 2025 各厂商旗舰公开价参考量级 (元/百万 tokens):
 *   glm 旗舰 ~20/100 (glm-4.5 公开价 20/100), kimi ~4/16 (kimi-k2 公开价 4/16),
 *   doubao ~0.8/2.0 (seed 系列一贯低价), qwen max ~2.4/9.6 (qwen3-max 公开价)
 * - 作用: 仅当 OpenRouter 无该 vendor 模型时兜底, 压掉 LLM 幻觉价
 */
export const EMBEDDED_DOMESTIC_PRICING: readonly PricingRecord[] = [
  { vendor: 'glm', model: 'glm-5.2', inputPrice: 20, outputPrice: 100, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } },
  { vendor: 'kimi', model: 'kimi-k3', inputPrice: 4, outputPrice: 16, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } },
  { vendor: 'doubao', model: 'doubao-seed-2-0-pro', inputPrice: 0.8, outputPrice: 2.0, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } },
  { vendor: 'qwen', model: 'qwen3.8-max-preview', inputPrice: 2.4, outputPrice: 9.6, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } }
]
