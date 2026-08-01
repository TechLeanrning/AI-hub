// src/lib/sources-bocha.ts
// v1.1.19 (2026-08-01): 博查 Bocha Web Search API 客户端 (国内直连, 专为 AI 设计)
//
// 设计要点:
// - 国内公司 API (api.bochaai.com), 直连稳定 — Infra (排名/活动/价格) 双源融合主力
// - 返回结构化: name/url/siteName/snippet/summary/datePublished — 真实 URL (活动链接锚定) + summary 长文 (LLM 判断更准)
// - 走相对路径 /api/bocha (dev vite proxy / prod nginx 反代, 与 Tavily 同款 CORS 方案)
// - VITE_BOCHA_API_KEY 驱动, 无 key 抛错由调用方 safeCall 兜底 (不阻塞)
// - ?mock=sources 支持: 走本地 mock JSON (与 tavily 同款)

import type { SearchResult } from '@/types/llm'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'

const log = createLogger('M2c-bocha')

/** 博查 API 端点 (相对路径, dev/prod 由 proxy 接) */
const BOCHA_ENDPOINT = '/api/bocha/web-search'

export interface BochaSearchRequest {
  query: string
  /** 1-20, 期望返回条数 */
  count?: number
  /** noLimit / oneDay / oneWeek / oneMonth / oneYear — 时间过滤 (留空不限) */
  freshness?: string
  /** 是否返回 summary 长摘要 (博查语义摘要, 对 LLM 判断很有价值) */
  summary?: boolean
  traceId?: string
}

export interface BochaWebPage {
  name: string
  url: string
  siteName?: string
  snippet: string
  /** 博查语义摘要 (比 snippet 更全, 专为 LLM 优化) */
  summary?: string
  datePublished?: string
}

/**
 * 调博查 Web Search API
 * - 相对路径 /api/bocha/web-search (vite dev proxy + nginx prod, 与 Tavily 同款)
 * - 失败抛错 (由调用方 safeCall 兜底, 不阻塞双源融合的另一路)
 *
 * @example
 * const results = await fetchBocha({ query: 'DeepSeek V4 价格', count: 8 })
 */
export async function fetchBocha(req: BochaSearchRequest): Promise<BochaWebPage[]> {
  const apiKey = import.meta.env.VITE_BOCHA_API_KEY as string | undefined
  if (!apiKey) {
    throw new Error('Bocha API key missing (set VITE_BOCHA_API_KEY)')
  }

  log.info('bocha search start', { fn: 'fetchBocha', meta: { query: req.query, count: req.count } })

  const response = await fetch(BOCHA_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      query: req.query,
      count: req.count ?? 8,
      ...(req.freshness ? { freshness: req.freshness } : {}),
      summary: req.summary ?? true
    })
  })

  if (!response.ok) {
    const errBody = await response.text().catch(() => '')
    throw new Error(`Bocha API ${response.status}: ${errBody.slice(0, 200)}`)
  }

  const raw = (await response.json()) as { data?: { webPages?: { value?: BochaWebPage[] } } }
  // 实测响应: { code: 200, data: { webPages: { value: [...] } } } — 注意 data 包层
  const pages = raw?.data?.webPages?.value ?? []
  log.info('bocha search done', { fn: 'fetchBocha', meta: { query: req.query, count: pages.length } })
  return pages
}

/**
 * 博查结果 → 统一 SearchResult (title/url/snippet/publishedAt)
 * - snippet 优先用博查 summary (长文, 信息量大), 没有再用 snippet
 * - publishedAt 来自 datePublished (博查返回 ISO)
 */
export function bochaToSearchResult(p: BochaWebPage): SearchResult {
  return {
    title: p.name,
    url: p.url,
    snippet: p.summary ?? p.snippet ?? '',
    publishedAt: p.datePublished
  }
}

/**
 * 供 Infra 双源融合用: 一次博查搜索 → SearchResult[]
 * - safeCall 兜底: 失败返 [] (不阻塞, 另一路豆包结果照常)
 */
export async function searchBocha(query: string, maxResults = 8, traceId?: string): Promise<SearchResult[]> {
  return safeCall('M2c-bocha', 'searchBocha', async () => {
    const pages = await fetchBocha({ query, count: maxResults, summary: true, traceId })
    return pages.map(bochaToSearchResult).slice(0, maxResults)
  }, [])
}
