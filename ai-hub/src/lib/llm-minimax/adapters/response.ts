// src/lib/llm-minimax/adapters/response.ts
// M1b: Minimax 响应 JSON → ChatResponse (module-specs/M1b §4.2)
// 关键差异: Minimax 的 message 可能含 'thinking' 字段 (reasoning 模型), 必须 strip

import type { ChatResponse } from '@/types/llm'
import { MinimaxError } from './types'

interface MinimaxChoice {
  message?: {
    role?: string
    name?: string
    content?: unknown
    /** m2.7 reasoning 模型会返回思考过程, JSON 解析时是噪声 */
    thinking?: unknown
  }
  index?: number
  finish_reason?: string
}

interface MinimaxUsage {
  input_tokens?: number
  output_tokens?: number
  total_tokens?: number
}

interface MinimaxChatResponse {
  id?: string
  model?: string
  type?: string // 'chat' | 'error' | ...
  choices?: MinimaxChoice[]
  usage?: MinimaxUsage
  base_resp?: { status_code?: number; status_msg?: string }
  [k: string]: unknown
}

/**
 * type guard: 判断合法 Minimax 聊天响应
 * @internal
 */
function isMinimaxChatResponse(raw: unknown): raw is MinimaxChatResponse {
  if (raw === null || typeof raw !== 'object') return false
  const obj = raw as Record<string, unknown>
  // 错误响应形如 { type: 'error', error: {...} }
  if (obj['type'] === 'error') return false
  if ('error' in obj && typeof obj['error'] === 'object') return false
  return Array.isArray(obj['choices'])
}

/**
 * 把 Minimax API 响应解析为 ChatResponse
 *
 * 差异 (vs M1a/Ark):
 * - base_resp.status_code !== 0 (Minimax 用 0 表示成功, 非数字 status code)
 * - message.thinking 必须丢弃 (用户看的是 content, 不是推理过程)
 *
 * @param raw - Minimax API 返回的 JSON (已 JSON.parse)
 * @param traceId - 可选, 用于错误日志串联
 */
export function parseMinimaxResponse(raw: unknown, traceId?: string): ChatResponse {
  if (!isMinimaxChatResponse(raw)) {
    throw new MinimaxError(
      'PARSE',
      'invalid or missing Minimax chat response shape',
      undefined,
      undefined,
      traceId
    )
  }

  // base_resp 软错误 (HTTP 200 + status_code 非 0)
  const baseResp = raw.base_resp
  if (baseResp && typeof baseResp.status_code === 'number' && baseResp.status_code !== 0) {
    throw new MinimaxError(
      'SERVER',
      `Minimax base_resp error: ${baseResp.status_msg ?? 'unknown'} (code=${baseResp.status_code})`,
      undefined,
      undefined,
      traceId
    )
  }

  const choice = raw.choices?.[0]
  if (!choice) {
    throw new MinimaxError('PARSE', 'no choices in Minimax response', undefined, undefined, traceId)
  }

  // 取 content, 缺/非 string → 空串 (跟 Ark 处理一致)
  const rawContent = choice.message?.content
  const content = typeof rawContent === 'string' ? rawContent : ''

  let usage: ChatResponse['usage']
  if (raw.usage) {
    const input = typeof raw.usage.input_tokens === 'number' ? raw.usage.input_tokens : 0
    const output = typeof raw.usage.output_tokens === 'number' ? raw.usage.output_tokens : 0
    if (input > 0 || output > 0) {
      usage = { input, output }
    }
  }

  // raw 透传上层 (调用方可读 .thinking 等额外字段作调试)
  return {
    content,
    usage,
    raw
  }
}

/**
 * 导出 helper: 显式 strip thinking 字段 (M3 parser 在需要详细解析 reasoning 时调用)
 *
 * @param raw - Minimax 原始响应
 * @returns 移除 message.thinking 后的浅拷贝
 */
export function stripThinkingField(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw
  const obj = raw as Record<string, unknown>
  if (!Array.isArray(obj['choices'])) return raw
  return {
    ...obj,
    choices: (obj['choices'] as MinimaxChoice[]).map((c) => {
      if (!c.message) return c
      // 删除 thinking 字段 (避免影响后续 JSON 解析)
      const rest: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(c.message)) {
        if (k !== 'thinking') rest[k] = v
      }
      return { ...c, message: rest as MinimaxChoice['message'] }
    })
  }
}
