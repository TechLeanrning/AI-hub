// src/lib/sources-ranking-llm.ts
// v1.1.3 (proposal 2026-07-14-infra-ranking-v3 §2.4): 3 个 LLM-driven 数据源
//   - llmRankingSource: LLM 实时搜 Top 10 模型 × 8 维度排名 (动态 vendor, 7 国内 3 海外)
//   - llmCampaignsSource: LLM 联网抓活动 (type 自由 + group 分桶)
//   - llmPricingSource: LLM 联网抓价格 (vendor 动态)
//
// 设计要点 (per user 2026-07-14 决策):
//   - 联网搜索 = arkProvider.search() ONLY (豆包 web_search 真实联网, 2026-07-14 修 Result.WebResults 路径)
//   - minimax 无联网搜索能力 -> chat 走 minimax, search 走 ark
//   - 排名数据实时: 每次 refresh LLM 现场搜, 不缓存 vendor 列表 (10 model 不固定)
//   - 比例约束 7:3 国内:海外, prompt 强约束 + 解析后 enforce (v1.1.9 加 strict enforce)
//   - 活动 type 自由 (LLM 决定), group 是 UI 分桶主键 (6 固定 + other)
//   - 配额守门: 自管 dailyLlmCallCount + lastDailyReset (独立于 weekly)
//   - LLM cache: setMeta('last-known-ranking-v3' / 'last-known-campaigns-v3' / 'last-known-pricing-v3')
//   - 每日凌晨 3 点定时 refresh (scheduler.ts 装配, main.ts 启动, 刷新频率不变)
//
// v1.1.8 (2026-07-21, proposal 2026-07-21-infra-ranking-v4): JSON 改造 + 扩 vendor + 直连 OpenRouter
//   - 3 个 prompt 从 markdown 表格 schema 改 JSON schema, chatWithRetry 加 jsonMode: true
//   - parseMarkdownTable 改 parseJSON<T> (glm-5.2 jsonMode 已稳定, 不再需要 markdown 兜底)
//   - PRICING 加 currency 字段 ('CNY' | 'USD'), 支持双货币 (国产 CNY, 海外 USD)
//   - 扩 vendor 覆盖: 3 组 search query 加 Llama/Mistral/Cohere/百川/零一万物/Meituan
//   - RANKING_SYSTEM prompt 月份动态化 (旧版 "2026 年 7 月最新" 下月过期)
//   - getLlmPricing 合并 OpenRouter 直连 (免费 + 100+ 模型, 补 LLM 搜不全的海外厂商)
//
// v1.1.9 (2026-07-21, 用户反馈 "7 国内 3 国外 / 每厂商最多 2 模型"):
//   - ranking: 加 enforceDomesticOverseasRatio (按平均分取国内 top 7 + 海外 top 3, 不再靠 LLM 自觉)
//   - pricing: 加 filterFlagshipAndValuePerVendor (每 vendor 最多 2 模型: 旗舰 + 性价比)
//   - OLD_MODEL_PATTERNS 提到 module scope, OpenRouter 数据也走过滤
//   - PRICING_USER_TEMPLATE 加 "每 vendor 最多 2 模型" 约束
//   - RANKING_SYSTEM 改回严格 7:3 强约束 (v1.1.5 "不强制比例" 实测 LLM 经常返 5:5)
//
// v1.1.10 (2026-07-22, 用户反馈 "ranking 漏 glm-5.2 / pricing 国内 10+海外 3 / 只抓旗舰"):
//   - ranking: 3 个 search query 加 GLM/智谱; 加 OpenRouter 真实模型候选池注入 prompt (A+B 双路合并)
//   - ranking 比例保持 7:3 不变 (用户只说 pricing 改 10:3)
//   - pricing: 新增 PRICING_DOMESTIC_TOP=10 / PRICING_OVERSEAS_TOP=3 常量 + enforcePricingRatio
//   - pricing: filterFlagshipAndValuePerVendor -> filterFlagshipPerVendor (砍 value 分支, 只留旗舰)
//   - 删 VALUE_PATTERNS / isValueModel / pickCheapest (死代码)
//   - PRICING prompt 改 "每 vendor 只 1 旗舰" (推翻 v1.1.9 "旗舰+性价比 2 个" 决策)
//
// v1.1.3 关键修复 (2026-07-14): MiniMax-M3 不返 JSON, 改用 markdown 表格输出
//   - 角色/约束放 system 消息, schema/格式要求放 user 消息 (实测 M3 只遵循 user 指令)
//   - parseJSON 改 parseMarkdownTable (utils/markdown.ts) -- v1.1.8 又改回 parseJSON

import type { Source, SourceConfig } from '@/types/source'
import type { PricingRecord, ModelRanking, VendorCampaign, RankingDimension, CampaignGroup } from '@/types/source'
import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'
// v1.1.3: VALID_DIMENSIONS / VALID_GROUPS 已迁到 types/source.ts (UI + lib 共用, 避免重复定义)
// 这里 re-export 是为了向后兼容旧 import (tests/__test exports)
import { VALID_DIMENSIONS, VALID_GROUPS } from '@/types/source'
// v1.1.25: 豆包搜索腿 → DeepSeek Responses API web_search (llm.search 走路由单一真相源)
// v1.1.29: DeepSeek web_search 弃用 (生产挂起, 用户拍板) → 独立 searchWeb (博查+Tavily)
import { searchWeb } from './web-search'
import { chatWithRetry, parseJSON } from './llm-client'
import type { LLMTask } from './llm-client'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { newTraceId, withTrace } from './debug-trace'
import { getMeta, setMeta } from './storage-queue'
// v1.1.8: OpenRouter 直连 (免费, 100+ 模型, 补 LLM 搜不全的海外厂商)
import { fetchOpenRouterPricing } from './sources-pricing-openrouter'
// v1.1.29: 搜索统一走 searchWeb (博查+Tavily), 不再直接调 searchBocha/fetchTavily
// v1.1.20: 官方定价页直连 (L1 可信: 真实旗舰 + 真实价格 + 元/百万)
import { fetchOfficialPricingDeepseek, EMBEDDED_DEEPSEEK_PRICING, EMBEDDED_DOMESTIC_PRICING } from './sources-pricing-official'
// v1.1.38: DeepSeek flash 联网搜索 (tools web_search, 非 thinking + json_object)
import { deepseekWebSearch } from './llm-deepseek'

