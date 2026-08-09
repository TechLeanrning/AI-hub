// src/lib/sources-ranking-llm-pricing.ts
// v1.1.44 (2026-08-09): 从 sources-ranking-llm.ts 拆分 — Pricing 源 (LLM 联网抓价格 + OpenRouter/官方直连合并)
// 对外: getLlmPricing() / llmPricingSource
import type { PricingRecord, Source } from '@/types/source'
import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'
import { parseJSON } from './llm-client'
import { safeCall } from './debug-error-boundary'
import { newTraceId, withTrace } from './debug-trace'
import { deepseekWebSearch } from './llm-deepseek'
import { fetchOpenRouterPricing } from './sources-pricing-openrouter'
import { fetchOfficialPricingDeepseek, EMBEDDED_DEEPSEEK_PRICING, EMBEDDED_DOMESTIC_PRICING } from './sources-pricing-official'
import {
  searchAll, currentMonthLabels, isOldModel, LLM_VENDOR_NORMALIZE,
  filterFlagshipPerVendor, enforcePricingRatio, extractLatestModelsFromSearch,
  identifyFlagshipModels,
  chatJSONWithLenientRetry, readCacheStale, writeCache, canCallLLM, log, type LlmPricingResult
} from './infra-llm-shared'

// v1.1.8: user 模板 - JSON schema (替代 markdown 表格), 加 currency 字段支持双货币
// v1.1.9: 加 "每 vendor 最多 2 模型 (旗舰+性价比)" 约束
// v1.1.46: flagships 参数 — DeepSeek 搜索证实的"当前最新旗舰"名单 (替代硬编码示例 qwen3-max/kimi-k2 等)
const PRICING_USER_TEMPLATE = (context: string, latestModels: string[], flagships: string[]) => `联网搜索结果:
${context}

搜索证实的 ${new Date().getFullYear()} 年最新发布模型 (优先列为该厂商旗舰):
${latestModels.length > 0 ? latestModels.map((m) => `- ${m}`).join('\n') : '- (搜索未提取到明确最新模型, 凭搜索结果判断)'}

DeepSeek 联网搜索证实的当前最新旗舰名单 (每个厂商只 1 个, 优先作为价格对象):
${flagships.length > 0 ? [...flagships].map((m) => `- ${m}`).join('\n') : '- (旗舰名单获取失败, 凭搜索结果判断)'}

请只输出 1 个 JSON 数组, 不要任何其他文字/解释/markdown 包裹:

[
  {
    "vendor": "qwen",
    "model": "<当前最新旗舰模型, 从上方旗舰名单/搜索结果选择>",
    "inputPrice": 0.4,
    "outputPrice": 1.2,
    "currency": "CNY",
    "contextWindow": 128000,
    "reason": "阿里云官方 ${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}"
  },
  {
    "vendor": "openai",
    "model": "<当前最新旗舰模型, 从上方旗舰名单/搜索结果选择>",
    "inputPrice": 1.11,
    "outputPrice": 3.33,
    "currency": "USD",
    "contextWindow": 256000,
    "reason": "OpenAI 官网 ${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')} (USD/千tokens)"
  }
]

约束:
- vendor 用英文小写
- **每 vendor 只 1 个旗舰模型 (max/pro/opus/large/ultra/plus 等 OR 最新版本号), 不要列性价比 (mini/flash/lite/haiku) 或小版本变体**
- inputPrice / outputPrice: 数字
- currency: "CNY" (人民币 元/千tokens) 或 "USD" (美元/千tokens), 必填
  - 国产模型 (DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度/讯飞/腾讯/华为/百川/零一/美团) 用 CNY
  - 海外模型 (OpenAI/Anthropic/Google/Meta/Mistral/Cohere) 用 USD
- contextWindow: 数字 (tokens) 或省略
- reason: 1 句中文, 价格来源 (e.g. "官方公开 API 价")

**真实性 > 数量**: 找不到的价格就少输出, 严禁编造. 搜索不到的模型不要列.`
// === 3. Pricing Source (LLM 联网抓价格, vendor 动态) ===

