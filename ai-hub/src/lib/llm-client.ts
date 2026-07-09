// src/lib/llm-client.ts
// M1d: LLM 统一入口 + 自动重试 (PRD v1.4 §7.3 §10.5, module-specs/M1d)
// 单文件策略层: classifyIntel / generateWeekly / searchIntel + chatWithRetry + parseJSON
// 不引入新依赖 (M0 锁包); pLimit-style 并发限流手写 (~25 行)

import type { ChatResponse, LLMTask, SearchRequest, SearchResult } from '@/types/llm'
import type { IntelItem, RawItem } from '@/types/intel'
import { llm } from './llm-router'
import { createLogger } from './debug-logger'
import { newTraceId, withTrace } from './debug-trace'

const log = createLogger('M1d')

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

// === 内部: 重试 + JSON + 并发 ===

const RETRYABLE = new Set(['RATE_LIMIT', 'SERVER', 'NETWORK'])
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

interface ProviderError { code?: string; retryAfter?: number }
function isRetryable(err: unknown): { retryable: boolean; retryAfter?: number } {
  if (typeof err !== 'object' || err === null) return { retryable: false }
  const e = err as ProviderError
  return e.code && RETRYABLE.has(e.code)
    ? { retryable: true, retryAfter: e.retryAfter }
    : { retryable: false }
}

async function chatWithRetry(
  task: LLMTask,
  req: Parameters<typeof llm.chat>[1],
  traceId: string,
  maxRetries = 2
): Promise<ChatResponse> {
  let lastErr: unknown
  for (let i = 0; i <= maxRetries; i++) {
    try {
      return await llm.chat(task, req)
    } catch (err) {
      lastErr = err
      const { retryable, retryAfter } = isRetryable(err)
      if (!retryable || i === maxRetries) throw err
      const waitSec = retryAfter ?? Math.pow(2, i)
      log.warn(`retry ${i + 1}/${maxRetries}`, { traceId, fn: 'chatWithRetry', meta: { task, code: (err as ProviderError).code, waitSec } })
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
export const SCORE_PROMPT = '你是 AI 情报评分助手。对已分类的输入返回 JSON: { impact_area: ["model"|"tool"|"cost"|"ecosystem"][], time_sensitivity: "short"|"medium"|"long", score: 0-10, why_it_matters: "≤100字" }。只返回 JSON。'
const WEEKLY_PROMPT = '你是 AI 行业周报编辑。基于本周情报生成 800-1500 字 markdown, 含: 本周要点 Top 5 / 趋势分析 / 值得关注的下周。直接输出 markdown, 不用 ``` 包裹。'

interface SummaryResult { category: IntelItem['category']; summary: string }
interface ScoreResult {
  impact_area: IntelItem['impact_area']
  time_sensitivity: IntelItem['time_sensitivity']
  score: number
  why_it_matters: string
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
      intelItems.push({
        ...raw, id: `intel-${now}-${i}`,
        category: s.category, summary: s.summary, why_it_matters: sc.why_it_matters,
        impact_area: sc.impact_area, time_sensitivity: sc.time_sensitivity, score: sc.score,
        fetched_at: now, ai_processed_at: now
      })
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
    const prompt = `本周 (${req.startDate} ~ ${req.endDate}) 情报 ${req.items.length} 条:\n${req.items.map((i) => JSON.stringify(i)).join('\n')}`
    const res = await chatWithRetry('weekly', {
      system: WEEKLY_PROMPT, messages: [{ role: 'user', content: prompt }],
      maxTokens: 4096, temperature: 0.5
    }, traceId)
    return res.content
  })
}

export async function searchIntel(req: SearchRequest): Promise<SearchResult[]> {
  const traceId = newTraceId()
  log.info('search start', { traceId, fn: 'searchIntel', meta: { query: req.query } })
  try {
    return await llm.search({ query: req.query, maxResults: req.maxResults ?? 5 })
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as ProviderError).code === 'TOKEN_EXPIRED') {
      log.warn('Minimax token expired, prompting re-auth', { traceId, fn: 'searchIntel' })
    }
    throw err
  }
}

// re-export 测试用 helper (spec 未要求, 但测试需要构造 raw items)
export const __test = { makeRawItem }