// === v1.1.19: 三源搜索融合 (豆包 + 博查 + Tavily) ===
// 背景 (用户 2026-08-01 反馈 Infra 准确度): 原只走豆包单一搜索源, 证据不足
// - 博查: 国内直连 + 真实 URL + summary 长文 (信息量最大)
// - Tavily: 结构化 + score (AI 搜索质量高, 事件层已验证)
// - v1.1.25: 豆包腿 → DeepSeek Responses API web_search (火山全量迁移, llm.search 走路由)
// - 合并: URL 去重, 顺序 = 博查 → Tavily → DeepSeek (信息量降序, LLM 优先看到高质量摘要)
// - 失败隔离: 任一路失败不影响其他路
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
const OVERSEAS_WHITELIST = new Set(['openai', 'anthropic', 'google'])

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
  /\blarge\b/i, /\bbig\b/i, /\bflagship\b/i, /\btop\b/i, /\bseed\b/i, /\bpangu\b/i
]

function isFlagship(model: string): boolean {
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
  /\bedge\b/i, /\bdistill\b/i, /\bpreview\b/i, /\bbeta\b/i,
  /\bfast\b/i, /\bquick\b/i, /\binstant\b/i,
  // v1.1.36: 小版本变体/专项模型 (用户反馈 2026-08-01 "hunyuan-a13b-instruct /
  //   ernie-4.5-vl-424b-a47b 非旗舰被误选")
  /\binstruct\b/i, /\bvl\b/i, /\bimage\b/i, /\bvision\b/i, /\bchat\b/i, /\breasoner\b/i,
  // v1.1.37: 用户反馈第三轮 (gpt-5.5 / gemini-2.5-pro / ui-tars-1.5-7b / hy3 非旗舰)
  /\b\d+[bk]\b/i,              // 参数量标识: ui-tars-1.5-7b / 8b / 70b / 405b 等
  /^hy-?\d+$/i                 // tencent hy3 = hunyuan-3 别名 (真旗舰是 hunyuan-turbo)
]

