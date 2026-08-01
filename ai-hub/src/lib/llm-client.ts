// src/lib/llm-client.ts
// M1d: LLM 统一入口 + 自动重试 (PRD v1.4 §7.3 §10.5, module-specs/M1d)
// 单文件策略层: classifyIntel / generateWeekly / searchIntel + chatWithRetry + parseJSON
// 不引入新依赖 (M0 锁包); pLimit-style 并发限流手写 (~25 行)

import type { ChatResponse, LLMTask, SearchRequest, SearchResult } from '@/types/llm'
import type { IntelItem, RawItem } from '@/types/intel'
import { llm } from './llm-router'
// v1.1.1: arkProvider 直接从 llm-ark 模块导入, 拿 search() 方法 (v1.1.1 加, 豆包 bot 真实联网)
import { arkProvider } from './llm-ark'
import { createLogger } from './debug-logger'
import { newTraceId, withTrace } from './debug-trace'
import { safeCall } from './debug-error-boundary'

const log = createLogger('M1d')

/**
 * 判断 LLM 错误是否可重试 + 重试间隔 (秒)
 * - AUTH: 凭证错, 不重试 (重试也 401)
 * - RATE_LIMIT: 限流, 用 err.retryAfter 等待
 * - SERVER: 5xx, 退避重试 (chatWithRetry 内 Math.pow(2,i))
 * - NETWORK: 网络/超时, 退避重试
 * - PARSE: JSON 解析失败, 不重试 (同 prompt 同错)
 * - 未知: 默认重试 (保守策略, 不轻易丢)
 *
 * 不依赖具体 ProviderError 类型, 走结构化 { code?, retryAfter? } 适配所有 provider
 */
function isRetryable(err: unknown): { retryable: boolean; retryAfter?: number } {
  const e = err as { code?: string; retryAfter?: number }
  const code = e?.code
  if (code === 'AUTH' || code === 'PARSE') return { retryable: false }
  if (code === 'RATE_LIMIT') return { retryable: true, retryAfter: e.retryAfter }
  if (code === 'SERVER' || code === 'NETWORK') return { retryable: true }
  return { retryable: true }
}

/** sleep ms — chatWithRetry 退避重试用, 不引新依赖 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// === 对外接口 (spec §2) ===

export interface ClassifyRequest { items: RawItem[]; traceId?: string }
export interface ClassifyResult {
  intelItems: IntelItem[]
  failed: RawItem[]
  stats: { total: number; classified: number; failed: number }
}
export interface WeeklyRequest { items: IntelItem[]; startDate: string; endDate: string }

export { pickRoute, getProvider, llm } from './llm-router'
export type { LLMTask }

// v1.1.2: chatWithRetry 改 export, 给 sources-ranking-llm 用 (需要 timeoutMs 注入 + retry 行为)
//   - 之前是 internal, 仅 classifyIntel / generateWeekly 内部用
//   - 走 §10.11 L3 扩展: 对外暴露一个新 export, 不破旧调用方
export async function chatWithRetry(
  task: LLMTask,
  req: Parameters<typeof llm.chat>[1],
  traceId: string,
  opts: { maxRetries?: number; timeoutMs?: number } = {}
): Promise<ChatResponse> {
  const maxRetries = opts.maxRetries ?? 2
  // v1.1.1 改: opts.timeoutMs 注入 req, 走 UnifiedLLM.chat spread → provider.chat(req.timeoutMs ?? provider default)
  //   - 不传 → 用 provider 默认 (Ark/Minimax 都是 30000)
  //   - weekly 大 prompt 走 90000 避免 timeout 重试风暴
  const reqWithTimeout = opts.timeoutMs !== undefined ? { ...req, timeoutMs: opts.timeoutMs } : req
  let lastErr: unknown
  for (let i = 0; i <= maxRetries; i++) {
    try {
      return await llm.chat(task, reqWithTimeout)
    } catch (err) {
      lastErr = err
      const { retryable, retryAfter } = isRetryable(err)
      if (!retryable || i === maxRetries) throw err
      const waitSec = retryAfter ?? Math.pow(2, i)
      log.warn(`retry ${i + 1}/${maxRetries}`, { traceId, fn: 'chatWithRetry', meta: { task, code: (err as { code?: string }).code, waitSec } })
      await sleep(waitSec * 1000)
    }
  }
  throw lastErr
}

export function parseJSON<T>(raw: string, fallback: T, context: string): T {
  try { return JSON.parse(raw) as T } catch { /* fallthrough */ }
  // 去 markdown 包裹: ```json / ``` 前缀 + 可选换行, 任意内容 + 可选换行 + ``` 后缀
  const stripped = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim()
  try { return JSON.parse(stripped) as T } catch { /* fallthrough */ }
  log.error('JSON parse failed', { fn: 'parseJSON', meta: { context, raw: raw.slice(0, 200) } })
  return fallback
}

