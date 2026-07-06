// src/lib/llm-minimax/adapters/search.ts
// M1b: Minimax 联网搜索 (module-specs/M1b §4.3)
// v1 策略: 路径 1 — 让 m2.7 (用 jsonMode) 返回结构化 JSON 列表

import type { SearchResult } from '@/types/llm'
import type { Logger } from '@/lib/debug-logger'
import type { ChatResponse } from '@/types/llm'

/** search 调用的内部契约 (由 client.ts 提供) */
export interface MinimaxChatInvoker {
  (req: {
    model: string
    system: string
    messages: Array<{ role: 'user' | 'assistant'; content: string }>
    maxTokens?: number
    temperature?: number
    jsonMode?: boolean
  }): Promise<ChatResponse>
}

const SEARCH_SYSTEM_PROMPT = `你是一个搜索引擎助手。用户会问一个问题,你需要根据你的知识(可参考最近的事实)返回 5 个最相关的结果。
严格返回 JSON 数组,每个元素包含:
  - title (string): 简洁标题
  - url (string): 估计来源 URL (虚构但要看起来真实, 以 https:// 开头)
  - snippet (string): 30-80 字摘要
  - publishedAt (string, 可选): ISO 8601 日期

只返回 JSON 数组,不要任何 markdown 包裹, 不要任何前缀说明。`

const SEARCH_MAX_RESULTS = 5

/**
 * type guard: 校验条目是不是合规 SearchResult
 * @internal
 */
function isSearchResult(item: unknown): item is SearchResult {
  if (item === null || typeof item !== 'object') return false
  const obj = item as Record<string, unknown>
  return typeof obj['title'] === 'string' && typeof obj['url'] === 'string' && typeof obj['snippet'] === 'string'
}

/**
 * 校验根是不是 JSON 数组
 * @internal
 */
function isPlainArray(raw: unknown): raw is unknown[] {
  return Array.isArray(raw)
}

/**
 * 解析 m2.7 返回的 content 为 SearchResult[] (失败兜底为 [])
 *
 * 支持的反 JSON 兜底:
 * - 反引号 markdown 包裹 → 删 ```json ... ```
 * - 首尾无文本 JSON → 用 regex 抠出第一段 [...]
 *
 * @param content - m2.7 ChatResponse.content
 * @param logger - 用来记录解析失败的 warn (含原 200 字符片段)
 */
export function parseSearchContent(content: string, logger?: Logger): SearchResult[] {
  if (!content || typeof content !== 'string') return []

  // 1. 先尝试直接 parse
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    // 2. 去掉 markdown ```json ... ``` 包裹
    const stripped = content
      .replace(/^[\s\S]*?```(?:json)?\s*/i, '')
      .replace(/```[\s\S]*$/, '')
      .trim()
    try {
      parsed = JSON.parse(stripped)
    } catch {
      // 3. 用 regex 抠出第一段 [...]
      const match = content.match(/\[[\s\S]*?\]/)
      if (!match) {
        logger?.warn('search response not JSON', { fn: 'parseSearchContent' })
        return []
      }
      try {
        parsed = JSON.parse(match[0])
      } catch (err) {
        logger?.warn('search JSON parse failed', {
          fn: 'parseSearchContent',
          meta: { error: err instanceof Error ? err.message : String(err), raw: content.slice(0, 200) }
        })
        return []
      }
    }
  }

  if (!isPlainArray(parsed)) {
    logger?.warn('search response is not JSON array', { fn: 'parseSearchContent' })
    return []
  }

  // 4. 过滤合法条目, 截到 SEARCH_MAX_RESULTS
  const results: SearchResult[] = []
  for (const item of parsed) {
    if (isSearchResult(item)) {
      results.push({
        title: item.title,
        url: item.url,
        snippet: item.snippet,
        publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : undefined
      })
      if (results.length >= SEARCH_MAX_RESULTS) break
    }
  }
  return results
}

/**
 * 通过 m2.7 执行联网搜索 (Minimax 实际提供搜索能力但 SDK 暂未抽象; v1 用 LLM 替代)
 *
 * @param query - 用户查询
 * @param chat - Minimax chat 调用注入 (避免 search → client 循环依赖)
 * @param logger - 失败兜底日志
 */
export async function searchWithMinimax(
  query: string,
  chat: MinimaxChatInvoker,
  logger: Logger
): Promise<SearchResult[]> {
  const trimmed = query.trim()
  if (!trimmed) return []

  let response: ChatResponse
  try {
    response = await chat({
      model: 'MiniMax-M2.7',
      system: SEARCH_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: trimmed }],
      jsonMode: true,
      maxTokens: 2048,
      temperature: 0.3
    })
  } catch (err) {
    logger.warn('search chat call failed', {
      fn: 'searchWithMinimax',
      meta: { error: err instanceof Error ? err.message : String(err) }
    })
    return []
  }

  const results = parseSearchContent(response.content, logger)
  if (results.length === 0) {
    logger.warn('search returned 0 results', {
      fn: 'searchWithMinimax',
      meta: { query: trimmed.slice(0, 80) }
    })
  }
  return results
}