function isNonFlagship(model: string): boolean {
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

// === 1. Ranking Source (LLM 实时搜 Top 10 × 8 维) ===

// v1.1.9 (per user 2026-07-21 反馈 "7 国内 3 国外"): prompt 严格 7:3 强约束
// v1.1.5 旧版 "不强制比例, 按真实竞争力分布" -> LLM 经常返 5:5 / 4:6, 不符合用户预期
// 改回严格 7:3 + v1.1.9 加 enforceDomesticOverseasRatio 解析后兜底
// v1.1.8: 月份动态化 (旧版 "2026 年 7 月最新" 下月过期), 改函数注入 ${m.zh}
const RANKING_SYSTEM = (m: { zh: string; year: string }) => `你是一名 AI 行业研究分析师，负责生成 ${m.zh} 最新的大语言模型能力榜单。

你的任务：
根据联网搜索结果、公开 benchmark、开发者反馈和市场信息，
分析当前最具代表性的 10 个 LLM 模型，并进行能力评分。

====================
模型选择原则
====================

必须选择：
- 当前仍在官方提供服务的模型
- 最新旗舰模型或当前主力模型
- 在开发者社区具有影响力的模型

优先考虑：
1. Coding 能力
2. Agent 能力
3. 推理能力
4. 多模态能力
5. API 生态

不要选择：
- 已淘汰旧模型
- 只存在传闻中的模型
- 没有官方来源的版本
- 2024 年以前明显过时模型

====================
市场覆盖要求 (严格 7:3 比例)
====================

榜单必须严格遵循 7:3 国内:海外比例:
- 中国模型 7 个 (DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度文心/讯飞星火/腾讯混元/华为盘古/百川/零一万物/美团 LongCat 中选 7 个)
- 海外模型 3 个 (OpenAI/Anthropic/Google/Meta Llama/Mistral/Cohere 中选 3 个)

不要为了其他比例放弃这个 7:3 约束.
如果国产模型当前竞争力不强, 也要选 7 个 (取国内 top 7).
如果海外模型数量多, 也只选 3 个 (取海外 top 3).

====================
评分规则
====================

所有评分：
- 范围：1 - 10
- 含义：
  - 10: 当前世界领先水平
  - 9: 全球第一梯队
  - 8: 强竞争力
  - 7: 优秀但存在明显差距
  - 5-6: 普通商业水平
  - 1-4: 明显落后

评分依据：
- benchmark 表现       40%
- 真实开发者反馈       30%
- 产品生态             20%
- 市场影响力           10%

====================
评分维度
====================

coding: 代码生成、代码理解、debug、工程能力
agent: 工具调用、多步骤任务、自主执行能力
reasoning: 复杂问题分析、规划、推理能力
math: 数学、逻辑推理能力
multimodal: 图片、视频、音频理解能力
general: 通用知识和聊天能力
speed: 响应速度、吞吐性能
tool: API、MCP、函数调用生态

====================
重要约束
====================

- 不要因为厂商来自某个国家提高或降低分数
- 不要机械按照训练数据印象评分
- 必须结合 ${m.zh} 最新搜索结果
- 如果搜索信息不足：选择确定存在的模型，不要编造
- **优先从 OpenRouter 候选池选模型 (候选池是真实存在模型, 必含 glm-5.2/deepseek-v4/kimi-k2 等); 候选池外模型需搜索结果明确证实 2026 年新发布**
- **搜索证实的 ${m.year} 年最新发布模型, 核心维度 (coding/agent/reasoning) 评估时权重更高, 建议不低于 8 分, 但仍需基于真实能力评估, 不要机械加分**
- 数字越大越强（10=最强, 1=最弱）
- 严格 7:3 比例: 7 个中国模型 + 3 个海外模型

输出目标：生成一个接近真实 AI 市场竞争格局的榜单。`

// v1.1.9: user 模板 - 严格 7:3 比例 (替代 v1.1.8 "不强制比例")
// v1.1.10: 加 candidates 参数, 注入 OpenRouter 真实模型候选池 (解决 LLM 凭印象漏 glm-5.2 等真实存在模型)
const RANKING_USER_TEMPLATE = (context: string, candidates: string[], latestModels: string[]) => `联网搜索结果:
${context}

OpenRouter 真实模型候选池 (必选优先, ${candidates.length} 个, 来自 OpenRouter API 真实存在模型):
${candidates.length > 0 ? candidates.map((c) => `- ${c}`).join('\n') : '- (候选池为空, 凭搜索结果生成)'}

搜索证实的 ${new Date().getFullYear()} 年最新发布模型 (核心维度 coding/agent/reasoning 权重更高, 建议不低于 8 分, 但需基于真实能力):
${latestModels.length > 0 ? latestModels.map((m) => `- ${m}`).join('\n') : '- (搜索未提取到明确最新模型, 凭搜索结果判断)'}

请只输出 1 个 JSON 数组, 不要任何其他文字/标题/分析/总结/markdown 包裹. 严格按以下 schema, 共 10 个对象:

[
  {
    "vendor": "deepseek",
    "model": "deepseek-v4",
    "scores": {
      "coding": 9,
      "agent": 8,
      "reasoning": 9,
      "math": 10,
      "multimodal": 7,
      "general": 9,
      "speed": 9,
      "tool": 8
    },
    "reason": "开源旗舰, 编程/数学/Agent 强"
  }
  // ... 共 10 个对象
]

约束:
- **严格 10 个对象: 7 个中国模型 + 3 个海外模型** (中国: DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度/讯飞/腾讯/华为/百川/零一/美团; 海外: OpenAI/Anthropic/Google/Meta/Mistral/Cohere)
- **优先从 OpenRouter 候选池选模型 (候选池是真实存在模型, 必含 glm-5.2/deepseek-v4/kimi-k2 等); 候选池外模型需搜索结果明确证实 2026 年新发布**
- vendor 用英文小写
- model 用最新版本号 (V4/V3.1/4.5/4.8/5/5.6/5.2 等), 严禁 V2/V3 等老版本
- 每一个对象必须包含明确完整模型版本号, model 必须包含：主版本号和产品等级后缀（如果官方存在）
- scores 内 8 维度数字是 1-10 整数 (**10=最强, 1=最弱**)
- reason ≤40 字中文
- 数组前不要加 # 标题 / 列表 / 分析
- 数组后不要加 ## 总结 / 推荐建议
- 严禁输出 markdown 代码块包裹 (\`\`\`json), 直接输出 JSON 数组本身`

// v1.1.8: user 模板 - JSON schema (替代 markdown 表格), 加 currency 字段支持双货币
// v1.1.9: 加 "每 vendor 最多 2 模型 (旗舰+性价比)" 约束
const PRICING_USER_TEMPLATE = (context: string, latestModels: string[]) => `联网搜索结果:
${context}

搜索证实的 ${new Date().getFullYear()} 年最新发布模型 (优先列为该厂商旗舰):
${latestModels.length > 0 ? latestModels.map((m) => `- ${m}`).join('\n') : '- (搜索未提取到明确最新模型, 凭搜索结果判断)'}

请只输出 1 个 JSON 数组, 不要任何其他文字/解释/markdown 包裹:

[
  {
    "vendor": "qwen",
    "model": "qwen3-max",
    "inputPrice": 0.4,
    "outputPrice": 1.2,
    "currency": "CNY",
    "contextWindow": 128000,
    "reason": "阿里云官方 2026-07"
  },
  {
    "vendor": "openai",
    "model": "gpt-5.6",
    "inputPrice": 1.11,
    "outputPrice": 3.33,
    "currency": "USD",
    "contextWindow": 256000,
    "reason": "OpenAI 官网 2026-07 (USD/千tokens)"
  }
]

约束:
- vendor 用英文小写
- **每 vendor 只 1 个旗舰模型 (max/pro/opus/large/ultra/plus 等 OR 最新版本号如 glm-5.2/deepseek-v4/kimi-k2), 不要列性价比 (mini/flash/lite/haiku) 或小版本变体**
- inputPrice / outputPrice: 数字
- currency: "CNY" (人民币 元/千tokens) 或 "USD" (美元/千tokens), 必填
  - 国产模型 (DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度/讯飞/腾讯/华为/百川/零一/美团) 用 CNY
  - 海外模型 (OpenAI/Anthropic/Google/Meta/Mistral/Cohere) 用 USD
- contextWindow: 数字 (tokens) 或省略
- reason: 1 句中文, 价格来源 (e.g. "官方公开 API 价")

**真实性 > 数量**: 找不到的价格就少输出, 严禁编造. 搜索不到的模型不要列.`

// v1.1.39: RANKING DS 联网搜索指令 (搜索+8维评分一步出 JSON, 非 thinking + json_object)
const RANKING_DS_PROMPT = `你是 AI 模型排名分析师。使用联网搜索查找当前最新主流大模型, 输出 10 条排名 (7 个中国模型 + 3 个海外模型)。
要求:
1. 模型必须来自搜索结果且真实存在, 每个厂商只 1 个最新旗舰 (不要旧版本/mini/flash/lite/instruct/7b 等变体)
2. 输出 JSON 数组, 每条: {"vendor": "英文小写厂商名", "model": "模型名", "scores": {"coding": 1-10, "agent": 1-10, "reasoning": 1-10, "math": 1-10, "multimodal": 1-10, "general": 1-10, "speed": 1-10, "tool": 1-10}, "reason": "≤40字中文"}
3. 10=最强 1=最弱, 基于搜索到的真实能力评测/文档
只输出 JSON, 不要任何其他文字。`

// v1.1.39: CAMPAIGNS DS 联网搜索指令 (搜索+活动抽取一步出 JSON)
const CAMPAIGNS_DS_PROMPT = `你是 AI 行业活动情报分析师。使用联网搜索查找当前真实有效的 AI 厂商活动。
要求:
1. 真实性优先: 活动必须来自搜索结果且真实存在, 搜索不到就不输出; 已结束活动不要输出
2. 优先: API 免费额度 / 开发者计划 / Coding Plan / Token Plan / Hackathon / 技术活动 / 社区活动 / 教育资源
3. 输出 JSON 数组, 每条: {"vendor": "英文小写厂商名", "title": "活动名", "summary": "≤80字中文", "audience": "developer"或"user", "type": "credits/discount/coding_plan/token_plan/free_tier/hackathon/tutorial 等", "group": "plan/pricing/event/education/community/other", "deadline": "YYYY-MM-DD (长期有效省略)", "link": "真实 https URL (来自搜索结果)", "reason": "1句中文为什么真实"}
只输出 JSON, 不要任何其他文字。`

// === 1. Ranking Source (LLM 实时搜 Top 10 × 8 维) ===
// VALID_DIMENSIONS 已 import 自 types/source (v1.1.3, UI 共享)

function isValidDimension(s: string): s is RankingDimension {
  return (VALID_DIMENSIONS as readonly string[]).includes(s)
}

/** 内部: 真实 fetch (chat + ark search)
 *  v1.1.4: 多角度 3 个 search query (国内最新 / 海外最新 / 综合 ranking),
 *         aggregate + dedupe (按 URL) 后喂给 LLM, 提升覆盖率
 *         quota cost: 3 search + 1 chat = 4 quota
 *  v1.1.8: 扩 vendor (加 Llama/Mistral/Cohere/百川/零一万物), JSON 模式
 *  v1.1.9: 解析后 enforceDomesticOverseasRatio (强制 7:3, 不靠 LLM 自觉)
 */
async function fetchRankingInternal(traceId: string): Promise<ModelRanking[]> {
  const m = currentMonthLabels()
  // v1.1.10: 3 个 search query 加 GLM/智谱 (原 query 漏 GLM 导致 LLM 凭印象漏 glm-5.2)
  const queries = [
    `${m.zh} AI 旗舰模型 最新发布 DeepSeek Qwen GLM 智谱 Claude GPT Gemini Llama Mistral`,
    `AI LLM leaderboard ranking ${m.en} flagship comparison coding agent GLM Zhipu`,
    `最新大模型对比 ${m.year} 国产 海外 旗舰模型 综合 智谱 GLM 百川 零一万物 Cohere`
  ]

  // v1.1.10: 并行拉 OpenRouter 真实模型候选池 (复用 fetchOpenRouterPricing, 不消耗 LLM 配额)
  // 解决 LLM 凭印象漏 glm-5.2 等真实存在模型的问题 (Q4 决策: A+B 双路合并)
  // v1.1.19: 搜索改三源 (豆包 + 博查 + Tavily) — searchAll 内部处理失败隔离 + URL 去重
  const searchResultsPromise = Promise.all(
    queries.map((q) => searchAll(q, 10, traceId))
  )
  const openRouterCandidatesPromise = (async (): Promise<string[]> => {
    try {
      const orRecords = await fetchOpenRouterPricing(traceId)
      const filtered = orRecords
        .filter((r) => !isOldModel(r.model)) // 复用 v1.1.9 OLD_MODEL_PATTERNS
        .filter((r) => {
          const v = r.vendor.toLowerCase()
          return isDomestic(v) || OVERSEAS_WHITELIST.has(v)
        })
      // 按 vendor 取最贵那条 (旗舰候选), 收集 "vendor/model" 字符串
      const byVendor = new Map<string, PricingRecord>()
      for (const r of filtered) {
        const v = r.vendor.toLowerCase()
        const prev = byVendor.get(v)
        if (!prev || (r.outputPrice ?? 0) > (prev.outputPrice ?? 0)) byVendor.set(v, r)
      }
      const candidates = [...byVendor.values()].map((r) => `${r.vendor}/${r.model}`)
      log.info('ranking: OpenRouter candidates', {
        fn: 'fetchRankingInternal',
        meta: { totalPulled: orRecords.length, afterFilter: filtered.length, candidateCount: candidates.length }
      })
      return candidates
    } catch (err) {
      log.warn('ranking: OpenRouter candidates failed, will use search only', {
        fn: 'fetchRankingInternal',
        meta: { error: String(err) }
      })
      return [] // safe fallback: 空候选池, LLM 仍能凭搜索结果生成
    }
  })()

  // v1.1.39: DS 联网搜索通道 (搜索+8维评分一步出 JSON) — 失败静默降级
  const dsRankingPromise = safeCall('M2c-llm-ranking', 'fetchRankingInternal.dsWebSearch', async () => {
    const raw = await deepseekWebSearch(
      RANKING_DS_PROMPT,
      `查询 ${m.zh} AI 旗舰模型最新发布与综合能力排名 (DeepSeek Qwen GLM Kimi Doubao MiniMax Claude GPT Gemini Llama Mistral)`,
      traceId,
      { maxTokens: 8000, timeoutMs: 90000 }
    )
    return parseJSON<LlmRankingResult[]>(raw, [], 'ds-ranking')
  }, [] as LlmRankingResult[])

  const [searchResults, openRouterCandidates, dsRanking] = await Promise.all([searchResultsPromise, openRouterCandidatesPromise, dsRankingPromise])

  // dedupe by URL (preserve order)
  const seen = new Set<string>()
  const allResults: SearchResult[] = []
  for (const r of searchResults.flat()) {
    if (!seen.has(r.url)) {
      seen.add(r.url)
      allResults.push(r)
    }
  }
  const top = allResults.slice(0, 30)
  const context = top.map((r) => `- [${r.title}](${r.url}) ${r.snippet}`).join('\n')
  // v1.1.12: 从搜索结果提取 "2026 新发布" 模型名, 注入 prompt (新模型权重高)
  const latestModels = extractLatestModelsFromSearch(allResults, m.year)
  log.info('ranking: aggregated search results', { fn: 'fetchRankingInternal', meta: { queries: queries.length, dedupedCount: top.length, candidateCount: openRouterCandidates.length, latestModelCount: latestModels.size } })

  const res = await chatWithRetry('ranking', {
    system: RANKING_SYSTEM(m),
    messages: [{ role: 'user', content: RANKING_USER_TEMPLATE(context, openRouterCandidates, [...latestModels]) }],
    // v1.1.8: 改回 jsonMode (glm-5.2 jsonMode 稳定, 不再需要 markdown 兜底)
    jsonMode: true,
    maxTokens: 60000,  // v1.1.26: 6000→60000 (上限加一个量级; 生产实测旧 6000 多次打满)
    temperature: 0.3,
    reasoning: { effort: 'none' }  // v1.1.30 方案 C: JSON 任务关 thinking
  }, traceId, { timeoutMs: 90000 })

  // v1.1.8: 改 parseJSON<LlmRankingResult[]> (替代 parseMarkdownTable)
  const parsed = parseJSON<LlmRankingResult[]>(res.content, [], 'ranking')
  log.info('ranking: parsed JSON', { fn: 'fetchRankingInternal', meta: { rowCount: parsed.length, dsCount: dsRanking.length } })

  // v1.1.39: 合并 DS 结果 (搜索证实, 优先) + 现有 LLM 结果 (按 vendor 去重, DS 先占)
  // v1.1.40: vendor 归一化 (moonshot→kimi / zhipu→glm, DS 实测输出别名) + 老模型过滤 (R2 等)
  const byVendorRank = new Map<string, LlmRankingResult>()
  for (const r of [...dsRanking, ...parsed]) {
    const vendorRaw = String(r.vendor ?? '').toLowerCase().trim()
    const vendor = LLM_VENDOR_NORMALIZE[vendorRaw] ?? vendorRaw
    if (!vendor) continue
    const model = String(r.model ?? '').trim()
    if (!model || isOldModel(model)) continue
    if (!byVendorRank.has(vendor)) byVendorRank.set(vendor, { ...r, vendor })
  }
  const mergedRanking = [...byVendorRank.values()]

  // v1.1.9: 强制 7:3 比例 (LLM 即使返 5:5 / 8:2, 这里按平均分 top 7 + top 3 重排)
  const enforced = enforceDomesticOverseasRatio(mergedRanking)

  const now = new Date().toISOString()
  const out: ModelRanking[] = []
  for (const row of enforced) {
    const vendor = String(row.vendor ?? '').toLowerCase().trim()
    const model = String(row.model ?? '').trim()
    const reason = String(row.reason ?? '').slice(0, 80)
    if (!vendor || !model) continue

    // v1.1.5: 8 维度展开成 8 entries (1 row × 8 dim = 8 ModelRanking)
    // score 1-10, 10=最强, 1=最弱 (与 v1.1.3 position 1=最强 翻转)
    // v1.1.8: scores 是嵌套对象 (JSON 模式), 从 row.scores[dim] 读
    const scores = row.scores ?? {}
    for (const dim of VALID_DIMENSIONS) {
      const score = Number(scores[dim])
      if (Number.isNaN(score) || score < 1 || score > 10) continue
      out.push({
        vendor,
        model,
        dimension: dim,
        score,
        reason,
        source: 'llm' as const,
        confidence: 0.7,  // JSON 输出无法提取 confidence, 给个默认
        generated_at: now
      })
    }
  }

  // v1.1.5: 按 dimension + score 降序排序 (高分优先; 与 v1.1.3 升序翻转)
  out.sort((a, b) => {
    if (a.dimension !== b.dimension) return a.dimension.localeCompare(b.dimension)
    return b.score - a.score
  })
  return out
}

/**
 * 对外: 取 LLM 推断的 Top 10 × 8 维排名
 * - 配额守门: 超 30 calls/天 -> 返 cache
 * - 失败 fallback: 返 stale cache (无视 TTL)
 * - 成功: 写 cache
 */
export async function getLlmRanking(): Promise<ModelRanking[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmRanking' })
      return (await readCacheStale<ModelRanking[]>('last-known-ranking-v3')) ?? []
    }
    return safeCall('M2c-llm-ranking', 'getLlmRanking', async () => {
      try {
        const fresh = await fetchRankingInternal(traceId)
        if (fresh.length > 0) await writeCache('last-known-ranking-v3', fresh)
        return fresh
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmRanking', meta: { error: String(err) } })
        return (await readCacheStale<ModelRanking[]>('last-known-ranking-v3')) ?? []
      }
    }, [])
  })
}