/** pLimit-style 并发限流 (无新依赖) */
async function pLimit<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const i = next++
      if (i >= items.length) return
      results[i] = await fn(items[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}

async function batchedLLMCall<T, R>(items: T[], fn: (item: T) => Promise<R>, opts: { batchSize: number; traceId: string; concurrency?: number }): Promise<R[]> {
  const concurrency = opts.concurrency ?? 3
  const results: R[] = []
  for (let i = 0; i < items.length; i += opts.batchSize) {
    results.push(...await pLimit(items.slice(i, i + opts.batchSize), concurrency, fn))
  }
  return results
}

// === 内部: prompt 模板 + LLM 输出 schema ===

export const SUMMARY_PROMPT = '你是 AI 情报分类助手。对每条输入返回 JSON: { category: "L0"|"L1"|"L2"|"L3"|"L4", summary: "≤80字中文摘要" }。只返回 JSON, 不要 markdown。'
// v1.1.15: SCORE_PROMPT 加 decision 决策卡字段 (圣经 §E.2, optional — 无法判断时省略整个 decision)
export const SCORE_PROMPT = '你是 AI 情报评分助手。对已分类的输入返回 JSON: { impact_area: ["model"|"tool"|"cost"|"ecosystem"][], time_sensitivity: "short"|"medium"|"long", score: 0-10, why_it_matters: "≤100字", decision: { recommendation: "act_now|monitor|ignore|wait_for_more_info", impact_level: 1-5, action_items: ["3-5 条具体可执行行动, 禁止"保持关注"空话, 至少 1 条今天/本周可做"], risks: ["1-3 条主要风险"], timeframe: "today|this_week|this_month|this_quarter|watch" } }。decision 是可选字段, 无法判断时省略。只返回 JSON。'
// v1.1.1 改: 加联网搜索结果参考段 (Prompt 1 段)
//   searchContext 为空时模型自动忽略该段, 不阻塞
// v1.1.1 加: 强化长度约束 (历史: 输出常 < 800 字; glm-5.2 不强约束字数, 必须显式 prompt)
//   "严格" + "下限" + "必须 ≥ X 字" 三重措辞, 配合 maxTokens=6144 给足输出空间
// v1.1.1 改: 加事实锚定 (基于联网结果, 无证据的陈述必须标 [待核实])
//   避免"AI 一本正经编造"幻觉, 用户能看到哪里缺证据
const WEEKLY_PROMPT = `你是 AI 行业周报编辑。基于本周情报 + (可选) 联网搜索补充, 严格生成 800-1500 字 markdown 周报 (下限 800 字, 不要短于 800 字)。
必须包含 3 个段落:
1. 本周要点 Top 5 (按重要性排序, 每条 1-2 句)
2. 趋势分析 (3-5 条, 每条 ≥ 80 字)
3. 值得关注的下周 (2-3 个方向, 每方向 ≥ 60 字)

【事实锚定要求】严格基于下方"联网搜索结果"提供的事实陈述, 每条要点/趋势尽量引用 1 条结果作为佐证。
若某条要点在"联网搜索结果"中找不到直接证据, 必须在该条末尾标注 [待核实]。
"联网搜索结果"为空时, 完全基于"本周情报"生成, 不强制 [待核实] (但仍需保证每条要点都能从内部情报找到依据)。

联网搜索结果 (可能为空, 表示搜索失败或本周无重大行业事件, 此时完全基于内部情报):
{searchContext}

直接输出 markdown, 不用 \`\`\` 包裹。不要过短, 不要省略段落。`

// v1.1.1 改: dynamic queries (替代 v1.0 固定 3 模板)
//   - 用 top 5 情报标题 + 时间范围生成, 比 "AI industry major news" 命中率更高
//   - 同时跑 1-2 个兜底模板 (行业面), 防止 top items 全是技术细节而漏掉大事件
//   - 失败/全空 → prompt 里 searchContext 段为空字符串, 主流程不阻塞
function buildWeeklyQueries(items: IntelItem[], startDate: string, endDate: string): string[] {
  const top = items
    .slice()
    .sort((a, b) => (b.user_score_override ?? b.score) - (a.user_score_override ?? a.score))
    .slice(0, 5)

  const dynamic = top
    .map((it) => it.title?.trim())
    .filter((t): t is string => Boolean(t))
    .map((title) => `${title} ${startDate} ~ ${endDate}`)

  const fallback = [
    `AI industry major news ${startDate} ${endDate}`,
    `new AI model release this week ${endDate}`
  ]

  // 动态 query 优先 (命中率更高), 没有 top items 时退到 fallback
  return dynamic.length > 0 ? [...dynamic, ...fallback.slice(0, 1)] : fallback
}

interface SummaryResult { category: IntelItem['category']; summary: string }
interface ScoreResult {
  impact_area: IntelItem['impact_area']
  time_sensitivity: IntelItem['time_sensitivity']
  score: number
  why_it_matters: string
  // v1.1.15: decision 决策卡 (optional, LLM 可省略)
  decision?: IntelItem['decision']
}

// v1.1.15: decision 字段校验 (圣经 §E.2, 非法值丢弃整个 decision)
const VALID_RECOMMENDATIONS = ['act_now', 'monitor', 'ignore', 'wait_for_more_info'] as const
const VALID_TIMEFRAMES = ['today', 'this_week', 'this_month', 'this_quarter', 'watch'] as const

/** impact_level 1-5 整数 (非法值 undefined) */
function sanitizeImpactLevel(v: unknown): 1 | 2 | 3 | 4 | 5 | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  const n = Math.round(v)
  return n >= 1 && n <= 5 ? (n as 1 | 2 | 3 | 4 | 5) : undefined
}

