// src/lib/web-search.ts
// v1.1.29 (2026-08-01): 独立联网搜索入口 — 博查 + Tavily 双源并行
// v1.1.45 (2026-08-09): 升级为 DeepSeek 原生搜索优先 (用户拍板, 中转站实测成功)
//
// 历史: v1.1.25 DeepSeek 迁移时搜索走 Responses API 内置 web_search 工具,
// 生产实测 126B 请求永久 pending (v1.1.28 加 reasoning none 仍挂起) → 用户拍板弃用,
// 改博查/Tavily 双源 (v1.1.29)。v1.1.38 起 tools:[{type:'web_search'}] 格式在价格市场
// 生产验证稳定; 2026-08-09 用户换中转站 (tokenrhythm.studio) 实测该格式正常且能搜国内权威源。
//
// v1.1.45 策略: DeepSeek 原生结构化搜索 (多轮搜索 + open_page 读真实内容 + 时间点指令)
// → 失败/空结果时降级博查+Tavily (保留 v1.1.29 教训的兜底, 防单点挂起拖垮全链)。
// 搜索入口签名不变 (searchWeb), 所有调用方零改动: searchIntel / fetchWeeklySearchContext /
// infra searchAll 自动升级。

import type { SearchResult } from '@/types/llm'
import { deepseekSearchResults } from './llm-deepseek'
import { searchBocha } from './sources-bocha'
import { fetchTavily } from './sources-tavily'
import { createLogger } from './debug-logger'

const log = createLogger('M2-search')

/**
 * 统一联网搜索入口: DeepSeek 原生优先 → 博查 + Tavily fallback
 * - 主路: deepseekSearchResults (tools web_search, 时间点指令, 真实 URL + 高质量摘要)
 * - 兜底: 博查 + Tavily 并行 (URL 去重, 失败隔离) — 仅 DeepSeek 失败/空结果时触发
 * - 任一路失败不影响结果返回 (safeCall 式 try/catch)
 */
export async function searchWeb(
  query: string,
  maxResults: number,
  traceId: string | undefined
): Promise<SearchResult[]> {
  // === 主路: DeepSeek 原生搜索 (v1.1.45) ===
  try {
    const dsResults = await deepseekSearchResults(query, maxResults, traceId)
    if (dsResults.length > 0) {
      log.info('searchWeb deepseek ok', {
        traceId,
        fn: 'searchWeb',
        meta: { query, ds: dsResults.length, path: 'deepseek' }
      })
      return dsResults.slice(0, maxResults)
    }
    log.warn('searchWeb deepseek empty, fallback to bocha+tavily', {
      traceId,
      fn: 'searchWeb',
      meta: { query }
    })
  } catch (err) {
    log.warn('searchWeb deepseek failed, fallback to bocha+tavily', {
      traceId,
      fn: 'searchWeb',
      meta: { query, error: String(err) }
    })
  }

  // === 兜底: 博查 + Tavily 双源并行 (v1.1.29 逻辑保留) ===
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
  log.info('searchWeb fallback done', {
    traceId,
    fn: 'searchWeb',
    meta: { query, bocha: bochaResults.length, tavily: tavilyResults.length, merged: out.length }
  })
  return out
}
