// src/lib/infra-llm-shared.ts
// v1.1.44 (2026-08-09): 从 sources-ranking-llm.ts 拆分 — 三大 LLM 数据源 (ranking/campaigns/pricing) 共享基础设施
//   - 配额守门 (dailyLlmCallCount + lastDailyReset, 独立于 weekly 7d counter)
//   - 24h 缓存 (last-known-* meta key) + stale fallback + updatedAt (IfDue 判断)
//   - 搜索融合 searchAll (博查 + Tavily 双源, 失败隔离 + URL 去重)
//   - 过滤工具 (老模型/旗舰/非旗舰/国内/海外/版本号提取/搜索信号/vendor 归一化)
//   - LLM JSON 宽松重试 chatJSONWithLenientRetry
// 本文件只放无状态/低耦合基础设施, 三大数据源见 sources-ranking-llm-{ranking,campaigns,pricing}.ts

import type { SourceConfig } from '@/types/source'
import type { PricingRecord } from '@/types/source'
import type { SearchResult } from '@/types/llm'
import { searchWeb } from './web-search'
import { chatWithRetry, parseJSON } from './llm-client'
import type { LLMTask } from './llm-client'
import { deepseekWebSearch } from './llm-deepseek'
import { safeCall } from './debug-error-boundary'
import { createLogger } from './debug-logger'
import { getMeta, setMeta } from './storage-queue'
// v1.1.3: VALID_DIMENSIONS / VALID_GROUPS re-export 向后兼容 (旧 import 从 sources-ranking-llm 拿)
export { VALID_DIMENSIONS, VALID_GROUPS } from '@/types/source'

// === v1.1.19: 三源搜索融合 (豆包 + 博查 + Tavily) ===
// 背景 (用户 2026-08-01 反馈 Infra 准确度): 原只走豆包单一搜索源, 证据不足
// - 博查: 国内直连 + 真实 URL + summary 长文 (信息量最大)
// - Tavily: 结构化 + score (AI 搜索质量高, 事件层已验证)
// - v1.1.25: 豆包腿 → DeepSeek Responses API web_search (llm.search 走路由)
// - v1.1.29: **DeepSeek web_search 弃用** (生产 126B 请求永久挂起, 用户拍板) →
//   改走独立 searchWeb (博查 + Tavily 双源, 从 LLM provider 解耦)
async function searchAll(query: string, maxResults: number, traceId: string): Promise<SearchResult[]> {
  const results = await searchWeb(query, maxResults, traceId)
  await incrementDailyCount()
  return results
}

// === v1.1.46: 先问 DeepSeek 当前旗舰模型名单 (用户 2026-08-09 建议) ===
// 背景: RANKING/PRICING prompt 硬编码旧旗舰 (qwen3-max/kimi-k2/glm-5.2/gpt-5.6) → 排名/价格总返旧模型。
// 方案: 一次 DeepSeek 原生联网搜索, 让模型自己找出"当前各厂商最新旗舰", 缓存 24h,
//   后续 ranking/pricing prompt 注入这份真实名单 (替代硬编码示例), 失败降级为空名单 (走原逻辑)。
const FLAGSHIP_IDENTIFY_PROMPT = `你是 AI 行业分析师。使用联网搜索查找 ${new Date().getFullYear()} 年${new Date().getMonth() + 1}月当前各主流 AI 厂商的最新旗舰模型。

要求:
1. 每个厂商只输出 1 个当前最新旗舰模型 (当前主推, 不是旧版本/性价比变体)
2. 旗舰 = 官方定位最高端的模型 (max/pro/opus/ultra/large 等或最新版本号)
3. 只列搜索证实真实存在的模型, 搜索不到就不输出该厂商
4. 覆盖厂商: DeepSeek / Qwen / GLM / Kimi / Doubao / MiniMax / 百度文心 / 讯飞星火 / 腾讯混元 / OpenAI / Anthropic / Google / Meta / Mistral 等主流厂商
5. 输出 JSON 数组, 每条: {"vendor": "英文小写厂商名", "model": "完整模型名"}
只输出 JSON, 不要任何其他文字。`

/**
 * 识别当前各厂商最新旗舰模型 (DeepSeek 联网搜索, 24h 缓存)
 * @returns Map<vendor, model> (失败/无 key → 空 Map, 调用方降级原逻辑)
 */
export async function identifyFlagshipModels(traceId: string): Promise<Map<string, string>> {
  const cached = await readCache<Array<{ vendor: string; model: string }>>('flagship-models-v1')
  if (cached && cached.length > 0) {
    log.info('flagship models (cached)', { fn: 'identifyFlagshipModels', meta: { traceId, count: cached.length } })
    return new Map(cached.map((x) => [x.vendor, x.model]))
  }
  const raw = await safeCall('M2c', 'identifyFlagshipModels.ds', async () => {
    const text = await deepseekWebSearch(
      FLAGSHIP_IDENTIFY_PROMPT,
      `请搜索并列出当前各主流 AI 厂商的最新旗舰模型名单。今天的日期: ${new Date().toISOString().slice(0, 10)}`,
      traceId,
      { maxTokens: 4000, timeoutMs: 60000 }
    )
    return text
  }, '')
  const parsed = parseJSON<Array<Record<string, unknown>>>(raw, [], 'flagship-models')
  const map = new Map<string, string>()
  for (const r of parsed) {
    const vendorRaw = String(r.vendor ?? '').toLowerCase().trim()
    const model = String(r.model ?? '').trim()
    const vendor = LLM_VENDOR_NORMALIZE[vendorRaw] ?? vendorRaw
    if (!vendor || !model) continue
    if (isOldModel(model)) continue
    map.set(vendor, model)
  }
  if (map.size > 0) {
    await writeCache('flagship-models-v1', [...map].map(([vendor, model]) => ({ vendor, model })))
    log.info('flagship models identified', { fn: 'identifyFlagshipModels', meta: { traceId, count: map.size, models: [...map.values()] } })
  }
  return map
}