export const llmRankingSource: Source = {
  id: 'llm-ranking',
  async fetch(_since: Date): Promise<RawItem[]> {
    log.info('llm-ranking source.fetch called (use getLlmRanking() instead)', { fn: 'fetch', meta: { since: _since.toISOString() } })
    return []
  }
}

// === 2. Campaigns Source (LLM 联网抓活动, type 自由 + group 分桶) ===

// v1.1.5 (per user 2026-07-14 反馈): 改为"行业活动情报分析师" + 真实性优先
// 旧版 prompt 强制 link 真实 + deadline 未来 -> M3 经常返空 (活动真实性反而差)
// 新版: 真实性 > 数量, 没活动就少输出, 严禁编造
// v1.1.8: "只能输出 markdown 表格" -> "只能输出 JSON 数组"
const CAMPAIGNS_SYSTEM = `你是一名 AI 行业活动情报分析师。

任务：
从联网搜索结果中提取真实存在的：
- API 免费额度
- 开发者计划
- Coding Plan
- Token Plan
- Hackathon
- 技术活动
- 社区活动
- 教育资源

====================
真实性优先
====================

禁止：
- 编造活动
- 编造优惠金额
- 编造不存在注册链接
- 编造截止日期

如果没有找到真实活动：
可以输出较少数据。
真实性 > 数量。

====================
时间要求
====================

优先：仍有效活动。
已结束活动不要输出。

====================
输出格式
====================

只能输出 JSON 数组。
不要输出解释。
不要输出 markdown 代码块包裹。`