/** 字符串数组 (过滤非字符串, trim 空格, 空结果 undefined) */
function sanitizeStringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const cleaned = v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter((x) => x.length > 0)
  return cleaned.length > 0 ? cleaned : undefined
}

function sanitizeDecision(raw: unknown): IntelItem['decision'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const d = raw as Record<string, unknown>
  const recommendation = d.recommendation
  const timeframe = d.timeframe
  if (typeof recommendation !== 'string' || !VALID_RECOMMENDATIONS.includes(recommendation as never)) return undefined
  if (typeof timeframe !== 'string' || !VALID_TIMEFRAMES.includes(timeframe as never)) return undefined
  const impactLevel = sanitizeImpactLevel(d.impact_level)
  const actionItems = sanitizeStringArray(d.action_items)
  if (impactLevel === undefined || actionItems === undefined) return undefined
  return {
    recommendation: recommendation as 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info',
    impact_level: impactLevel,
    action_items: actionItems,
    risks: sanitizeStringArray(d.risks) ?? [],
    timeframe: timeframe as 'today' | 'this_week' | 'this_month' | 'this_quarter' | 'watch'
  }
}

const makeRawItem = (s: string, source: RawItem['source'] = 'hn'): RawItem => ({
  source, external_id: `e-${Math.random().toString(36).slice(2, 8)}`,
  title: `t-${s.slice(0, 5)}`, url: `https://example.com/${s}`,
  snippet: s, published_at: new Date().toISOString()
})

// === 业务函数 ===