// === 搜索 query 当月时间标签 (确保搜到当月最新, 不写死月份) ===

const EN_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'] as const

/** 生成当月时间标签 (覆盖 query 用到的中英文格式, 避免硬编码 "2026年7月" 下月过期) */
function currentMonthLabels(): { zh: string; en: string; compact: string; year: string } {
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  return {
    zh: `${year}年${month}月`,
    en: `${year} ${EN_MONTHS[month - 1]}`,
    compact: `${year} ${month}月`,
    year: `${year}`
  }
}
// === v1.1.8: 3 个 LLM JSON 输出 schema (跟 event-cluster.ts:60 同款 pattern) ===

/** LLM ranking 输出: 10 行 × 8 维 score (1-10, 10=最强) */
interface LlmRankingResult {
  vendor: string
  model: string
  scores: {
    coding: number
    agent: number
    reasoning: number
    math: number
    multimodal: number
    general: number
    speed: number
    tool: number
  }
  reason: string
}

/** LLM pricing 输出: 含 currency 字段支持双货币 (CNY 元/千tokens, USD 美元/千tokens) */
interface LlmPricingResult {
  vendor: string
  model: string
  inputPrice: number
  outputPrice: number
  currency: 'CNY' | 'USD'
  contextWindow?: number
  reason: string
}

/** LLM campaigns 输出: 含 group (UI 分桶主键) + deadline */
interface LlmCampaignsResult {
  vendor: string
  title: string
  summary: string
  audience: 'developer' | 'user'
  type: string
  group: 'plan' | 'pricing' | 'event' | 'education' | 'community' | 'other'
  deadline?: string
  link: string
  reason: string
}
// === Daily quota counter (提案 §2.6: 30 LLM calls/天, 独立于 weekly 7d counter) ===

const DAILY_RESET_MS = 24 * 60 * 60 * 1000

async function getDailyCount(): Promise<number> {
  const lastReset = await getMeta('lastDailyReset')
  if (lastReset && typeof lastReset === 'string') {
    if (Date.now() - new Date(lastReset).getTime() > DAILY_RESET_MS) {
      await setMeta('dailyLlmCallCount', 0)
      await setMeta('lastDailyReset', new Date().toISOString())
      return 0
    }
  } else {
    await setMeta('lastDailyReset', new Date().toISOString())
  }
  const count = await getMeta('dailyLlmCallCount')
  return (count as number | null) ?? 0
}

async function incrementDailyCount(): Promise<number> {
  const next = (await getDailyCount()) + 1
  await setMeta('dailyLlmCallCount', next)
  return next
}

async function canCallLLMDaily(): Promise<boolean> {
  return (await getDailyCount()) < DAILY_LLM_CALL_LIMIT
}

/**
 * v1.1.3 dev-only: 重置每日 LLM 配额计数
 * - 测试时被 30 calls/天 锁死, 浏览器 console 调一下即可继续测试
 * - 不导出到 UI (避免误触, 仅 console / e2e 测试用)
 */
export async function resetDailyQuota(): Promise<void> {
  await setMeta('dailyLlmCallCount', 0)
  await setMeta('lastDailyReset', new Date(Date.now() - DAILY_RESET_MS - 1).toISOString())
  log.info('daily LLM quota reset (dev)', { fn: 'resetDailyQuota' })
}

/**
 * v1.1.3 dev-only: 查当前每日配额状态
 */
export async function getDailyQuotaStatus(): Promise<{ used: number; limit: number; resetAt: string }> {
  const used = await getDailyCount()
  const lastReset = await getMeta('lastDailyReset')
  const resetAt = typeof lastReset === 'string'
    ? new Date(new Date(lastReset).getTime() + DAILY_RESET_MS).toISOString()
    : new Date().toISOString()
  return { used, limit: DAILY_LLM_CALL_LIMIT, resetAt }
}

const log = createLogger('M2c-llm-ranking')

// === 配置常量 ===

/** v1.1.4 决策: 不固定 TRACKED_VENDORS, LLM 每次刷新动态决定 Top 10
 *  保留 const 仅给配额守门 / 日志 / 测试参考 (不再用于循环搜索)
 *  v1.1.4: 砍 stepfun 换 minimax (MiniMax-M3 比 StepFun 强, per user 2026-07-14 决策)
 *  v1.1.5: 8 维 (cost->tool), score 1-10 (10=最强, 1=最弱); 比例 7 国内 : 3 海外 (per user 2026-07-14)
 *  v1.1.9: 7:3 从 "prompt 引导" 改为 "解析后 enforce" (LLM 经常返 5:5, 靠 prompt 不靠谱)
 */
export const EXPECTED_RANKING_COUNT = 80  // 10 model × 8 dim = 80 entries
export const DOMESTIC_RATIO = 7          // 7 国内 (v1.1.5: 6 -> 7, per user 2026-07-14)
export const OVERSEAS_RATIO = 3          // 3 海外 (v1.1.5: 4 -> 3, per user 2026-07-14)
// v1.1.10: pricing 国内 top 10 + 海外 top 3 (per user 2026-07-21 第三轮反馈)
// 独立于 ranking 的 DOMESTIC_RATIO/OVERSEAS_RATIO (ranking 保持 7:3 不变)
export const PRICING_DOMESTIC_TOP = 10
export const PRICING_OVERSEAS_TOP = 3

