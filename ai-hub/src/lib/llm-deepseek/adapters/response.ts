// src/lib/llm-deepseek/adapters/response.ts
// v1.1.25: Responses API 响应解析
// - chat: 提取 output 中 message item 的 output_text (拼接多段)
// - search: 提取 output 中 web_search_call item 的 results (防御多字段)

import type { ChatResponse, SearchResult } from '@/types/llm'
import { DeepSeekError } from './types'

/** Responses API 响应 (OpenAI 兼容子集) */
export interface DeepSeekResponsesResponse {
  id?: string
  status?: string
  output?: Array<DeepSeekOutputItem>
  usage?: {
    input_tokens?: number
    output_tokens?: number
    input_tokens_details?: { cached_tokens?: number }
    output_tokens_details?: { reasoning_tokens?: number }
  }
}

interface DeepSeekOutputItem {
  type?: string
  role?: string
  content?: Array<{ type?: string; text?: string; output_text?: string }>
  /** web_search_call item */
  status?: string
  results?: Array<Record<string, unknown>>
}

/** 错误响应体 (HTTP 非 2xx 时) */
export interface DeepSeekErrorBody {
  error?: { message?: string; type?: string; code?: string }
}

/** 提取 chat 文本: 所有 message 类型 item 的 output_text 拼接 */
function extractOutputText(output: DeepSeekOutputItem[] | undefined): string {
  if (!output || output.length === 0) return ''
  const texts: string[] = []
  for (const item of output) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const c of item.content) {
        const t = c.text ?? c.output_text ?? ''
        if (t) texts.push(t)
      }
    }
  }
  return texts.join('')
}

/**
 * 解析 chat 响应
 * @throws DeepSeekError('SERVER') 响应结构异常 (output 缺失) — 生产实测 2026-08-01 偶发
 *   API 返回 2xx 但 body 无 output (瞬时异常), 标 SERVER 让上层 chatWithRetry 重试
 *   (旧标 PARSE 不重试 → 丢整批 5 条)
 */
export function parseDeepSeekResponsesResponse(
  raw: unknown,
  traceId: string | undefined
): ChatResponse {
  const body = raw as DeepSeekResponsesResponse | null
  if (!body || !Array.isArray(body.output)) {
    throw new DeepSeekError('SERVER', 'DeepSeek responses: missing output array (retryable)', undefined, undefined, traceId)
  }
  const content = extractOutputText(body.output)
  return {
    content,
    usage: {
      input: body.usage?.input_tokens ?? 0,
      output: body.usage?.output_tokens ?? 0
    },
    raw: body
  }
}

/**
 * 提取搜索结果 (web_search_call item 的 results)
 * - 防御解析: title/url 必取; snippet 尝试 content/snippet/summary/description 字段
 * - DeepSeek 官方未给 results 完整字段示例, 多字段兜底 + 生产实测后校准
 */
export function extractWebSearchResults(output: DeepSeekOutputItem[] | undefined): SearchResult[] {
  if (!output) return []
  const out: SearchResult[] = []
  for (const item of output) {
    if (item.type !== 'web_search_call' || !Array.isArray(item.results)) continue
    for (const r of item.results) {
      const title = String(r.title ?? '').trim()
      const url = String(r.url ?? '').trim()
      if (!title || !url) continue
      const snippet = String(
        r.snippet ?? r.content ?? r.summary ?? r.description ?? ''
      ).trim()
      const publishedAtRaw = String(r.date_published ?? r.publishedAt ?? '').trim()
      out.push({
        title,
        url,
        snippet: snippet.slice(0, 500),
        publishedAt: publishedAtRaw || undefined
      })
    }
  }
  return out
}
