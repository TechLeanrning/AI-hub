// src/lib/llm-ark/adapters/search.ts
// v1.1.1 新增: 火山方舟豆包 web 搜索 (真实联网)
// 对比 Minimax 的 LLM 幻觉 "search" (adapters/search.ts), 这里走真实联网
//
// API shape (用户 2026-07-13 提供):
//   POST https://open.feedcoopapi.com/search_api/web_search
//   Headers: Authorization: Bearer ${arkApiKey}
//            Content-Type: application/json
//   Body: {
//     Query: string,
//     SearchType: 'web',
//     Count: number,
//     Filter: { NeedContent, NeedUrl, Sites, BlockHosts, AuthInfoLevel },
//     NeedSummary: boolean,
//     TimeRange: string,
//     QueryControl: { QueryRewrite: boolean }
//   }
//
// Response (假设, 待实测后可能调整):
//   { results: [{ title, url, content/snippet, summary }] }
//   兜底路径: data.results / data.data.results / 顶层 results
//
// ⚠️ 真实字段名以实际接口为准. 已加 type guard 兜底, 字段缺失返 []

import type { SearchResult } from '@/types/llm'
import type { Logger } from '@/lib/debug-logger'

/** web search 调用的内部契约 (由 client.ts 提供 fetch + auth, 闭包持有 host + path) */
export interface ArkSearchInvoker {
  (query: string, count: number, timeoutMs: number): Promise<unknown> // raw JSON response
}

/**
 * 构造豆包 web search 请求体
 * @param query - 用户 query
 * @param count - 期望返回条数 (1-50, 上限 50)
 */
export function buildArkSearchBody(query: string, count: number): unknown {
  return {
    Query: query,
    SearchType: 'web',
    Count: count,
    Filter: {
      NeedContent: true,
      NeedUrl: true,         // 我们需要 URL 来生成 markdown link
      Sites: '',
      BlockHosts: '',
      AuthInfoLevel: 0
    },
    NeedSummary: true,
    TimeRange: '',
    QueryControl: {
      QueryRewrite: false    // 保持用户原 query, 不让 API 自动改写
    }
  }
}

/**
 * type guard: 校验条目是不是合规 SearchResult
 * 需要 title + url + 任意 snippet 类字段 (content / snippet / summary)
 * @internal
 */
function isSearchResultLike(item: unknown): item is SearchResult {
  if (item === null || typeof item !== 'object') return false
  const obj = item as Record<string, unknown>
  if (typeof obj['title'] !== 'string' || typeof obj['url'] !== 'string') return false
  // snippet 类字段: 兼容 content / snippet / summary / description
  const snippet =
    obj['snippet'] ?? obj['content'] ?? obj['summary'] ?? obj['description']
  return typeof snippet === 'string'
}

/**
 * 抠 snippet 字段 (兼容多种命名)
 * @internal
 */
function pickSnippet(item: Record<string, unknown>): string {
  return (
    (typeof item['snippet'] === 'string' ? item['snippet'] : null) ??
    (typeof item['content'] === 'string' ? item['content'] : null) ??
    (typeof item['summary'] === 'string' ? item['summary'] : null) ??
    (typeof item['description'] === 'string' ? item['description'] : null) ??
    ''
  )
}

/**
 * 从 web search 响应中抠出 results 数组 (兼容多种返回结构)
 * - 路径 1: { results: [...] }
 * - 路径 2: { data: { results: [...] } }
 * - 路径 3: { data: { data: { results: [...] } } }
 */
function extractResults(raw: unknown): SearchResult[] {
  if (raw === null || typeof raw !== 'object') return []
  const root = raw as Record<string, unknown>

  // 路径 1: 顶层 results
  if (Array.isArray(root['results'])) {
    return (root['results'] as unknown[])
      .filter(isSearchResultLike)
      .map((r) => ({ title: r.title, url: r.url, snippet: pickSnippet(r as Record<string, unknown>) }))
      .slice(0, 50)
  }

  // 路径 2: data.results
  const data = root['data']
  if (data !== null && typeof data === 'object') {
    const dataObj = data as Record<string, unknown>
    if (Array.isArray(dataObj['results'])) {
      return (dataObj['results'] as unknown[])
        .filter(isSearchResultLike)
        .map((r) => ({ title: r.title, url: r.url, snippet: pickSnippet(r as Record<string, unknown>) }))
        .slice(0, 50)
    }
    // 路径 3: data.data.results
    const data2 = dataObj['data']
    if (data2 !== null && typeof data2 === 'object') {
      const data2Obj = data2 as Record<string, unknown>
      if (Array.isArray(data2Obj['results'])) {
        return (data2Obj['results'] as unknown[])
          .filter(isSearchResultLike)
          .map((r) => ({ title: r.title, url: r.url, snippet: pickSnippet(r as Record<string, unknown>) }))
          .slice(0, 50)
      }
    }
  }

  return []
}

/**
 * 通过豆包 web search 端点执行真实联网搜索
 *
 * @param query - 搜索 query (用户原始问题或动态生成的 query)
 * @param count - 期望返回条数
 * @param invoker - 由 client.ts 注入的 fetch 实现 (含 auth 闭包)
 * @param logger - 失败兜底日志
 * @returns SearchResult[] — 真实 URL + 标题 + 摘要
 */
export async function searchWithArk(
  query: string,
  count: number,
  invoker: ArkSearchInvoker,
  logger: Logger
): Promise<SearchResult[]> {
  const trimmed = query.trim()
  if (!trimmed) return []

  let raw: unknown
  try {
    raw = await invoker(trimmed, count, 30000)
  } catch (err) {
    logger.warn('Ark web search call failed', {
      fn: 'searchWithArk',
      meta: { error: err instanceof Error ? err.message : String(err) }
    })
    return []
  }

  const results = extractResults(raw)
  if (results.length === 0) {
    logger.warn('Ark web search returned 0 results', {
      fn: 'searchWithArk',
      meta: { query: trimmed.slice(0, 80) }
    })
  }
  return results
}