/** 提案 §2.6: 每日 LLM call 60 上限 (v1.1.4: 30 -> 60, 搜索次数翻倍)
 *  - ranking fetch 用 3 个 search query (国内/海外/综合) = 3 quota
 *  - campaigns fetch 用 4 个 search query (plan/pricing/event/hackathon) = 4 quota
 *  - pricing fetch 用 3 个 search query (国内/海外/对比) = 3 quota
 *  - 全部刷新一轮 = 10 quota, 60/10 = 6 轮/天
 */
export const DAILY_LLM_CALL_LIMIT = 60

/** 提案 §2.6: 24h TTL (cache 24h 后视为 stale, 走 refresh) */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000

/** Source configs (统一 24h interval, 凌晨 3 点定时触达) */
export const llmRankingConfig: SourceConfig = {
  id: 'llm-ranking',
  interval: { hours: 24 },
  enabled: () => true,
  maxItems: 1
}
export const llmCampaignsConfig: SourceConfig = {
  id: 'llm-campaigns',
  interval: { hours: 24 },
  enabled: () => true,
  maxItems: 1
}
export const llmPricingConfig: SourceConfig = {
  id: 'llm-pricing',
  interval: { hours: 24 },
  enabled: () => true,
  maxItems: 8
}

// === v1.1.9: 国内 vendor 白名单 (用于 7:3 强制 + 每厂商过滤) ===

/**
 * 国内厂商集合 (per user 2026-07-21 反馈 "7 国内 3 国外")
 * 用于 enforceDomesticOverseasRatio 判断 vendor 是否国内
 * 同步 OpenRouter vendor 归一化后的名字 (zhipu->glm, bytedance->doubao, moonshot->kimi, meta-llama->meta 等)
 */
const DOMESTIC_VENDORS = new Set([
  'deepseek', 'qwen', 'alibaba',
  'glm', 'zhipu',
  'doubao', 'bytedance',
  'kimi', 'moonshot',
  'minimax',
  'baidu', 'iflytek', 'tencent', 'huawei',
  'baai', '01-ai', 'yi',
  'meituan'
])

function isDomestic(vendor: string): boolean {
  return DOMESTIC_VENDORS.has(vendor.toLowerCase().trim())
}

// === v1.1.35: LLM 输出 vendor 归一化 (与 OpenRouter VENDOR_PREFIX_MAP 对齐) ===
/**
 * LLM 常输出 zhipu/moonshot/alibaba 等别名, 与项目统一名 (glm/kimi/qwen) 不同 key
 * → filterFlagshipPerVendor 按 vendor 分组各自保留 → 同模型重复显示
 * (生产实测: "zhipu glm-5.2 LLM 抓取" 与 "glm glm-5.2 official-ref" 并存)
 * 归一化后与官方/OR 同 key → merge 去重 + 优先级正常生效
 */
const LLM_VENDOR_NORMALIZE: Record<string, string> = {
  zhipu: 'glm',
  bigmodel: 'glm',
  moonshot: 'kimi',
  moonshotai: 'kimi',
  alibaba: 'qwen',
  bytedance: 'doubao',
  volcengine: 'doubao',
  volc: 'doubao',
  'meta-llama': 'meta',
  mistralai: 'mistral',
  xai: 'xai',
  '01-ai': '01-ai',
  baidu: 'baidu',
  iflytek: 'iflytek',
  tencent: 'tencent',
  huawei: 'huawei',
  // v1.1.38: 中文名 (DeepSeek web_search 实测输出 "智谱AI"/"月之暗面"/"字节跳动")
  '智谱ai': 'glm',
  '智谱': 'glm',
  '月之暗面': 'kimi',
  '字节跳动': 'doubao',
  '豆包': 'doubao',
  '阿里巴巴': 'qwen',
  '阿里': 'qwen',
  '通义千问': 'qwen',
  '深度求索': 'deepseek',
  '百度': 'baidu',
  '讯飞': 'iflytek',
  '科大讯飞': 'iflytek',
  '腾讯': 'tencent',
  '华为': 'huawei',
  '美团': 'meituan'
}

// === v1.1.10: 海外 vendor 白名单 (ranking OpenRouter 候选池过滤, 避免 100+ 模型全塞 LLM) ===
/**
 * 海外厂商白名单 (与 PRICING_SYSTEM prompt 中 "海外: OpenAI/Anthropic/Google/Meta/Mistral/Cohere" 对齐)
 * 用于 fetchRankingInternal 拉 OpenRouter 候选池时过滤, 只保留主流海外 vendor
 */
const OVERSEAS_WHITELIST = new Set(['openai', 'anthropic', 'google', 'meta', 'mistral', 'cohere'])

/**
 * v1.1.11: 海外厂商优先级 (pricing 海外 top 3 选择用, 不按价格排)
 * per user 2026-07-22 反馈 "没有 gpt 和 claude" - 旧版按价格排序, OpenAI/Google 因价格低被挤出 top 3
 * 优先级: OpenAI > Anthropic > Google > Meta > Mistral > Cohere (三大厂优先)
 */
const OVERSEAS_PRIORITY = ['openai', 'anthropic', 'google', 'meta', 'mistral', 'cohere']

// === v1.1.9: 老模型黑名单 + 旗舰/性价比 pattern (module scope) ===