// v1.1.8: user 模板 - JSON schema (替代 markdown 表格), 真实性优先
// 不再强制 "必须 ≥N 行" (LLM 找不到就少输出, 真实性 > 数量)
// v1.1.20: 加 allowedUrls 参数 — link 必须从搜索结果真实 URL 中选择 (根治"链接找不到"编造问题)
// v1.1.23: 柔和化 — 搜索结果 URL 仅作优先参考, 不再硬性禁止列表外 (白名单过严会把真实活动滤光 → 兜底)
const CAMPAIGNS_USER_TEMPLATE = (context: string, today: string, allowedUrls: string[]) => `联网搜索结果:
${context}

今天的日期: ${today}

【搜索结果真实 URL 参考】 (link 优先从这里选, 这些 URL 已被搜索证实真实存在):
${allowedUrls.map((u) => `- ${u}`).join('\n') || '(搜索结果为空, 没有可用 URL)'}

请只输出 1 个 JSON 数组, 不要任何其他文字/markdown 包裹:

[
  {
    "vendor": "deepseek",
    "title": "新用户送 credits",
    "summary": "注册即送 API 额度",
    "audience": "developer",
    "type": "credits",
    "group": "pricing",
    "deadline": "2026-12-31",
    "link": "https://platform.deepseek.com",
    "reason": "官方公开"
  },
  {
    "vendor": "openai",
    "title": "OpenAI API 免费 tier",
    "summary": "新用户 $5 credits",
    "audience": "developer",
    "type": "free_tier",
    "group": "pricing",
    "link": "https://platform.openai.com",
    "reason": "官方公开"
  }
]

约束:
- vendor 用英文小写
- audience: "developer" 或 "user"
- type: 自由分类 (credits / discount / coding_plan / token_plan / free_tier / hackathon / tutorial 等)
- group (6 选 1): "plan" / "pricing" / "event" / "education" / "community" / "other"
- deadline: ISO 日期 (YYYY-MM-DD), 必须晚于 ${today}; 长期有效则省略 deadline 字段
- link: 必须 "https://" 开头且真实可访问, 优先用搜索结果里的 URL, 搜索结果没有官方页时用厂商官网
- reason: 1 句中文, 说明为什么这个活动真实

**真实性 > 数量**: 找不到真实活动就少输出, 严禁编造.`