// v1.1.5: system 强约束真实性 + 不编造价格 (per user 2026-07-14 prompt 改造)
// 旧版 prompt 列具体厂商 -> M3 经常塞过时价格; 新版: 行业价格分析师 + 真实性优先
// v1.1.8: 价格单位改双货币 (CNY 元/千tokens + USD 美元/千tokens), 由 LLM 按 vendor 国籍选
// v1.1.9: 加 "每 vendor 最多 2 模型" 约束 (per user 2026-07-21 反馈)
// v1.1.10: 推翻 v1.1.9, 改 "每 vendor 只 1 旗舰" (per user 2026-07-21 第三轮反馈 "只抓旗舰模型")
const PRICING_SYSTEM = `你是一名 AI API 价格分析师。

任务：
根据联网搜索结果，
整理当前主流 LLM API 官方价格。

====================
选择规则
====================

每厂商只 1 个旗舰模型:
- 旗舰 = max/pro/opus/large/ultra/plus 等 OR 最新版本号 (以搜索结果为准, 选当前主推的最新版)
- 不要列性价比 (mini/lite/haiku/fast) 或小版本变体 (**DeepSeek 官方当前旗舰是 v4-flash-0731, 要列**)
- **优先选搜索证实的当年最新发布模型作为该厂商旗舰**

不要列小版本变体或历史版本.

优先：
- 最新旗舰模型
- 当前商业主力模型
- 官方公开 API

如果最新旗舰没有公开价格：
选择当前实际提供 API 的主力模型。

禁止：
- 编造价格
- 编造不存在 API
- 使用非官方报价

====================
价格要求
====================

必须区分：
- input token price
- output token price

价格单位 (currency 字段):
- 国产模型 (DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度/讯飞/腾讯/华为/百川/零一/美团): "CNY" (人民币 元/千tokens)
- 海外模型 (OpenAI/Anthropic/Google/Meta/Mistral/Cohere): "USD" (美元/千tokens)

====================
真实性优先
====================

搜索不到价格：不要猜测。`

/** v1.1.7: 5 个 query (vs 之前 4) - 加国产 top 10 补齐 4 家 (百度/讯飞/腾讯/华为)
 *  v1.1.5: maxResults 10 -> 15; v1.1.7: 15 -> 20 (扩 vendor 覆盖)
 *  quota cost: 5 search + 1 chat = 6 quota (< DAILY_LLM_CALL_LIMIT=60 ✓)
 *  v1.1.8: 扩海外厂商 (加 Llama/Mistral/Cohere) + 国产补齐 (百川/零一/美团)
 *  v1.1.38: 新增 DeepSeek flash 联网搜索主路径 (tools web_search 一步出 JSON),
 *   旗舰判断交给搜索+LLM (替代正则黑名单); 失败静默降级现有博查+Tavily 双源链路
 */

// v1.1.38: DeepSeek web_search 指令 — 非 thinking + json_object, 单位 元/百万 (与前端 ds-search 原生显示一致)
const DS_WEBSEARCH_PROMPT = `你是 AI 大模型价格分析师。使用联网搜索查找当前主流大模型 API 的官方价格。
要求:
1. 每厂商只输出 1 个最新旗舰模型 (当前主推旗舰, 不要 mini/lite/instruct/7b 等轻量变体或旧版本; **DeepSeek 官方当前旗舰是 v4-flash-0731, 必须包含**)
2. 价格必须来自搜索结果 (官方定价页/可信来源), 搜索不到就不要输出该条
3. 输出 JSON 数组, 每条: {"vendor": "英文小写厂商名(如 glm/kimi/qwen/doubao/openai/anthropic/google)", "model": "模型名", "inputPrice": 数字, "outputPrice": 数字, "currency": "CNY"或"USD", "contextWindow": 数字}
4. 价格单位: 国产 CNY 元/百万tokens, 海外 USD 美元/百万tokens
只输出 JSON, 不要任何其他文字。`