/**
 * v1.1.5: 老模型黑名单 (per user 2026-07-14 反馈 "10 个不是最新的模型")
 * v1.1.9: 提到 module scope, 供 OpenRouter + LLM 数据共用
 * LLM 偶尔会塞 gpt-4 / claude-3 / deepseek-v3 等老版本进来, 这里 hard filter
 * v1.1.23: 补国产旧旗舰 (2026-08 视角已过时): kimi-k1/k2 / doubao-seed-1.x / minimax-M1/M2.x /
 *   qwen3-max (2025) / glm-5.0/5.1 — 用户反馈排名/价格市场出现旧旗舰 (kimi-k2 等)
 */
const OLD_MODEL_PATTERNS = [
  /gpt-?[34]\b/i, /gpt-?3\.5/i, /claude-?[23]\b/i, /claude-?instant/i,
  /deepseek-?v[23]\b/i, /qwen-?[12]\b/i, /qwen-?max-?old/i,
  /glm-?[34]\b/i, /mistral-?7b/i, /llama-?[12]\b/i,
  /step/i,  // 砍 stepfun / Step 系列
  /\bo1\b/i,  // v1.1.12: o1 系列 (o1/o1-pro/o1-mini, 2024 年老 reasoning 模型, 价格极高但非当前旗舰)
  // v1.1.23: 国产旧旗舰 (2025 → 2026 换代)
  /kimi-?k[12]\b/i,            // kimi-k1/k2 旧, kimi-k3 最新
  /doubao-?seed-?1(\.\d+)?\b/i,  // seed-1.x 旧, doubao-seed-2-0-pro 最新
  /minimax-?m[12](\.\d+)?\b/i,   // M1/M2/M2.7 旧, minimax-M3 最新
  /qwen-?3-?max\b/i,           // qwen3-max (2025-06) 旧, qwen3.8-max-preview 最新
  /glm-?5\.[01]\b/i,           // glm-5.0/5.1 旧, glm-5.2 最新
  // v1.1.37: 海外旧旗舰 (用户反馈 2026-08-01 "gpt-5.5 / gemini-2.5-pro 非旗舰")
  /gpt-?\s*5\.[0-5]\b/i,       // gpt-5.0~5.5 旧 (2025), 当前 OR 旗舰是 5.6 代号系列 (luna/terra/sol)
  /gemini-?\s*[0-2](\.\d+)?\b/i, // gemini-0.x~2.x 旧, 3.x 当前
  // v1.1.40: DeepSeek R 系列旧推理模型 (用户反馈 2026-08-01 "R2 都出来了, 没有 7.31 flash")
  /deepseek-?\s*r[12]\b/i      // deepseek-r1/r2 旧推理, 当前是 v4-flash(-0731)/v4-pro
]

function isOldModel(model: string): boolean {
  return OLD_MODEL_PATTERNS.some((p) => p.test(model))
}

/**
 * v1.1.9: 旗舰模型 pattern (per user 2026-07-21 反馈 "每厂商最多 2 模型 (旗舰+性价比)")
 * v1.1.10: 保留, 用于 filterFlagshipPerVendor (砍 value 分支后只剩旗舰识别)
 * 匹配 max/pro/opus/ultra/plus/premium/large/big/flagship/top/seed/pangu 等
 */
const FLAGSHIP_PATTERNS = [
  /\bmax\b/i, /\bpro\b/i, /\bopus\b/i, /\bultra\b/i, /\bplus\b/i, /\bpremium\b/i,
  /\blarge\b/i, /\bbig\b/i, /\bflagship\b/i, /\btop\b/i, /\bseed\b/i, /\bpangu\b/i,
  // v1.1.49: DeepSeek 当前官方主推旗舰就是 v4-flash-0731 (用户 2026-08-09 拍板在用模型)
  /\bflash-0731\b/i
]

/** v1.1.49: DeepSeek v4-flash(-0731) 是官方当前旗舰 — flash 在其他厂商是轻量版, 在 DeepSeek 不是 */
const DS_FLASH_FLAGSHIP = /deepseek-?\s*v4-?\s*flash\b/i

function isFlagship(model: string): boolean {
  if (DS_FLASH_FLAGSHIP.test(model)) return true
  return FLAGSHIP_PATTERNS.some((p) => p.test(model))
}

/**
 * v1.1.11: 非旗舰黑名单 (性价比/小版本/轻量模型)
 * 用于 filterFlagshipPerVendor 先过滤掉非旗舰, 避免 mini/flash/lite/haiku 等被误选为旗舰
 * per user 2026-07-22 反馈 "旗舰判断不对, 有的都不是旗舰"
 * v1.1.12: 加 fast/quick/instant (per user 反馈 "claude-opus-4.7-fast 不是旗舰")
 * v1.1.12: 移除 turbo (turbo 在腾讯 hunyuan-turbo 是旗舰, 不是通用非旗舰标识)
 */
