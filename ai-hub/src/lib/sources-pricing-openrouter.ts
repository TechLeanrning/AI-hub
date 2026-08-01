// src/lib/sources-pricing-openrouter.ts
// v1.1.8 (2026-07-21, proposal 2026-07-21-infra-ranking-v4 §Step 3): 直连 OpenRouter API
//
// 为什么 OpenRouter:
// - 免费, 无需 auth (公开 models 列表 endpoint)
// - CORS `access-control-allow-origin: *` (浏览器直连, 不走 vite proxy)
// - 覆盖 100+ 模型 (OpenAI/Anthropic/Google/Meta/Mistral/Cohere/DeepSeek/Qwen/GLM/Doubao/Kimi/Minimax 等)
// - 官方价格源 (不靠 LLM 推断, 不消耗 LLM 配额)
//
// 字段映射:
// - data[].id = "vendor/model" (e.g. "openai/gpt-5.6")
// - data[].pricing.prompt = "0.000001" (USD/token as string, × 1000 = USD/千tokens)
// - data[].pricing.completion = "0.000003" (USD/token)
// - data[].context_length = 256000 (tokens)
//
// 过滤:
// - 只留已知 vendor 前缀 (openai/anthropic/google/deepseek/qwen/zhipu/doubao/kimi/minimax/baidu/iflytek/tencent/huawei/meta-llama/mistralai/cohere/baai/01-ai/meituan 等)
// - 跳过 community finetune (id 含 ":xa-" 后缀 或 第三方 provider prefix 如 together/fireworks/openrouter)
//
// 不换算 USD -> CNY (汇率波动, 让 LLM 搜国产模型时独立报 CNY 价; UI 按 currency 字段显示)

import type { PricingRecord } from '@/types/source'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'

const log = createLogger('M2c-openrouter')

// === OpenRouter API 响应 schema ===

export interface OpenRouterModel {
  /** 模型 id, 格式 "vendor/model" (e.g. "openai/gpt-5.6") */
  id: string
  /** 显示名 (e.g. "OpenAI: GPT-5.6") */
  name: string
  /** 上下文窗口 (tokens) */
  context_length?: number
  /** 价格 (USD/token as string) */
  pricing: {
    prompt: string
    completion: string
  }
}

export interface OpenRouterResponse {
  data: OpenRouterModel[]
}

// === Vendor 前缀白名单 + 归一化映射 ===

/**
 * OpenRouter 的 vendor 前缀 (id 中 "/" 之前的部分) -> 项目内统一 vendor 名
 *
 * 归一化规则:
 * - "alibaba/qwen-..." -> "qwen" (alibaba 是 Qwen 的母公司, 项目内统一用 qwen)
 * - "zhipu/glm-..." -> "glm"
 * - "bytedance/doubao-..." -> "doubao"
 * - "moonshot/kimi-..." -> "kimi"
 * - "meta-llama/llama-..." -> "meta"
 * - "mistralai/..." -> "mistral"
 *
 * 不在白名单的 vendor 直接跳过 (e.g. "together/...", "fireworks/...", ":xa-..." community finetune)
 */
const VENDOR_PREFIX_MAP: Record<string, string> = {
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'google',
  deepseek: 'deepseek',
  qwen: 'qwen',
  alibaba: 'qwen',
  zhipu: 'glm',
  glm: 'glm',
  bytedance: 'doubao',
  doubao: 'doubao',
  moonshot: 'kimi',
  kimi: 'kimi',
  minimax: 'minimax',
  baidu: 'baidu',
  iflytek: 'iflytek',
  tencent: 'tencent',
  huawei: 'huawei',
  'meta-llama': 'meta',
  meta: 'meta',
  mistralai: 'mistral',
  mistral: 'mistral',
  cohere: 'cohere',
  baai: 'baai',
  '01-ai': '01-ai',
  yi: '01-ai',
  meituan: 'meituan',
  microsoft: 'microsoft',
  amazon: 'amazon',
  nvidia: 'nvidia',
  perplexity: 'perplexity',
  xai: 'xai',
  ai21: 'ai21'
}

/** 检查 id 是否为 community finetune (e.g. "openai/gpt-4:xa-xxx") */
function isCommunityFinetune(id: string): boolean {
  return id.includes(':') // OpenRouter 用 ":" 后缀标记 community finetune
}

/** 从 "vendor/model" 解析 vendor 前缀 (返回白名单内的统一名, 不在白名单返 null) */
function normalizeVendor(id: string): string | null {
  const slashIdx = id.indexOf('/')
  if (slashIdx <= 0) return null
  const prefix = id.slice(0, slashIdx).toLowerCase()
  return VENDOR_PREFIX_MAP[prefix] ?? null
}