/** 解析 DeepSeek web_search 原始 JSON → PricingRecord[] (source 'ds-search') */
function parseDsWebSearchPricing(raw: string, traceId: string): PricingRecord[] {
  const parsed = parseJSON<Array<Record<string, unknown>>>(raw, [], 'ds-websearch-pricing')
  const now = new Date().toISOString()
  const out: PricingRecord[] = []
  for (const r of parsed) {
    const vendorRaw = String(r.vendor ?? '').toLowerCase().trim()
    const vendor = LLM_VENDOR_NORMALIZE[vendorRaw] ?? vendorRaw
    const model = String(r.model ?? '').trim()
    const inputPrice = Number(r.inputPrice)
    const outputPrice = Number(r.outputPrice)
    if (!vendor || !model || !Number.isFinite(inputPrice) || inputPrice <= 0 || !Number.isFinite(outputPrice) || outputPrice <= 0) continue
    if (isOldModel(model)) continue
    const currencyRaw = String(r.currency ?? '').trim().toUpperCase()
    out.push({
      vendor,
      model,
      inputPrice,
      outputPrice,
      currency: currencyRaw === 'USD' ? 'USD' : 'CNY',
      contextWindow: Number.isFinite(Number(r.contextWindow)) && Number(r.contextWindow) > 0 ? Number(r.contextWindow) : undefined,
      changedAt: now,
      meta: { source: 'ds-search' }
    })
  }
  if (out.length > 0) {
    log.info('pricing: ds web_search parsed', {
      fn: 'parseDsWebSearchPricing',
      meta: { traceId, count: out.length, models: out.map((r) => `${r.vendor}/${r.model}`) }
    })
  }
  return out
}