const NON_FLAGSHIP_PATTERNS = [
  /\bmini\b/i, /\bflash\b/i, /\blite\b/i, /\bhaiku\b/i, /\bnano\b/i,
  /\bsmall\b/i, /\bair\b/i, /\bswift\b/i, /\blight\b/i,
  /\bedge\b/i, /\bdistill\b/i, /\bbeta\b/i,
  // v1.1.46: 移除 /\bpreview\b/i — qwen3.8-max-preview / glm-5.2-preview 等预览版是官方主推旗舰,
  //   被当非旗舰砍掉导致 "qwen3.8-max 不出现" (用户 2026-08-09 反馈); preview 不代表非旗舰
  /\bfast\b/i, /\bquick\b/i, /\binstant\b/i,
  // v1.1.36: 小版本变体/专项模型 (用户反馈 2026-08-01 "hunyuan-a13b-instruct /
  //   ernie-4.5-vl-424b-a47b 非旗舰被误选")
  /\binstruct\b/i, /\bvl\b/i, /\bimage\b/i, /\bvision\b/i, /\bchat\b/i, /\breasoner\b/i,
  // v1.1.37: 用户反馈第三轮 (gpt-5.5 / gemini-2.5-pro / ui-tars-1.5-7b / hy3 非旗舰)
  /\b\d+[bk]\b/i,              // 参数量标识: ui-tars-1.5-7b / 8b / 70b / 405b 等
  /^hy-?\d+$/i                 // tencent hy3 = hunyuan-3 别名 (真旗舰是 hunyuan-turbo)
]

function isNonFlagship(model: string): boolean {
  // v1.1.49: deepseek-v4-flash-0731 是官方旗舰, 不能被 /\bflash\b/i 误判为非旗舰
  //   (否则排名/价格里 DeepSeek 消失或显示 v4-pro, 用户 2026-08-09 反馈 "没有 7.31 flash")
  if (DS_FLASH_FLAGSHIP.test(model)) return false
  return NON_FLAGSHIP_PATTERNS.some((p) => p.test(model))
}

/** 按 outputPrice 降序, 取最贵 (旗舰候选; v1.1.10: filterFlagshipPerVendor 唯一 picker, 砍 value 后不再需要 pickCheapest) */
function pickMostExpensive(records: PricingRecord[]): PricingRecord | undefined {
  if (records.length === 0) return undefined
  return records.slice().sort((a, b) => (b.outputPrice ?? 0) - (a.outputPrice ?? 0))[0]
}

/**
 * v1.1.11: 从 model 名提取版本号 (用于 filterFlagshipPerVendor 的 "最新版本号 fallback")
 * per user 2026-07-22 反馈 "minimax 是 m1, kimi 是 k2" - "最贵 fallback" 选了老版本高价模型
 *
 * 提取规则: 找 model 名里所有数字 (含小数), 取最大的
 * - "deepseek-v4" -> 4, "kimi-k3" -> 3, "glm-5.2" -> 5.2
 * - "minimax-M3" -> 3, "gpt-5.6-pro" -> 5.6, "qwen3-max" -> 3
 * - "command-r-plus" -> 0 (无数字)
 */
function extractVersionNumber(model: string): number {
  const matches = model.match(/\d+(\.\d+)?/g)
  if (!matches || matches.length === 0) return 0
  return Math.max(...matches.map(Number))
}

/**
 * v1.1.11: 按版本号降序, 取最新 (替代 "最贵 fallback")
 * 用于 filterFlagshipPerVendor 无 flagship pattern 时的 fallback
 * - minimax-m1 (1) vs minimax-M3 (3) -> M3 (新旗舰)
 * - kimi-k2 (2) vs kimi-k3 (3) -> k3 (新旗舰)
 * - deepseek-v4 (4) vs deepseek-r1 (1) -> v4 (新旗舰)
 */
function pickLatestVersion(records: PricingRecord[]): PricingRecord | undefined {
  if (records.length === 0) return undefined
  return records.slice().sort((a, b) => extractVersionNumber(b.model) - extractVersionNumber(a.model))[0]
}

/**
 * v1.1.12: 模型名提取 regex (用于 extractLatestModelsFromSearch)
 * 匹配已知 vendor 前缀 + 至少含一个数字的完整模型名
 * e.g. kimi-k3, glm-5.2, deepseek-v4, gpt-5.6-pro, claude-opus-4.8, minimax-M3, qwen3-max
 */
const MODEL_NAME_PATTERN = /\b(kimi|glm|deepseek|qwen|claude|gpt|gemini|llama|mistral|doubao|minimax|ernie|spark|hunyuan|pangu|command-r)[\w.-]*\d[\w.-]*/gi

/**
 * v1.1.12: 从搜索结果提取 "当年新发布" 模型名
 * 用于 ranking prompt 注入 (新模型权重高) + pricing filterFlagshipPerVendor 优先选
 * per user 2026-07-22 "结合搜索判断最新模型打分, 新的模型权重要高一点"
 *
 * 提取规则:
 * - snippet 含当年年份 (e.g. "2026") 或 "最新" "新发布" "new release" 等
 * - 从这些 snippet 里 regex 提取模型名 (vendor 前缀 + 版本号)
 * - 返回 Set<string>, 元素为 model 名 (小写)
 */
function extractLatestModelsFromSearch(results: SearchResult[], year: string): Set<string> {
  const latest = new Set<string>()
  for (const r of results) {
    const text = `${r.title} ${r.snippet}`.toLowerCase()
    if (text.includes(year) || text.includes('最新') || text.includes('新发布') || text.includes('new release')) {
      const matches = text.match(MODEL_NAME_PATTERN)
      if (matches) {
        for (const m of matches) {
          latest.add(m)
        }
      }
    }
  }
  return latest
}

