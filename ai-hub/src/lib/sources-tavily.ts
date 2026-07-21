// src/lib/sources-tavily.ts
// v2 (2026-07-21) - Tavily API 数据源 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.2.3)
//
// 设计要点:
// - Tavily 是专为 AI agent 设计的搜索 API, 返回结构化结果 (含 score 0-1)
// - 走相对路径 /api/tavily (dev vite proxy, prod nginx 反代, 见 proposal §3.3)
// - VITE_TAVILY_API_KEY 环境变量驱动, 无 key 自动 enabled: false (不抛错, 静默跳过)
// - 与豆包 web_search 职责不同 (proposal §2.2.2):
//   豆包 -> 实时事件兜底 (突发新闻/当天动态, 国内可达)
//   Tavily -> AI 友好结构化搜索 (复杂查询/学术/GitHub trending, 返回 score)
//   RSS 镜像 -> 权威官方源 (一手, 有发布时间)
// - Tavily score 直接作为 source_weight 的 dynamicScore (0-1)
// - source_type 根据 url 域名推断 (openai.com -> official, arxiv.org -> paper, ...)
// - ?mock=sources 走 tests/mocks/sources/tavily-mock.json
//
// 配额: free 1000 calls/月, 6h 一次 = 4 calls/天 = 120 calls/月, 充足
//
// 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { Source, SourceConfig } from '@/types/source'
import type { SourceType } from './source-weights'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'
import { newTraceId, withTrace } from './debug-trace'

const log = createLogger('M2c-tavily')

// === 对外接口 (proposal §2.2.3) ===

export interface TavilyResult {
  title: string
  url: string
  /** 比通用搜索的 snippet 更详细 (Tavily 提取的正文摘要) */
  content: string
  /** 0-1, Tavily 内部相关性分 (直接作为 source_weight 的 dynamicScore) */
  score: number
  published_date?: string
}

export interface TavilySearchRequest {
  query: string
  maxResults?: number
  /** search_depth: 'basic' (默认, 快) | 'advanced' (慢但质量高) */
  searchDepth?: 'basic' | 'advanced'
  traceId?: string
}

// === 对外配置 (SourceConfig, 与 M2a 同款) ===

export const tavilySourceConfig: SourceConfig = {
  id: 'tavily',
  interval: { hours: 6 }, // 6h 一次, 4 calls/天 = 120 calls/月 (free 1000 充足)
  enabled: () => Boolean(import.meta.env.VITE_TAVILY_API_KEY),
  maxItems: 8,
  mockPath: '/tests/mocks/sources/tavily-mock.json'
}

// === Tavily API 调用 ===

/** Tavily API 默认 base URL (走相对路径, dev/prod 由 proxy 接) */
const TAVILY_ENDPOINT = '/api/tavily/search'

/** 单次最多 10 条 (Tavily API 上限) */
const MAX_RESULTS_PER_CALL = 10

/**
 * 调 Tavily /search 拿结构化搜索结果
 * - 走相对路径 /api/tavily/search (dev vite proxy, prod nginx 反代)
 * - 失败抛错 (含网络/HTTP/解析), 调用方用 safeCall 兜底
 *
 * @example
 * const results = await fetchTavily({ query: 'latest AI model release', maxResults: 5 })
 * // results = [{ title, url, content, score: 0.85, published_date }]
 */
export async function fetchTavily(req: TavilySearchRequest): Promise<TavilyResult[]> {
  const traceId = req.traceId ?? newTraceId()
  return withTrace(traceId, async () => {
    const apiKey = import.meta.env.VITE_TAVILY_API_KEY as string | undefined
    if (!apiKey) {
      throw new Error('Tavily API key missing (set VITE_TAVILY_API_KEY)')
    }

    const maxResults = Math.min(req.maxResults ?? 5, MAX_RESULTS_PER_CALL)
    const searchDepth = req.searchDepth ?? 'basic'

    log.info('tavily search start', {
      traceId,
      fn: 'fetchTavily',
      meta: { query: req.query, maxResults, searchDepth }
    })

    const response = await fetch(TAVILY_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        query: req.query,
        max_results: maxResults,
        search_depth: searchDepth,
        include_answer: false,
        include_raw_content: false
      })
    })

    if (!response.ok) {
      const errBody = await response.text().catch(() => '')
      throw new Error(`Tavily API ${response.status}: ${errBody.slice(0, 200)}`)
    }

    const raw = (await response.json()) as { results?: TavilyResult[] }
    const results = Array.isArray(raw.results) ? raw.results : []

    log.info('tavily search done', {
      traceId,
      fn: 'fetchTavily',
      meta: { count: results.length, avgScore: results.length ? results.reduce((s, r) => s + r.score, 0) / results.length : 0 }
    })

    return results
  })
}

// === URL -> SourceType 推断 ===

/**
 * 根据 url 域名推断 SourceType
 * - 官方域名 (openai/anthropic/deepmind/google-ai/meta) -> official (baseWeight 10)
 * - arxiv.org -> paper (baseWeight 9)
 * - github.com / huggingface.co -> repo (baseWeight 7)
 * - 其他 -> media (baseWeight 5)
 */
export function inferSourceTypeFromUrl(url: string): SourceType {
  try {
    const host = new URL(url).hostname.toLowerCase()
    if (host.includes('openai.com') || host.includes('anthropic.com') || host.includes('deepmind.google') || host.includes('ai.google') || host.includes('meta.com') || host.includes('fb.com')) {
      return 'official'
    }
    if (host.includes('arxiv.org')) return 'paper'
    if (host.includes('github.com') || host.includes('huggingface.co') || host.includes('gitlab.com')) return 'repo'
    return 'media'
  } catch {
    return 'media' // URL 解析失败兜底
  }
}