async function fetchPricingInternal(traceId: string): Promise<{ records: PricingRecord[]; dsRecords: PricingRecord[]; latestModels: Set<string> }> {
  const m = currentMonthLabels()
  const queries = [
    `AI API 价格 ${m.compact} 最新旗舰 GPT Claude DeepSeek Llama Mistral 元/千tokens`,
    `GPT Claude DeepSeek Gemini Llama Mistral 旗舰模型 API 价格 对比 ${m.year}`,
    `Qwen GLM Kimi Doubao MiniMax 百川 零一万物 国产大模型 API 定价 ${m.compact}`,
    `智谱 阿里 字节 月之暗面 MiniMax 百川 最新模型 价格 ${m.year}`,
    // v1.1.7: 国产 top 10 补齐 - 百度文心/讯飞星火/腾讯混元/华为盘古/美团 LongCat
    `百度文心 讯飞星火 腾讯混元 华为盘古 美团 LongCat 最新模型 API 定价 ${m.compact}`
  ]

  // v1.1.46: 先问 DeepSeek 当前旗舰名单 (缓存 24h), 注入 DS 搜索 + chat 两条通道
  const flagshipMap = await safeCall('M2c', 'fetchPricingInternal.flagships', () => identifyFlagshipModels(traceId), new Map<string, string>())
  const flagshipList = [...flagshipMap.values()]

  // v1.1.38: DeepSeek flash 联网搜索主路径 (一步出 JSON, 非 thinking) — 失败静默降级
  const dsRecords = await safeCall('M2c-llm-ranking', 'fetchPricingInternal.dsWebSearch', async () => {
    const raw = await deepseekWebSearch(
      DS_WEBSEARCH_PROMPT,
      `查询以下 AI 大模型的最新旗舰 API 价格: ${queries.join('; ')}
DeepSeek 搜索证实的当前最新旗舰名单 (优先查询这些模型的价格): ${flagshipList.length > 0 ? flagshipList.join(', ') : '(名单获取失败, 按 query 自行搜索)'}`,
      traceId,
      { maxTokens: 8000, timeoutMs: 90000 }
    )
    return parseDsWebSearchPricing(raw, traceId)
  }, [] as PricingRecord[])

  // v1.1.19: 三源搜索 (豆包 + 博查 + Tavily), searchAll 内部失败隔离 + URL 去重
  const searchResults: SearchResult[][] = await Promise.all(
    queries.map((q) => searchAll(q, 20, traceId))
  )
  // dedupe by URL (preserve order)
  const seen = new Set<string>()
  const allResults: SearchResult[] = []
  for (const r of searchResults.flat()) {
    if (!seen.has(r.url)) {
      seen.add(r.url)
      allResults.push(r)
    }
  }
  const top = allResults.slice(0, 40)
  const context = top.map((r) => `- [${r.title}](${r.url}) ${r.snippet}`).join('\n')
  // v1.1.12: 从搜索结果提取 "2026 新发布" 模型名, 注入 prompt + 传给 filterFlagshipPerVendor
  const latestModels = extractLatestModelsFromSearch(allResults, m.year)
  // v1.1.46: 旗舰名单 = DeepSeek 搜索证实 (优先) + 搜索结果提取的合并集
  const flagships = [...new Set([...latestModels, ...flagshipList])]
  log.info('pricing: aggregated search results', { fn: 'fetchPricingInternal', meta: { queries: queries.length, dedupedCount: top.length, latestModelCount: latestModels.size, flagshipCount: flagships.length } })

  // v1.1.24: 宽松重试 (第一次空输出 → 追加宽松指令重试, 避免直接兜底) + maxTokens 3000→6000 (防截断, v1.1.21 事件层教训)
  // v1.1.26: maxTokens 6000→60000 (保留 thinking, 上限加一个量级)
  const parsed = await chatJSONWithLenientRetry<LlmPricingResult>(
    'pricing',
    PRICING_SYSTEM,
    PRICING_USER_TEMPLATE(context, [...latestModels], flagships),
    '\n\n【宽松模式】如果搜索结果不足, 请基于你确定了解的公开 API 定价, 输出 5-13 个主流旗舰模型 (国产为主 7+ 个, 海外 3 个), 价格为官方公开的近似值; 严禁编造模型名或价格。',
    traceId,
    { maxTokens: 60000, temperature: 0.2 }
  )
  log.info('pricing: parsed JSON', { fn: 'fetchPricingInternal', meta: { rowCount: parsed.length } })

  // v1.1.5: 兜底默认价格 (LLM 完全没返 / 全被 filter 掉时, 给个最小可用集合)
  // 2026-07-14 公开行情的近似价, 仅供参考
  // v1.1.7: 加国产 top 10 补齐 4 家 (百度/讯飞/腾讯/华为), 价格为近似估值
  // v1.1.8: 加 currency 字段 (国产 CNY, 海外 USD), 加 Llama/Mistral/Cohere 海外模型
  // v1.1.9: fallback 每 vendor 只 1 模型 (后续 filterFlagshipAndValuePerVendor 不会破坏)
  // v1.1.10: 仍兼容 (filterFlagshipPerVendor 对 vendor ≤ 1 全保留)
  // v1.1.23: 重写 — ① meta.source 改 'fallback' (前端不 ×1000, 值直接是 元/百万 / $/百万;
  //   旧 'llm-fetched-*' 语义是 元/千 会 ×1000 → deepseek-v4 0.27 显示 270 元/百万 错误);
  //   ② 模型名更新到 2026-08 最新旗舰 (qwen3-max→qwen3.8-max-preview, doubao-seed-1.6→seed-2-0-pro,
  //   gemini-3-pro→gemini-3.5-pro, deepseek-v4→v4-flash+v4-pro 官方已证价); ③ deepseek 用官方价
  //   (v1.1.20 直连验证: v4-flash 输入1/输出2, v4-pro 输入3/输出6 元/百万), 其余为近似兜底
  const FALLBACK_PRICING: PricingRecord[] = [
    // 国产 (CNY 元/百万tokens, v1.1.23 起统一兜底单位)
    { vendor: 'deepseek', model: 'deepseek-v4-flash', inputPrice: 1, outputPrice: 2, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'deepseek', model: 'deepseek-v4-pro', inputPrice: 3, outputPrice: 6, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'qwen', model: 'qwen3.8-max-preview', inputPrice: 400, outputPrice: 1200, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'glm', model: 'glm-5.2', inputPrice: 1000, outputPrice: 3000, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'doubao', model: 'doubao-seed-2-0-pro', inputPrice: 800, outputPrice: 2000, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'kimi', model: 'kimi-k3', inputPrice: 1000, outputPrice: 3000, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'minimax', model: 'minimax-M3', inputPrice: 1000, outputPrice: 3000, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    // v1.1.36: 移除 huawei/iflytek 兜底 (用户反馈 2026-08-01 "非主流模型, 可以去掉"); baidu/tencent 保留
    { vendor: 'baidu', model: 'ernie-5.0', inputPrice: 20, outputPrice: 60, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'tencent', model: 'hunyuan-turbo', inputPrice: 15, outputPrice: 50, currency: 'CNY', contextWindow: 256000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    // 海外 (USD 美元/百万tokens)
    { vendor: 'openai', model: 'gpt-5.6', inputPrice: 1.11, outputPrice: 3.33, currency: 'USD', contextWindow: 256000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'anthropic', model: 'claude-opus-4.8', inputPrice: 2.5, outputPrice: 12.5, currency: 'USD', contextWindow: 200000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'google', model: 'gemini-3.5-pro', inputPrice: 1.25, outputPrice: 5.0, currency: 'USD', contextWindow: 200000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    // v1.1.8: 新增海外开源厂商
    { vendor: 'meta', model: 'llama-4', inputPrice: 0.5, outputPrice: 0.8, currency: 'USD', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'mistral', model: 'mistral-large-3', inputPrice: 2.0, outputPrice: 6.0, currency: 'USD', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } },
    { vendor: 'cohere', model: 'command-r-plus', inputPrice: 2.5, outputPrice: 10.0, currency: 'USD', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'fallback' } }
  ]

  const now = new Date().toISOString()
  const filtered = parsed
    .map((r) => {
      // v1.1.35: vendor 归一化 (zhipu→glm / moonshot→kimi / alibaba→qwen 等, 与官方/OR 同 key)
      const vendorRaw = String(r.vendor ?? '').toLowerCase().trim()
      const vendor = LLM_VENDOR_NORMALIZE[vendorRaw] ?? vendorRaw
      const model = String(r.model ?? '').trim()
      const inputPrice = Number(r.inputPrice)
      const outputPrice = Number(r.outputPrice)
      const contextWindow = r.contextWindow ? Number(r.contextWindow) : undefined
      // v1.1.8: currency 默认 CNY (LLM 漏返时, 国产模型按 CNY 处理, 海外模型 UI 可视情况标)
      const currencyRaw = String(r.currency ?? '').trim().toUpperCase()
      const currency: 'CNY' | 'USD' = currencyRaw === 'USD' ? 'USD' : 'CNY'
      return {
        vendor,
        model,
        inputPrice: Number.isFinite(inputPrice) && inputPrice > 0 ? inputPrice : undefined,
        outputPrice: Number.isFinite(outputPrice) && outputPrice > 0 ? outputPrice : undefined,
        currency,
        contextWindow: contextWindow && Number.isFinite(contextWindow) ? contextWindow : undefined,
        changedAt: now,
        meta: { source: 'llm-fetched-v1.1.8' as const }
      }
    })
    .filter((p) => {
      // v1.1.5: 老模型直接 hard-filter (v1.1.9: OLD_MODEL_PATTERNS 已提到 module scope)
      if (p.vendor && p.model && isOldModel(p.model)) {
        log.warn('pricing: filter outdated model', { fn: 'fetchPricingInternal', meta: { vendor: p.vendor, model: p.model } })
        return false
      }
      // v1.1.5: 放宽 - 只要有 inputPrice 或 outputPrice 之一 + vendor/model 就保留
      // (旧版要求两者都有, 太严; LLM 经常只返 inputPrice 一栏)
      return p.vendor && p.model && (p.inputPrice || p.outputPrice)
    })

  log.info('pricing: after filter', { fn: 'fetchPricingInternal', meta: { rawRowCount: parsed.length, filteredCount: filtered.length, dsCount: dsRecords.length } })

  // v1.1.38: DS 与 LLM 抽取分通道返回 (getLlmPricing 按优先级 merge:
  //   ds-search (1) > OpenRouter (2) > official-ref (3) > llm-fetched (4))
  if (dsRecords.length === 0 && filtered.length === 0) {
    log.warn('pricing: no valid rows after merge, using fallback defaults', { fn: 'fetchPricingInternal' })
    return { records: FALLBACK_PRICING, dsRecords: [], latestModels }
  }
  return { records: filtered, dsRecords, latestModels }
}

/**
 * v1.1.8: 对外 pricing 入口 - 先调 OpenRouter (免费, 100+ 模型), 再调 LLM 搜 (补国产小厂)
 * v1.1.9: 合并后走 filterFlagshipAndValuePerVendor (每 vendor 最多 2 模型, 旗舰+性价比)
 * v1.1.10: 改 filterFlagshipPerVendor (只 1 旗舰) + enforcePricingRatio (国内 10 + 海外 3)
 *
 * 合并策略:
 * - OpenRouter 为主 (覆盖 OpenAI/Anthropic/Google/Meta/Mistral/Cohere/DeepSeek/Qwen/GLM 等 100+ 模型)
 * - LLM 搜补缺 (OpenRouter 没覆盖的国产小厂 e.g. 百度/讯飞/腾讯/华为/百川/零一/美团)
 * - 按 vendor+model 去重 (OpenRouter 优先, 因为是官方价格源)
 * - v1.1.10: 去重后走 filterFlagshipPerVendor (每 vendor 只 1 旗舰) + enforcePricingRatio (国内 10 + 海外 3)
 * - 配额: 只 LLM 调用计数 (OpenRouter 不消耗 LLM 配额)
 *
 * fallback 链:
 * - quota 超限 -> 读 stale cache
 * - 全失败 -> 读 stale cache
 * - LLM 搜完全失败但 OpenRouter 成功 -> 只返 OpenRouter (不走 FALLBACK_PRICING)
 * - OpenRouter + LLM 都失败 -> fetchPricingInternal 内部兜底 FALLBACK_PRICING
 */
export async function getLlmPricing(): Promise<PricingRecord[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmPricing' })
      return (await readCacheStale<PricingRecord[]>('last-known-pricing-v3')) ?? []
    }
    return safeCall('M2c-llm-ranking', 'getLlmPricing', async () => {
      try {
        // v1.1.8: 并发拉 OpenRouter + LLM 搜 (OpenRouter 免费, 不消耗 LLM 配额)
        // v1.1.12: fetchPricingInternal 返 { records, latestModels } 传搜索信号
        // v1.1.20: 加官方定价页直连 (L1 可信: 真实旗舰 + 真实价格 + 元/百万)
        // v1.1.31: 官方源 = deepseek 直连 (失败→内置官方实测兜底)
        // v1.1.32: EMBEDDED_DOMESTIC_PRICING (人工估值) 不再并入 official 数组 —
        //   改在 OpenRouter 之后 merge (OR 网站真实数据优先, 估值仅补 OR 未覆盖的 vendor)
        const [deepseekOfficial, openRouterPricing, llmResult] = await Promise.all([
          fetchOfficialPricingDeepseek().catch((err) => {
            // v1.1.23: 官方页直连失败 → 用内置官方价兜底 (2026-08-01 官方实测), 不落入过时 FALLBACK
            log.warn('official pricing failed, using embedded official prices', { fn: 'getLlmPricing', meta: { error: String(err) } })
            return [...EMBEDDED_DEEPSEEK_PRICING]
          }),
          fetchOpenRouterPricing(traceId).catch((err) => {
            log.warn('OpenRouter pricing failed, will use LLM only', { fn: 'getLlmPricing', meta: { error: String(err) } })
            return [] as PricingRecord[]
          }),
          fetchPricingInternal(traceId)
        ])
        // v1.1.35: 官方直连"静默失败"兜底 — parseDeepseekPricing 解析失败返回 [] 不抛错,
        //   catch 分支不触发 → 官方价全空 → LLM 的 deepseek 幻觉价 (¥435) 残留
        const officialPricing = deepseekOfficial.length > 0
          ? deepseekOfficial
          : (() => {
              log.warn('official pricing empty, using embedded official prices', { fn: 'getLlmPricing' })
              return [...EMBEDDED_DEEPSEEK_PRICING]
            })()
        const llmPricing = llmResult.records
        const dsPricing = llmResult.dsRecords
        const latestModels = llmResult.latestModels

        // v1.1.9: OpenRouter 数据也走 OLD_MODEL_PATTERNS 过滤 (避免老模型 gpt-4/claude-3 等)
        const cleanOpenRouter = openRouterPricing.filter((r) => !isOldModel(r.model))

        // v1.1.20: merge 优先级官方 → OpenRouter → LLM (可信度降序, 按 vendor+model 去重)

        // v1.1.31: LLM USD 价交叉校验 — OpenRouter 已覆盖的 vendor, LLM 的 USD 记录直接丢弃
        //   修复: 生产实测 LLM 把 "$0.435/百万" 报成 "0.435/千" → ×1000 显示 $435/百万 (差 1000 倍)
        //   OR 是权威美元价源, 同 vendor 下 LLM 美元价只会添乱; LLM 仅保留 OR 未覆盖的 CNY 记录
        const openRouterVendors = new Set(cleanOpenRouter.map((r) => r.vendor.toLowerCase()))
        let llmUsdDropped = 0

        // merge: 官方 → OpenRouter → LLM (按 vendor+model 去重, 官方优先)
        const seen = new Set<string>()
        const merged: PricingRecord[] = []
        for (const r of officialPricing) {
          const key = `${r.vendor}|${r.model}`.toLowerCase()
          if (!seen.has(key)) {
            seen.add(key)
            merged.push(r)
          }
        }
        // v1.1.38: merge 顺序 = 官方(0) → OpenRouter(2) → DS 搜索(1) → 内置参考(3) → LLM(4)
        // v1.1.49: 同模型冲突时 OpenRouter 真实 API 价优先, DS 搜索价只补 OR 缺失的厂商/模型
        //   (用户 2026-08-09 反馈 "kimi-k3 比 glm-5.2 高不合理" — DS 编造价格会覆盖 OR 真实价)
        for (const r of cleanOpenRouter) {
          const key = `${r.vendor}|${r.model}`.toLowerCase()
          if (!seen.has(key)) {
            seen.add(key)
            merged.push(r)
          }
        }
        for (const r of dsPricing) {
          const key = `${r.vendor}|${r.model}`.toLowerCase()
          if (!seen.has(key)) {
            seen.add(key)
            merged.push(r)
          }
        }
        // v1.1.32: 内置人工估值 (official-ref) 在 OR 之后 merge — OR 网站真实数据优先
        for (const r of EMBEDDED_DOMESTIC_PRICING) {
          const key = `${r.vendor}|${r.model}`.toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          merged.push(r)
        }
        for (const r of llmPricing) {
          const key = `${r.vendor}|${r.model}`.toLowerCase()
          if (seen.has(key)) continue
          // v1.1.31: LLM USD + OR 已覆盖该 vendor → 丢弃 (单位错位高发区)
          if (r.currency === 'USD' && openRouterVendors.has(r.vendor.toLowerCase())) {
            llmUsdDropped++
            log.warn('pricing: drop LLM USD record (OpenRouter covers vendor)', {
              fn: 'getLlmPricing',
              meta: { vendor: r.vendor, model: r.model, inputPrice: r.inputPrice, outputPrice: r.outputPrice }
            })
            continue
          }
          seen.add(key)
          merged.push(r)
        }

        // v1.1.10: 每厂商只 1 旗舰 (推翻 v1.1.9 "旗舰+性价比 2 个" 决策)
        // v1.1.12: 传 latestModels 让 filterFlagshipPerVendor 优先选搜索证实的最新模型
        const flagshipFiltered = filterFlagshipPerVendor(merged, latestModels)
        // v1.1.10: 强制国内 top 10 + 海外 top 3 (per user 2026-07-21 第三轮反馈)
        const filtered = enforcePricingRatio(flagshipFiltered)

        log.info('pricing: merged + filtered', {
          fn: 'getLlmPricing',
          meta: {
            officialCount: officialPricing.length,
            openRouterCount: openRouterPricing.length,
            cleanOpenRouterCount: cleanOpenRouter.length,
            llmCount: llmPricing.length,
            llmUsdDropped,
            latestModelCount: latestModels.size,
            mergedCount: merged.length,
            flagshipFilteredCount: flagshipFiltered.length,
            filteredCount: filtered.length
          }
        })

        if (filtered.length > 0) await writeCache('last-known-pricing-v3', filtered)
        return filtered
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmPricing', meta: { error: String(err) } })
        return (await readCacheStale<PricingRecord[]>('last-known-pricing-v3')) ?? []
      }
    }, [])
  })
}

export const llmPricingSource: Source = {
  id: 'llm-pricing',
  async fetch(_since: Date): Promise<RawItem[]> {
    log.info('llm-pricing source.fetch called (use getLlmPricing() instead)', { fn: 'fetch', meta: { since: _since.toISOString() } })
    return []
  }
}