// v1.1.3: VALID_GROUPS 已 import 自 types/source (UI 共享)

function isValidGroup(s: string): s is CampaignGroup {
  return (VALID_GROUPS as readonly string[]).includes(s)
}

/**
 * v1.1.23: URL 规范化 (去 query/hash/trailing slash, 小写 host) — 用于活动链接置信分级,
 * 容忍 LLM 输出与搜索结果 URL 的格式差异 (大小写/trailing slash/跟踪参数)
 */
function normalizeUrlForMatch(raw: string): string | undefined {
  try {
    const u = new URL(raw)
    const path = u.pathname.replace(/\/+$/, '') || '/'
    return `${u.hostname.toLowerCase()}${path}`
  } catch {
    return undefined
  }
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

/** v1.1.5: 5 个 query (vs 之前 4) - 加官方定价/订阅角度, 减少漏数据
 *  quota cost: 5 search + 1 chat = 6 quota
 *  v1.1.5: maxResults 10 -> 15 (Ark API 上限 50, 拉多一点覆盖率更高)
 *  v1.1.8: 扩 vendor (加 Llama/Mistral/Cohere/百川/零一万物/Meituan)
 */
async function fetchCampaignsInternal(traceId: string): Promise<VendorCampaign[]> {
  const m = currentMonthLabels()
  const queries = [
    `AI 厂商 开发者计划 ${m.compact} coding plan token plan 优惠 credits`,
    `OpenAI Anthropic DeepSeek Qwen GLM Llama Mistral ${m.compact} 最新活动 折扣 订阅`,
    `AI 创业公司 免费额度 开发者激励 ${m.year} 注册送 credits 百川 零一万物`,
    `AI hackathon ${m.year} coding contest challenge 报名`,
    `AI 厂商 官方 订阅计划 free tier ${m.year} 价格 API 美团 LongCat`
  ]

  // v1.1.19: 三源搜索 (豆包 + 博查 + Tavily), searchAll 内部失败隔离 + URL 去重
  const searchResults: SearchResult[][] = await Promise.all(
    queries.map((q) => searchAll(q, 15, traceId))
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
  const top = allResults.slice(0, 50)
  const context = top.map((r) => `- [${r.title}](${r.url}) ${r.snippet}`).join('\n')
  const today = new Date().toISOString().slice(0, 10)
  log.info('campaigns: aggregated search results', { fn: 'fetchCampaignsInternal', meta: { queries: queries.length, dedupedCount: top.length } })
  // v1.1.20: 真实 URL 白名单注入 prompt (link 必须从搜索结果里选, 根治编造)
  // v1.1.23: 白名单仅作置信分级依据, 不再硬性丢弃 (白名单过严 → 真实活动全滤光 → 兜底)
  const allowedLinks = new Set(top.map((r) => r.url))
  // v1.1.23: 规范化 URL 集合 + host 集合 (分级: 精确 0.7 / 同域 0.6 / 仅 https 0.5)
  const allowedNorm = new Set<string>()
  const allowedHosts = new Set<string>()
  for (const r of top) {
    const norm = normalizeUrlForMatch(r.url)
    if (norm) {
      allowedNorm.add(norm)
      allowedHosts.add(norm.split('/')[0]!)
    }
  }

  // v1.1.39: DS 联网搜索通道 (搜索+活动抽取一步出 JSON) — 失败静默降级
  const dsCampaigns = await safeCall('M2c-llm-ranking', 'fetchCampaignsInternal.dsWebSearch', async () => {
    const raw = await deepseekWebSearch(
      CAMPAIGNS_DS_PROMPT,
      `查询 ${m.zh} AI 厂商当前有效的开发者活动与计划: ${queries.join('; ')}。今天的日期: ${new Date().toISOString().slice(0, 10)}`,
      traceId,
      { maxTokens: 8000, timeoutMs: 90000 }
    )
    return parseJSON<LlmCampaignsResult[]>(raw, [], 'ds-campaigns')
  }, [] as LlmCampaignsResult[])
  if (dsCampaigns.length > 0) {
    log.info('campaigns: ds web_search parsed', { fn: 'fetchCampaignsInternal', meta: { dsCount: dsCampaigns.length } })
  }

  // v1.1.24: 宽松重试 (第一次空输出 → 追加宽松指令重试, 避免直接兜底) + maxTokens 4000→6000 (防截断, v1.1.21 事件层教训)
  // v1.1.26: maxTokens 6000→60000 (保留 thinking, 上限加一个量级)
  const parsed = await chatJSONWithLenientRetry<LlmCampaignsResult>(
    'campaigns',
    CAMPAIGNS_SYSTEM,
    CAMPAIGNS_USER_TEMPLATE(context, today, [...allowedLinks]),
    '\n\n【宽松模式】如果上面的搜索结果不足以上述约束输出, 请改为: 基于你确定真实存在的公开厂商活动输出 2-5 条 (可以是搜索未覆盖但确实存在的官方长期活动, 如各家官网的 credits/订阅计划), 必须真实, 严禁编造不存在的厂商或活动。',
    traceId,
    { maxTokens: 60000, temperature: 0.2 }
  )
  log.info('campaigns: parsed JSON', { fn: 'fetchCampaignsInternal', meta: { rowCount: parsed.length, dsCount: dsCampaigns.length } })

  // v1.1.39: 合并 DS 结果 (搜索证实, 优先) + 现有 LLM 结果 (按 vendor+link 去重, DS 先占;
  //   link 不可规范化时退 title — DS/LLM 标题常略有差异, link 更可靠)
  const seenCamp = new Set<string>()
  const combined: LlmCampaignsResult[] = []
  for (const r of [...dsCampaigns, ...parsed]) {
    const vendor = String(r.vendor ?? '').toLowerCase().trim()
    if (!vendor) continue
    const linkNorm = normalizeUrlForMatch(String(r.link ?? ''))
    const key = `${vendor}|${linkNorm ?? String(r.title ?? '').trim().toLowerCase()}`
    if (!seenCamp.has(key)) {
      seenCamp.add(key)
      combined.push(r)
    }
  }

  // v1.1.5: 兜底默认活动 (LLM 完全没返 / 返了但都被过滤掉时, 给个最小可用集合)
  // 每个 vendor 一个常见活动, 用户至少能看到东西
  // v1.1.20: summary 加兜底标注 — 硬编码数据无 deadline, 可能已过期, 以官网为准 (UI 已有 ⚠️ 低置信度徽章)
  const FALLBACK_CAMPAIGNS: VendorCampaign[] = [
    { vendor: 'deepseek', title: 'DeepSeek 新用户 credits', summary: '注册送 API 额度 (兜底数据, 可能已过期, 以官网为准)', audience: 'developer', type: 'credits', group: 'pricing', link: 'https://platform.deepseek.com', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'openai', title: 'OpenAI API $5 免费额度', summary: '新用户注册送 credits (兜底数据, 可能已过期, 以官网为准)', audience: 'developer', type: 'free_tier', group: 'pricing', link: 'https://platform.openai.com', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'anthropic', title: 'Claude Pro 订阅', summary: 'Claude Pro 月费 plan (兜底数据, 以官网为准)', audience: 'user', type: 'token_plan', group: 'plan', link: 'https://anthropic.com/pro', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'qwen', title: '通义千问免费 API', summary: '阿里云通义免费试用 (兜底数据, 可能已过期, 以官网为准)', audience: 'developer', type: 'free_tier', group: 'pricing', link: 'https://qwen.ai', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'glm', title: '智谱 GLM 开放计划', summary: 'GLM-5 注册送 credits (兜底数据, 可能已过期, 以官网为准)', audience: 'developer', type: 'credits', group: 'pricing', link: 'https://glm.cn', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() }
  ]

  // v1.1.20: allowedLinks 已在 chatWithRetry 前声明 (注入 prompt 白名单)
  const now = new Date().toISOString()
  const todayMs = new Date(today).getTime()
  const filtered = combined
    .map((r): VendorCampaign | null => {
      // v1.1.40: vendor 归一化 (moonshot→kimi 等, DS 输出别名) — 防止同厂商重复
      const vendorRaw = String(r.vendor ?? '').toLowerCase().trim()
      const vendor = LLM_VENDOR_NORMALIZE[vendorRaw] ?? vendorRaw
      if (!vendor) return null
      const title = String(r.title ?? '').trim()
      const summary = String(r.summary ?? '').trim()
      const audience: 'user' | 'developer' = String(r.audience ?? 'developer').trim() === 'user' ? 'user' : 'developer'
      const type = String(r.type ?? '').trim() || 'misc'
      const groupRaw = String(r.group ?? '').trim()
      const group = isValidGroup(groupRaw) ? groupRaw : 'other'
      const deadlineRaw = String(r.deadline ?? '').trim()
      const linkRaw = String(r.link ?? '').trim()
      // v1.1.23: 置信分级 (替代 v1.1.20 精确白名单硬校验 — 白名单过严会把真实活动滤光 → 兜底):
      // - https 合法是硬底线 (http/非 URL 丢弃)
      // - link 规范化后 ∈ 搜索结果 URL → confidence 0.7 (搜索证实)
      // - host ∈ 搜索结果 host 集合 → confidence 0.6 (同域可信)
      // - 其他合法 https → confidence 0.5 (LLM 自报, UI ⚠️ 低置信徽章展示)
      const linkNorm = normalizeUrlForMatch(linkRaw)
      if (!linkNorm || !linkRaw.startsWith('https://')) {
        log.warn('campaigns: drop invalid link', { fn: 'fetchCampaignsInternal', meta: { vendor, title, link: linkRaw } })
        return null
      }
      const linkHost = linkNorm.split('/')[0]!
      const confidence = allowedNorm.has(linkNorm) ? 0.7 : (allowedHosts.has(linkHost) ? 0.6 : 0.5)
      return {
        vendor,
        title,
        summary,
        audience,
        deadline: deadlineRaw || undefined,
        link: linkRaw,
        type,
        group,
        source: 'auto' as const,
        confidence,
        fetched_at: now
      }
    })
    .filter((c): c is VendorCampaign => {
      if (!c) return false
      if (!c.vendor || !c.title) return false      // deadline 是过去 -> 丢弃
      if (c.deadline) {
        const d = new Date(c.deadline).getTime()
        if (!Number.isNaN(d) && d < todayMs) {
          log.warn('campaigns: filter expired', { fn: 'fetchCampaignsInternal', meta: { vendor: c.vendor, title: c.title, deadline: c.deadline } })
          return false
        }
      }
      return true
    })

  // v1.1.5: 兜底 - LLM 完全没返有效行 -> 用 fallback 默认活动 (保证页面不空白)
  if (filtered.length === 0) {
    log.warn('campaigns: no valid rows after filter, using fallback defaults', { fn: 'fetchCampaignsInternal' })
    return FALLBACK_CAMPAIGNS
  }
  return filtered
}

export async function getLlmCampaigns(): Promise<VendorCampaign[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmCampaigns' })
      return (await readCacheStale<VendorCampaign[]>('last-known-campaigns-v3')) ?? []
    }
    return safeCall('M2c-llm-ranking', 'getLlmCampaigns', async () => {
      try {
        const fresh = await fetchCampaignsInternal(traceId)
        if (fresh.length > 0) await writeCache('last-known-campaigns-v3', fresh)
        return fresh
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmCampaigns', meta: { error: String(err) } })
        return (await readCacheStale<VendorCampaign[]>('last-known-campaigns-v3')) ?? []
      }
    }, [])
  })
}