export async function classifyIntel(req: ClassifyRequest): Promise<ClassifyResult> {
  const traceId = req.traceId ?? newTraceId()
  return withTrace(traceId, async () => {
    log.info('classify start', { traceId, fn: 'classifyIntel', meta: { count: req.items.length } })

    // Step 1: summary (走 Minimax 路由, batch 10)
    const summaryTask = (item: RawItem): Promise<SummaryResult> =>
      chatWithRetry('summary', {
        system: SUMMARY_PROMPT,
        messages: [{ role: 'user', content: JSON.stringify(item) }],
        jsonMode: true, maxTokens: 500
      }, traceId).then((res) => parseJSON<SummaryResult>(res.content, { category: 'L3', summary: '' }, 'summary'))

    const summaries = await batchedLLMCall(req.items, summaryTask, { batchSize: 10, traceId })

    // Step 2: score (走 Ark 路由, batch 5 — 输入更长)
    type MergedForScore = RawItem & SummaryResult
    const merged: MergedForScore[] = req.items.map((it, i) => ({ ...it, ...summaries[i]! }))
    const scoreTask = (item: MergedForScore): Promise<ScoreResult> =>
      chatWithRetry('score', {
        system: SCORE_PROMPT,
        messages: [{ role: 'user', content: JSON.stringify(item) }],
        jsonMode: true, maxTokens: 800
      }, traceId).then((res) => parseJSON<ScoreResult>(res.content, { impact_area: [], time_sensitivity: 'medium', score: 5, why_it_matters: '' }, 'score'))

    const scored = await batchedLLMCall(merged, scoreTask, { batchSize: 5, traceId })

    // 组装 IntelItem (parse 失败的 fallback 走 failed)
    const now = new Date().toISOString()
    const intelItems: IntelItem[] = []
    const failed: RawItem[] = []
    req.items.forEach((raw, i) => {
      const s = summaries[i]!
      const sc = scored[i]!
      if (!s.summary || sc.impact_area.length === 0) { failed.push(raw); return }
      const item: IntelItem = {
        ...raw, id: `intel-${now}-${i}`,
        category: s.category, summary: s.summary, why_it_matters: sc.why_it_matters,
        impact_area: sc.impact_area, time_sensitivity: sc.time_sensitivity, score: sc.score,
        fetched_at: now, ai_processed_at: now
      }
      // v1.1.15: decision 决策卡 (optional, 校验通过才写; 非法/缺失 → 无字段)
      const decision = sanitizeDecision(sc.decision)
      if (decision) item.decision = decision
      intelItems.push(item)
    })

    const stats = { total: req.items.length, classified: intelItems.length, failed: failed.length }
    log.info('classify done', { traceId, fn: 'classifyIntel', meta: stats })
    return { intelItems, failed, stats }
  })
}

/** 每周最少情报数 — 与 M3b parser-weekly 的 WEEKLY_MIN_ITEMS 共用, 避免两边漂移 */
export const WEEKLY_MIN_ITEMS = 3

export async function generateWeekly(req: WeeklyRequest): Promise<string> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    log.info('weekly start', { traceId, fn: 'generateWeekly', meta: { count: req.items.length } })
    // === guard: 完全没数据不调 LLM, 避免 30s 超时 + 配额浪费 ===
    // 注: M3b 那边有 < WEEKLY_MIN_ITEMS 阈值检查 (3 条), M1d 这层只守 "0 条" 这个最坏情况
    if (req.items.length === 0) {
      log.warn('weekly skipped: no items', { traceId, fn: 'generateWeekly' })
      return ''
    }

    // v1.1.1 改: 拆 search + chat 两步, 取代 v1.0 单次 Ark chat (ArkCli 浏览器不可用 → 30s timeout 重试风暴)
    //   Step 1: fetchWeeklySearchContext 跑动态 query (top 5 标题 + 兜底模板)
    //           优先 Ark 豆包 web_search (真实联网), 失败 → 兜底 Minimax 搜索
    //   Step 2: chat 'weekly' 拿 items + searchContext 一起出 markdown (走 Minimax per ROUTE_TABLE)
    const searchContext = await fetchWeeklySearchContext(req.items, req.startDate, req.endDate, traceId)

    const prompt = `本周 (${req.startDate} ~ ${req.endDate}) 情报 ${req.items.length} 条:\n${req.items.map((i) => JSON.stringify(i)).join('\n')}`
    // v1.1.1 改: maxTokens 4096 → 6144 (历史: 输出常 < 800 字, 部分因 maxTokens 截断)
    //   配合 prompt 强化长度约束 (800-1500 字强制)
    const res = await chatWithRetry('weekly', {
      system: WEEKLY_PROMPT.replace('{searchContext}', searchContext),
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 6144, temperature: 0.5
    }, traceId, { timeoutMs: 90000 })
    return res.content
  })
}

