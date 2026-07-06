// src/lib/llm-ark/adapters/response.ts
// M1a: Ark 响应 JSON → ChatResponse (module-specs/M1a §4.2)
// 使用 unknown + type guard, 不用 any

import type { ChatResponse } from '@/types/llm'
import { ArkError } from './types'

/** Ark Chat Completions 响应 (部分字段, 仅解析所需) */
interface ArkChoice {
  message?: { content?: unknown }
  index?: number
  finish_reason?: string
}
interface ArkUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
}
interface ArkChatResponse {
  id?: string
  model?: string
  choices?: ArkChoice[]
  usage?: ArkUsage
  // 其他字段 (created / object / ...) 不解析, 通过 raw 透传给上层
  [k: string]: unknown
}

/**
 * 类型守卫: 判断是否 Ark 响应结构
 * @internal
 */
function isArkChatResponse(raw: unknown): raw is ArkChatResponse {
  if (raw === null || typeof raw !== 'object') return false
  const obj = raw as Record<string, unknown>
  // Ark 错误响应: { error: { code, message } }
  if ('error' in obj && typeof obj['error'] === 'object') return false
  return Array.isArray(obj['choices'])
}

/**
 * 把 Ark API 响应解析为 ChatResponse
 *
 * 异常处理:
 * - 非对象响应 → PARSE
 * - 含 error 字段 → 抛 PARSE (上层 errors.ts 应已拦截)
 * - 无 choices → PARSE
 * - content 缺失/非 string → 默认空串 (Ark 偶发空内容, 不应阻塞)
 *
 * @param raw - Ark API 返回的 JSON (已 JSON.parse)
 * @param traceId - 可选, 用于错误日志串联
 */
export function parseArkResponse(raw: unknown, traceId?: string): ChatResponse {
  if (!isArkChatResponse(raw)) {
    throw new ArkError('PARSE', 'invalid or missing Ark chat response shape', undefined, undefined, traceId)
  }

  const choice = raw.choices?.[0]
  if (!choice) {
    throw new ArkError('PARSE', 'no choices in Ark response', undefined, undefined, traceId)
  }

  const rawContent = choice.message?.content
  const content = typeof rawContent === 'string' ? rawContent : ''

  let usage: ChatResponse['usage']
  if (raw.usage) {
    const input = typeof raw.usage.prompt_tokens === 'number' ? raw.usage.prompt_tokens : 0
    const output = typeof raw.usage.completion_tokens === 'number' ? raw.usage.completion_tokens : 0
    if (input > 0 || output > 0) {
      usage = { input, output }
    }
  }

  return {
    content,
    usage,
    raw
  }
}