// === TavilyResult -> RawItem 转换 ===

/**
 * TavilyResult -> RawItem (带 source_weight / source_type / vendor meta)
 * - source = 'tavily' (区别于 'llm-search')
 * - source_type 根据 url 推断 (official/paper/repo/media)
 * - source_weight = Tavily score (0-1, 后续 source-weights.computeSourceWeight 用)
 * - vendor 根据 url 推断 (openai/anthropic/arxiv/...)
 */
function tavilyResultToRawItem(r: TavilyResult, query: string, index: number): RawItem {
  const sourceType = inferSourceTypeFromUrl(r.url)
  // 从 url 推断 vendor (用于 entity_extract 锚点)
  const vendor = inferVendorFromUrl(r.url)

  return {
    source: 'tavily',
    external_id: `tavily-${Date.now()}-${index}`,
    title: r.title,
    url: r.url,
    snippet: r.content,
    published_at: r.published_date ?? new Date().toISOString(),
    meta: {
      query,
      source_template: 'tavily-search',
      source_weight: r.score,
      source_type: sourceType,
      vendor,
      tavily_score: r.score
    }
  }
}

/** 从 url 推断 vendor (用于 entity_extract 锚点) */
function inferVendorFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase()
    if (host.includes('openai.com')) return 'openai'
    if (host.includes('anthropic.com')) return 'anthropic'
    if (host.includes('deepmind.google')) return 'deepmind'
    if (host.includes('ai.google')) return 'google'
    if (host.includes('meta.com') || host.includes('fb.com')) return 'meta'
    if (host.includes('arxiv.org')) return 'arxiv'
    if (host.includes('github.com')) return 'github'
    if (host.includes('huggingface.co')) return 'huggingface'
    if (host.includes('leiphone.com')) return 'leiphone'
    if (host.includes('36kr.com')) return '36kr'
    if (host.includes('oschina.net')) return 'oschina'
    return host.split('.')[0] || 'unknown'
  } catch {
    return 'unknown'
  }
}

// === Tavily 默认 query 列表 ===
// proposal §2.2.2: Tavily 职责 = AI 友好结构化搜索 (复杂查询/学术/GitHub trending)
// 不用 4 个 site 限定窄模板 (那些给豆包用), Tavily 自己会 rank

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']

function currentMonthEn(): string {
  const now = new Date()
  return `${now.getFullYear()} ${EN_MONTHS[now.getMonth()]}`
}

/** Tavily 默认跑 2 个 query (产品发布 + 学术), 每个 maxResults = maxItems/2 */
const DEFAULT_TAVILY_QUERIES = (): string[] => [
  `latest AI LLM model release announcement ${currentMonthEn()}`,
  `AI research paper breakthrough ${currentMonthEn()}`
]

// === Mock loader (?mock=sources) ===

async function loadMockData(): Promise<RawItem[]> {
  const res = await fetch(tavilySourceConfig.mockPath!)
  if (!res.ok) throw new Error(`tavily mock fetch ${res.status}`)
  const data = (await res.json()) as { items: RawItem[] }
  return data.items
}

// === 默认 Source 实例 ===

/**
 * Tavily Source: 跑 2 个 query (产品发布 + 学术), Promise.allSettled 并行
 * - 无 API key -> enabled: false, fetch 返 []
 * - 单 query 失败不影响另一个
 * - 配额: 2 calls/fetch × 4 fetch/天 = 8 calls/天 = 240 calls/月 (free 1000 充足)
 */
export const tavilySource: Source = {
  id: 'tavily',
  async fetch(since: Date): Promise<RawItem[]> {
    void since // Tavily 不支持 since 过滤, 靠 published_date 后续过滤
    log.info('tavily fetch start', { fn: 'fetch', meta: { since: since.toISOString() } })

    // mock 优先
    if (getDebugFlags().mocks.sources) {
      log.info('tavily mock mode', { fn: 'fetch' })
      return safeCall('M2c-tavily', 'fetch-mock', () => loadMockData(), [])
    }

    // 无 API key 静默返空 (enabled: false 的兜底)
    if (!tavilySourceConfig.enabled()) {
      log.info('tavily disabled (no API key)', { fn: 'fetch' })
      return []
    }

    const traceId = newTraceId()
    const queries = DEFAULT_TAVILY_QUERIES()
    const perQueryMax = Math.ceil(tavilySourceConfig.maxItems / queries.length) // 8/2 = 4

    const settled = await Promise.allSettled(
      queries.map((query) => fetchTavily({ query, maxResults: perQueryMax, traceId }))
    )

    const out: RawItem[] = []
    for (let i = 0; i < settled.length; i++) {
      const r = settled[i]!
      if (r.status === 'fulfilled') {
        const query = queries[i]!
        const items = r.value.map((tr, idx) => tavilyResultToRawItem(tr, query, idx))
        out.push(...items)
      } else {
        log.warn(`tavily query ${i} failed`, {
          fn: 'fetch',
          meta: { error: r.reason instanceof Error ? r.reason.message : String(r.reason) }
        })
      }
    }

    // 截断到 maxItems (防超)
    return out.slice(0, tavilySourceConfig.maxItems)
  }
}