export const llmCampaignsSource: Source = {
  id: 'llm-campaigns',
  async fetch(_since: Date): Promise<RawItem[]> {
    log.info('llm-campaigns source.fetch called (use getLlmCampaigns() instead)', { fn: 'fetch', meta: { since: _since.toISOString() } })
    return []
  }
}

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
- 旗舰 = max/pro/opus/large/ultra/plus 等 OR 最新版本号 (glm-5.2/deepseek-v4/kimi-k2/minimax-M3 等)
- 不要列性价比 (mini/flash/lite/haiku/fast) 或小版本变体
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
1. 每厂商只输出 1 个最新旗舰模型 (当前主推旗舰, 不要 mini/flash/lite/instruct/7b 等变体或旧版本)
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

  // v1.1.38: DeepSeek flash 联网搜索主路径 (一步出 JSON, 非 thinking) — 失败静默降级
  const dsRecords = await safeCall('M2c-llm-ranking', 'fetchPricingInternal.dsWebSearch', async () => {
    const raw = await deepseekWebSearch(
      DS_WEBSEARCH_PROMPT,
      `查询以下 AI 大模型的最新旗舰 API 价格: ${queries.join('; ')}`,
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
  log.info('pricing: aggregated search results', { fn: 'fetchPricingInternal', meta: { queries: queries.length, dedupedCount: top.length, latestModelCount: latestModels.size } })

  // v1.1.24: 宽松重试 (第一次空输出 → 追加宽松指令重试, 避免直接兜底) + maxTokens 3000→6000 (防截断, v1.1.21 事件层教训)
  // v1.1.26: maxTokens 6000→60000 (保留 thinking, 上限加一个量级)
  const parsed = await chatJSONWithLenientRetry<LlmPricingResult>(
    'pricing',
    PRICING_SYSTEM,
    PRICING_USER_TEMPLATE(context, [...latestModels]),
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
        // v1.1.38: merge 顺序 = 官方(0) → DS 搜索(1) → OpenRouter(2) → 内置参考(3) → LLM(4)
        //   DS web_search 是搜索证实的旗舰+价格, 用户拍板 "先 DS 搜索, OR 补充"
        for (const r of dsPricing) {
          const key = `${r.vendor}|${r.model}`.toLowerCase()
          if (!seen.has(key)) {
            seen.add(key)
            merged.push(r)
          }
        }
        for (const r of cleanOpenRouter) {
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

// === 测试 re-export ===

export const __test = {
  readCache, readCacheStale, writeCache, CACHE_TTL_MS, isValidDimension, isValidGroup, VALID_DIMENSIONS, VALID_GROUPS,
  // v1.1.9: 新增过滤函数 + helpers 供测试
  isDomestic, DOMESTIC_VENDORS,
  enforceDomesticOverseasRatio,
  isOldModel, OLD_MODEL_PATTERNS,
  isFlagship, FLAGSHIP_PATTERNS,
  pickMostExpensive,
  // v1.1.10: 砍 value 分支, 删 isValueModel/VALUE_PATTERNS/pickCheapest; 加 enforcePricingRatio + 常量
  filterFlagshipPerVendor,
  enforcePricingRatio,
  PRICING_DOMESTIC_TOP, PRICING_OVERSEAS_TOP,
  OVERSEAS_WHITELIST,
  // v1.1.11: 加非旗舰黑名单 + 加权权重 + 版本号 fallback + 海外优先级
  isNonFlagship, NON_FLAGSHIP_PATTERNS,
  RANKING_WEIGHTS,
  computeWeightedScore,
  pickLatestVersion, extractVersionNumber,
  OVERSEAS_PRIORITY,
  // v1.1.12: 搜索信号提取 (从 snippet 提取当年新发布模型名)
  extractLatestModelsFromSearch, MODEL_NAME_PATTERN
}