/**
 * v1.1.10: 每厂商只 1 旗舰模型 (推翻 v1.1.9 "旗舰+性价比 2 个" 决策, per user 2026-07-21 第三轮反馈)
 * - vendor 模型 ≤ 1: 全保留 (Q3 工程决策, 保证 vendor 不消失)
 * - vendor 模型 > 1:
 *   - v1.1.31: 选型优先级 source 可信度: official > openrouter > llm-fetched
 *     (修复: 旧版 latestModels 优先可能选中 LLM 编造模型 deepseek-v4/qwen3.7-max, 把官方真实价挤掉)
 *   - 同源内: 优先搜索证实最新 (latestModels), 否则旗舰 pattern 最新版本
 *   - 砍掉所有性价比/小版本变体 (不再保留 mini/flash/lite/fast 等)
 */
/** v1.1.31: source 可信度优先级 (数字小 = 优先)
 *  v1.1.32: OpenRouter 网站真实数据 (1) > 内置人工估值 official-ref (2) — 用户拍板"借鉴网站数据优先"
 *  官方实测 (official-deepseek/official-embedded, deepseek 官方页直连) 仍最高 (0)
 *  v1.1.38: ds-search (DeepSeek 联网搜索实测价) 高于 OpenRouter — 用户拍板 "先 DS 搜索旗舰和价格, OR 补充"
 */
const SOURCE_PRIORITY: Record<string, number> = {
  'official-deepseek': 0,
  'official-embedded': 0,
  'official': 0,
  'ds-search': 1,
  'openrouter': 2,
  'official-ref': 3,
  'llm-fetched-v1.1.8': 4,
  'llm-fetched-v1.1.5': 4,
  'llm-fetched-v1.1.3': 4,
  'llm-fetched-v1.1.2': 4,
  'llm-fetched': 4,
  'fallback': 5
}

function sourcePriorityOf(r: PricingRecord): number {
  const src = String((r.meta as { source?: unknown } | undefined)?.source ?? '')
  return SOURCE_PRIORITY[src] ?? 2
}

function filterFlagshipPerVendor(records: PricingRecord[], latestModels?: Set<string>): PricingRecord[] {
  const byVendor = new Map<string, PricingRecord[]>()
  for (const r of records) {
    const v = r.vendor.toLowerCase().trim()
    if (!v) continue
    if (!byVendor.has(v)) byVendor.set(v, [])
    byVendor.get(v)!.push(r)
  }

  const out: PricingRecord[] = []
  for (const [, group] of byVendor) {
    // v1.1.36: official-ref (人工核对参考价) 不受非旗舰过滤 — 名字含 preview 等但就是主推旗舰
    //   (qwen3.8-max-preview); 过滤只针对 OpenRouter/LLM 抓取的变体
    const isOfficialRef = (r: PricingRecord): boolean =>
      String((r.meta as { source?: unknown } | undefined)?.source ?? '') === 'official-ref'

    if (group.length <= 1) {
      // v1.1.10: vendor 只有 1 模型全保留 (Q3 决策, 保证 vendor 不消失)
      // v1.1.36: 但单条也要过非旗舰过滤 — OR 常只有非旗舰变体 (hunyuan-a13b-instruct /
      //   ernie-4.5-vl-424b-a47b / gemini-3-pro-image), 旧逻辑直接保留 → 非旗舰误选
      const only = group[0]!
      if (!isOfficialRef(only) && isNonFlagship(only.model)) {
        log.warn('pricing: single model is non-flagship, dropped', {
          fn: 'filterFlagshipPerVendor',
          meta: { vendor: only.vendor, model: only.model }
        })
        continue
      }
      out.push(only)
      continue
    }
    // v1.1.11: 先过滤掉非旗舰 (mini/flash/lite/haiku/nano/air/fast 等), 避免性价比模型被误选为旗舰
    const candidates = group.filter((r) => isOfficialRef(r) || !isNonFlagship(r.model))
    // v1.1.36: 全非旗舰 → 丢弃该 vendor (用户反馈 2026-08-01: hunyuan-a13b-instruct /
    //   ernie-4.5-vl-424b-a47b 等非旗舰被误选; 旧 fallback "保留原组" 会让非旗舰继续显示)
    if (candidates.length === 0) {
      log.warn('pricing: vendor only has non-flagship models, dropped', {
        fn: 'filterFlagshipPerVendor',
        meta: { vendor: group[0]?.vendor, models: group.map((r) => r.model) }
      })
      continue
    }
    const pool = candidates

    // v1.1.31: 按 source 可信度分层 (官方 → OpenRouter → LLM), 高可信层的候选优先
    const bySource = new Map<number, PricingRecord[]>()
    for (const r of pool) {
      const p = sourcePriorityOf(r)
      if (!bySource.has(p)) bySource.set(p, [])
      bySource.get(p)!.push(r)
    }
    const priorityLevels = [...bySource.keys()].sort((a, b) => a - b)
    let picked: PricingRecord | undefined
    for (const level of priorityLevels) {
      const levelPool = bySource.get(level)!
      // 同层内: 优先搜索证实最新的模型, 否则旗舰 pattern 最新版本
      if (latestModels && latestModels.size > 0) {
        const latestInLevel = levelPool.filter((r) => latestModels.has(r.model.toLowerCase()))
        if (latestInLevel.length > 0) {
          picked = pickLatestVersion(latestInLevel)
          if (picked) break
        }
      }
      const flagshipMatches = levelPool.filter((r) => isFlagship(r.model))
      picked = flagshipMatches.length > 0
        ? pickLatestVersion(flagshipMatches)
        : pickLatestVersion(levelPool)
      if (picked) break
    }
    if (picked) out.push(picked)
  }
  return out
}

