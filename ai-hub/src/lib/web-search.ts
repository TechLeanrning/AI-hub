// src/lib/web-search.ts
// v1.1.29 (2026-08-01): 独立联网搜索入口 — 博查 + Tavily 双源并行
//
// 背景: v1.1.25 DeepSeek 迁移时搜索走 Responses API 内置 web_search 工具,
// 生产实测 126B 请求永久 pending (v1.1.28 加 reasoning none 仍挂起) → 用户拍板弃用。
// 博查/Tavily 生产日志证明稳定 (M2c-bocha/M2c-tavily 正常), 双源并行 + URL 去重 + 失败隔离。
//
// 搜索链路从 LLM provider (deepseek) 解耦: fetchWeeklySearchContext / searchIntel /
// sources-ranking-llm searchAll 全部改走本入口。

import type { SearchResult } from '@/types/llm'
import { searchBocha } from './sources-bocha'
import { fetchTavily } from './sources-tavily'
import { createLogger } from './debug-logger'

const log = createLogger('M2-search')

/**
 * 双源联网搜索 (博查 + Tavily 并行, URL 去重, 失败隔离)
 * - 顺序: 博查 → Tavily (信息量降序, 与 searchAll 旧合并策略一致)
 * - 任一路失败不影响另一路 (safeCall 式 try/catch)
 * - 返回去重后前 maxResults 条
 */
export async function searchWeb(
  query: string,
  maxResults: number,
  traceId: string | undefined
): Promise<SearchResult[]> {
  const [bochaResults, tavilyResults] = await Promise.all([
    (async (): Promise<SearchResult[]> => {
      try {
        return await searchBocha(query, maxResults, traceId)
      } catch (err) {
        log.warn('searchWeb bocha failed', {
          traceId,
          fn: 'searchWeb',
          meta: { query, error: String(err) }
        })
        return []
      }
    })(),
    (async (): Promise<SearchResult[]> => {
      try {
        const pages = await fetchTavily({ query, maxResults, traceId })
        return pages.map((p) => ({
          title: p.title,
          url: p.url,
          snippet: p.content ?? '',
          publishedAt: p.published_date
        }))
      } catch (err) {
        log.warn('searchWeb tavily failed', {
          traceId,
          fn: 'searchWeb',
          meta: { query, error: String(err) }
        })
        return []
      }
    })()
  ])

  // URL 去重 (host+path 规范化)
  const seen = new Set<string>()
  const merged: SearchResult[] = []
  for (const r of [...bochaResults, ...tavilyResults]) {
    try {
      const u = new URL(r.url)
      const key = `${u.host}${u.pathname}`.toLowerCase().replace(/\/$/, '')
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(r)
    } catch {
      merged.push(r)
    }
  }
  const out = merged.slice(0, maxResults)
  log.info('searchWeb done', {
    traceId,
    fn: 'searchWeb',
    meta: { query, bocha: bochaResults.length, tavily: tavilyResults.length, merged: out.length }
  })
  return out
}