/** 从 "vendor/model" 提取 model 名 (e.g. "openai/gpt-5.6" -> "gpt-5.6") */
function extractModelName(id: string): string {
  const slashIdx = id.indexOf('/')
  if (slashIdx <= 0) return id
  return id.slice(slashIdx + 1)
}

/** USD/token (string) -> USD/千tokens (number), 失败返 undefined */
function tokenPriceToPerK(usdPerToken: string | undefined): number | undefined {
  if (!usdPerToken) return undefined
  const n = Number.parseFloat(usdPerToken)
  if (!Number.isFinite(n) || n <= 0) return undefined
  // USD/token × 1000 = USD/千tokens (e.g. 0.000001 USD/token -> 0.001 USD/千tokens)
  return Math.round(n * 1000 * 1_000_000) / 1_000_000 // 保留 6 位小数, 避免浮点误差
}

// === 主入口 ===

// v1.1.24: 改相对路径走 proxy (vite dev / prod nginx) — openrouter.ai 国内直连常失败 (GFW/超时),
// 导致 pricing 海外数据路恒空 → LLM 空 → 兜底。proxy 后服务器可达即恢复。
// v1.1.34: 修复 URL — 必须带 /api/v1/models 后缀 (proxy rewrite 去 /api/openrouter 前缀 →
//   openrouter.ai/api/v1/models); 旧值 '/api/openrouter' 重写后为空路径 → 返回 HTML 首页 → JSON parse 失败
const OPENROUTER_API_URL = '/api/openrouter/api/v1/models'

/**
 * 拉 OpenRouter 全量模型 + 价格 (免费, CORS OK, 无需 proxy)
 *
 * @param traceId 跟踪 id (日志关联)
 * @returns PricingRecord[] (全部 currency='USD', meta.source='openrouter')
 *          失败返 [] (safeCall 兜底, 不阻塞主流程 - getLlmPricing 会 fallback 到 LLM 搜)
 */
export async function fetchOpenRouterPricing(traceId: string): Promise<PricingRecord[]> {
  return safeCall('M2c-openrouter', 'fetchOpenRouterPricing', async () => {
    log.info('OpenRouter fetch start', { traceId, fn: 'fetchOpenRouterPricing' })

    const res = await fetch(OPENROUTER_API_URL, {
      method: 'GET',
      headers: { 'Accept': 'application/json' }
    })
    if (!res.ok) {
      throw new Error(`OpenRouter API ${res.status}: ${res.statusText}`)
    }

    const json = (await res.json()) as OpenRouterResponse
    const allModels = json.data ?? []
    log.info('OpenRouter raw models', {
      traceId,
      fn: 'fetchOpenRouterPricing',
      meta: { totalModels: allModels.length }
    })

    const now = new Date().toISOString()
    const out: PricingRecord[] = []
    let skippedCommunity = 0
    let skippedVendor = 0
    let skippedPrice = 0

    for (const model of allModels) {
      // 过滤 community finetune
      if (isCommunityFinetune(model.id)) {
        skippedCommunity++
        continue
      }

      // 过滤非白名单 vendor
      const vendor = normalizeVendor(model.id)
      if (!vendor) {
        skippedVendor++
        continue
      }

      const modelName = extractModelName(model.id)
      if (!modelName) continue

      const inputPrice = tokenPriceToPerK(model.pricing?.prompt)
      const outputPrice = tokenPriceToPerK(model.pricing?.completion)
      // 两个价格都没有 -> 跳过 (免费模型不展示, OpenRouter 有 "0" 价格的免费版)
      if (inputPrice === undefined && outputPrice === undefined) {
        skippedPrice++
        continue
      }

      out.push({
        vendor,
        model: modelName,
        inputPrice,
        outputPrice,
        currency: 'USD', // OpenRouter 全部 USD
        contextWindow: model.context_length,
        changedAt: now,
        meta: {
          source: 'openrouter',
          openrouterId: model.id, // 保留原始 id 便于调试
          openrouterName: model.name
        }
      })
    }

    log.info('OpenRouter fetch done', {
      traceId,
      fn: 'fetchOpenRouterPricing',
      meta: {
        totalModels: allModels.length,
        keptCount: out.length,
        skippedCommunity,
        skippedVendor,
        skippedPrice
      }
    })

    return out
  }, [] as PricingRecord[])
}

// === 测试 re-export ===
export const __test = {
  isCommunityFinetune,
  normalizeVendor,
  extractModelName,
  tokenPriceToPerK,
  VENDOR_PREFIX_MAP
}