/**
 * v1.1.11: 8 维度加权权重 (per RANKING_SYSTEM "优先考虑: 1. Coding 2. Agent 3. 推理" 顺序)
 * coding/agent/reasoning 占 70% (0.25+0.25+0.20), 避免简单平均让 speed/tool 稀释核心能力分
 * per user 2026-07-22 反馈 "kimi-3 排名靠后" - 简单平均让 coding/agent 强但 speed 一般的模型被拉低
 */
const RANKING_WEIGHTS: Record<string, number> = {
  coding: 0.25,
  agent: 0.25,
  reasoning: 0.20,
  math: 0.10,
  multimodal: 0.10,
  general: 0.05,
  speed: 0.025,
  tool: 0.025
}

/**
 * v1.1.11: 计算加权分 (coding/agent/reasoning 占 70%)
 * 共享给 lib enforceDomesticOverseasRatio + UI RankingList.vue, 保证选模型和展示排序一致
 * per user 2026-07-22 反馈 "deepseek-v4 比 kimi/glm 高" - lib 加权选模型但 UI 简单平均排展示, 不一致
 */
export function computeWeightedScore(scores: Record<string, number>): number {
  let sum = 0
  for (const [dim, w] of Object.entries(RANKING_WEIGHTS)) {
    const v = scores[dim]
    if (typeof v === 'number' && !Number.isNaN(v)) sum += v * w
  }
  return sum
}

/**
 * v1.1.11: 简单平均 -> 加权平均 (coding/agent/reasoning 占 70%, per RANKING_SYSTEM 优先级)
 * - 按加权分降序排国内组 -> 取前 7
 * - 按加权分降序排海外组 -> 取前 3
 * - 拼接返回 (国内优先, 8 dim × 7 + 8 dim × 3 = 80 entries, 符合 EXPECTED_RANKING_COUNT)
 * - 不足时保留全部 (不补 NULL, e.g. 国内只有 5 个就 5 个)
 */
function enforceDomesticOverseasRatio(results: LlmRankingResult[]): LlmRankingResult[] {
  const withAvg = results.map((r) => {
    const s: Record<string, number> = r.scores ?? {}
    // v1.1.11: 加权平均 (替代简单平均), coding/agent/reasoning 占 70%
    let avg = 0
    for (const [dim, w] of Object.entries(RANKING_WEIGHTS)) {
      const v = s[dim]
      if (typeof v === 'number' && !Number.isNaN(v)) avg += v * w
    }
    return { r, avg }
  })
  const domestic = withAvg.filter((x) => isDomestic(x.r.vendor)).sort((a, b) => b.avg - a.avg)
  const overseas = withAvg.filter((x) => !isDomestic(x.r.vendor)).sort((a, b) => b.avg - a.avg)
  const picked = [
    ...domestic.slice(0, DOMESTIC_RATIO),
    ...overseas.slice(0, OVERSEAS_RATIO)
  ]
  log.info('ranking: enforce 7:3 ratio (weighted)', {
    fn: 'enforceDomesticOverseasRatio',
    meta: { totalInput: results.length, domesticCount: domestic.length, overseasCount: overseas.length, pickedCount: picked.length }
  })
  return picked.map((x) => x.r)
}

/**
 * v1.1.10: 强制 pricing 国内 top 10 + 海外 top 3 (per user 2026-07-21 第三轮反馈)
 * v1.1.11: 海外不按价格排, 改用 OVERSEAS_PRIORITY 厂商优先级选 top 3
 *   per user 2026-07-22 反馈 "没有 gpt 和 claude" - 旧版按价格排序, OpenAI/Google 因价格低被挤出
 * - 国内: 按 (inputPrice + outputPrice) 降序排 -> 取前 10
 * - 海外: 按 OVERSEAS_PRIORITY 顺序 (openai > anthropic > google > meta > mistral > cohere), 每厂商取最高分那条
 * - 不足时保留全部 (不补 NULL, e.g. 国内只 6 个就 6 个)
 */
function enforcePricingRatio(records: PricingRecord[]): PricingRecord[] {
  const withScore = records.map((r) => ({
    r,
    score: (r.inputPrice ?? 0) + (r.outputPrice ?? 0)
  }))
  // 国内: 按价格降序 top 10 (国内厂商多, 按价格排合理)
  const domestic = withScore
    .filter((x) => isDomestic(x.r.vendor))
    .sort((a, b) => b.score - a.score)
    .slice(0, PRICING_DOMESTIC_TOP)

  // v1.1.11: 海外按厂商优先级选 top 3 (不按价格排, 三大厂优先)
  // 每厂商取最高分那条 (filterFlagshipPerVendor 之后通常每厂商只 1 条, 这里兼容多条)
  const overseasByVendor = new Map<string, { r: PricingRecord; score: number }>()
  for (const x of withScore) {
    if (isDomestic(x.r.vendor)) continue
    const v = x.r.vendor
    const prev = overseasByVendor.get(v)
    if (!prev || x.score > prev.score) overseasByVendor.set(v, x)
  }
  const overseasPicked: { r: PricingRecord; score: number }[] = []
  // 优先按 OVERSEAS_PRIORITY 顺序选
  for (const v of OVERSEAS_PRIORITY) {
    const found = overseasByVendor.get(v)
    if (found) {
      overseasPicked.push(found)
      if (overseasPicked.length >= PRICING_OVERSEAS_TOP) break
    }
  }
  // 补充: OVERSEAS_PRIORITY 不够 top 3, 补其他海外 vendor (按价格降序)
  if (overseasPicked.length < PRICING_OVERSEAS_TOP) {
    const remaining = [...overseasByVendor.entries()]
      .filter(([v]) => !OVERSEAS_PRIORITY.includes(v))
      .sort(([, a], [, b]) => b.score - a.score)
    for (const [, x] of remaining) {
      if (overseasPicked.length >= PRICING_OVERSEAS_TOP) break
      overseasPicked.push(x)
    }
  }

  const picked = [...domestic, ...overseasPicked]
  log.info('pricing: enforce 10:3 ratio (overseas by priority)', {
    fn: 'enforcePricingRatio',
    meta: {
      totalInput: records.length,
      domesticCount: domestic.length,
      overseasCount: overseasPicked.length,
      pickedCount: picked.length
    }
  })
  return picked.map((x) => x.r)
}