/**
 * v1.1.1 重写: 拉 weekly 联网搜索 context
 * - 输入 top items + 时间范围, 动态生成 query (top 5 标题 + 兜底模板)
 * - 优先 Ark 豆包 web_search (真实 URL + citations), Ark 未配置/失败 → 兜底 Minimax
 * - 每 query 走 searchIntel (默认路由 = minimax); 单独尝试 ark.search (绕过路由, 调豆包)
 * - 整体失败 (全部抛错 / 全空) → 返 '' (markdown 段填空, 不阻塞主流程)
 * - 拼装 markdown link 列表, 按 URL 去重 (Ark + Minimax 同源结果合并)
 * - 不走 M2b llmSearchSource 的 weekly 配额 (此处是 chat 上下文, 不是 source fetch)
 */
async function fetchWeeklySearchContext(
  items: IntelItem[],
  startDate: string,
  endDate: string,
  traceId: string
): Promise<string> {
  return safeCall('M1d', 'fetchWeeklySearchContext', async () => {
    const queries = buildWeeklyQueries(items, startDate, endDate)
    const arkSearch = arkProvider?.search

    log.info('weekly search queries', {
      traceId,
      fn: 'fetchWeeklySearchContext',
      meta: { queryCount: queries.length, hasArkSearch: Boolean(arkSearch) }
    })

    // 每 query 并发跑两个 provider, 合并去重
    // 任一失败用 safeCall 兜底返 [], 不影响其他
    const perQuery = queries.map(async (q) => {
      const [arkResults, minimaxResults] = await Promise.all([
        arkSearch
          ? safeCall('M1d', 'weeklySearch.ark', () => arkSearch({ query: q, maxResults: 5 }), [])
          : Promise.resolve([] as SearchResult[]),
        safeCall('M1d', 'weeklySearch.minimax', () => searchIntel({ query: q, maxResults: 5 }), [])
      ])
      return dedupeByUrl([...arkResults, ...minimaxResults])
    })

    const all = (await Promise.all(perQuery)).flat()
    log.info('weekly search context', {
      traceId,
      fn: 'fetchWeeklySearchContext',
      meta: { queries: queries.length, results: all.length, arkEnabled: Boolean(arkSearch) }
    })
    if (all.length === 0) return ''
    // 截到 15 条避免 prompt 过长
    return all
      .slice(0, 15)
      .map((r) => `- [${r.title}](${r.url}) ${r.snippet}`)
      .join('\n')
  }, '')
}

/** 按 URL 去重, 同 URL 保留第一个 (Ark 优先, 因 URL 真实) */
function dedupeByUrl(results: SearchResult[]): SearchResult[] {
  const seen = new Set<string>()
  const out: SearchResult[] = []
  for (const r of results) {
    if (!r.url || seen.has(r.url)) continue
    seen.add(r.url)
    out.push(r)
  }
  return out
}

export async function searchIntel(req: SearchRequest): Promise<SearchResult[]> {
  const traceId = newTraceId()
  log.info('search start', { traceId, fn: 'searchIntel', meta: { query: req.query } })
  try {
    return await llm.search({ query: req.query, maxResults: req.maxResults ?? 5 })
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'TOKEN_EXPIRED') {
      log.warn('Minimax token expired, prompting re-auth', { traceId, fn: 'searchIntel' })
    }
    throw err
  }
}

// re-export 测试用 helper (spec 未要求, 但测试需要构造 raw items)
export const __test = { makeRawItem }