// === 配额守门 ===

/** 检查每日 LLM call 配额 (提案 §2.6: 30 calls/天)
 *  - 委托给 canCallLLMDaily (内部函数), 此 export 保留向后兼容
 */
export async function canCallLLM(): Promise<boolean> {
  return canCallLLMDaily()
}

// === Cache helper (last-known-good fallback) ===

interface CachedPayload<T> { value: T; updatedAt: string }

async function readCache<T>(key: string): Promise<T | null> {
  const cached = await getMeta(key)
  if (!cached || typeof cached !== 'object' || !('value' in cached)) return null
  const payload = cached as CachedPayload<T>
  // 24h 内有效
  if (Date.now() - new Date(payload.updatedAt).getTime() > CACHE_TTL_MS) return null
  return payload.value
}

async function writeCache<T>(key: string, value: T): Promise<void> {
  await setMeta(key, { value, updatedAt: new Date().toISOString() } satisfies CachedPayload<T>)
}

export async function readCacheStale<T>(key: string): Promise<T | null> {
  const cached = await getMeta(key)
  if (!cached || typeof cached !== 'object' || !('value' in cached)) return null
  return (cached as CachedPayload<T>).value
}

/**
 * v1.1.39: 读缓存写入时间 (定时调度 "当天已刷则跳过" 判断用)
 * - 缓存不存在 / 无 updatedAt 字段 → null (视为未刷, 应执行刷新)
 * - 不校验 TTL: 只关心写入日, 过期与否由 IfDue 调用方语义决定
 *
 * @param key meta key (e.g. 'last-known-ranking-v3')
 * @returns 写入时间的 full ISO, miss → null
 */
export async function readCacheUpdatedAt(key: string): Promise<string | null> {
  const cached = await getMeta(key)
  if (!cached || typeof cached !== 'object' || !('updatedAt' in cached)) return null
  return (cached as CachedPayload<unknown>).updatedAt
}
/**
 * v1.1.24: LLM JSON 输出带"宽松重试" — 根因: 搜索上下文不足时 LLM 严守 "真实性>数量" 返空数组,
 * 直接落入硬编码兜底 (用户反馈 "厂商活动/价格全是兜底数据")。第一次空输出时追加宽松指令重试一次:
 * 允许基于确定已知的公开事实输出 (数量少但真实, UI 低置信徽章展示), 避免硬编码兜底。
 * 二次仍空 → 返 [] (调用方走 FALLBACK)。
 * 诊断: 空输出时 dump raw (前 300 字) — 生产 ?debug=* 可定位截断/格式问题。
 */
async function chatJSONWithLenientRetry<T>(
  task: LLMTask,
  system: string,
  userContent: string,
  lenientSuffix: string,
  traceId: string,
  opts: { maxTokens: number; temperature: number }
): Promise<T[]> {
  const baseReq = { system, jsonMode: true, maxTokens: opts.maxTokens, temperature: opts.temperature, reasoning: { effort: 'none' } as const }  // v1.1.30: JSON 任务关 thinking
  const res = await chatWithRetry(task, { ...baseReq, messages: [{ role: 'user', content: userContent }] }, traceId, { timeoutMs: 90000 })
  const parsed = parseJSON<T[]>(res.content, [], task)
  if (parsed.length > 0) return parsed

  log.warn(`${task}: 0 rows, retry with lenient prompt`, {
    fn: 'chatJSONWithLenientRetry',
    meta: { raw: res.content.slice(0, 300), rawLength: res.content.length }
  })
  const retry = await chatWithRetry(task, { ...baseReq, messages: [{ role: 'user', content: userContent + lenientSuffix }] }, traceId, { timeoutMs: 90000 })
  const retried = parseJSON<T[]>(retry.content, [], task)
  log.info(`${task}: lenient retry done`, { fn: 'chatJSONWithLenientRetry', meta: { rowCount: retried.length, rawLength: retry.content.length } })
  return retried
}


// === 内部符号导出 (供 sources-ranking-llm.ts 组装 __test + 兄弟模块复用) ===
export {
  searchAll, currentMonthLabels, EN_MONTHS, log, LLM_VENDOR_NORMALIZE,
  isDomestic, DOMESTIC_VENDORS, OVERSEAS_WHITELIST, OVERSEAS_PRIORITY,
  isOldModel, OLD_MODEL_PATTERNS, isFlagship, FLAGSHIP_PATTERNS,
  isNonFlagship, NON_FLAGSHIP_PATTERNS, pickMostExpensive,
  extractVersionNumber, pickLatestVersion, MODEL_NAME_PATTERN,
  extractLatestModelsFromSearch, filterFlagshipPerVendor,
  enforceDomesticOverseasRatio, enforcePricingRatio, RANKING_WEIGHTS,
  readCache, writeCache, CACHE_TTL_MS, chatJSONWithLenientRetry
}
export type { LlmRankingResult, LlmPricingResult, LlmCampaignsResult }
