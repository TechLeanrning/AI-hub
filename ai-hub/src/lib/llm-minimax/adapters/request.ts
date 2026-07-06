// src/lib/llm-minimax/adapters/request.ts
// M1b: ChatRequest → Minimax API 请求体 (PRD §12.3, module-specs/M1b §4.1)
// Minimax Messages 风格: messages[{role, name, content}]

import type { ChatRequest } from '@/types/llm'
import { MINIMAX_DEFAULTS } from './types'

/** buildMinimaxRequest 输出 (含 url/body/headers, 便于 client.ts 直接 fetch) */
export interface MinimaxHttpRequest {
  url: string
  body: string // 已 JSON.stringify, 减少 client.ts 重复
  headers: Record<string, string>
}

/**
 * 把 ChatRequest 转换为 Minimax HTTP 请求
 *
 * Minimax Messages 风格:
 * - system 作为 messages[0] (name='system')
 * - user / assistant 同样带 name 字段 (与 role 同值)
 * - max_tokens 缺省 4096 (Minimax 强项长上下文)
 * - temperature 缺省 0.7
 * - jsonMode → response_format: { type: 'json_object' }
 *
 * @param req - ChatRequest
 * @param defaultModel - 兜底 model (req.model 空时用)
 * @param maxTokensDefault - 缺省 maxTokens (从 MinimaxOptions 传入)
 */
export function buildMinimaxRequest(
  req: ChatRequest,
  defaultModel: string,
  maxTokensDefault: number
): MinimaxHttpRequest {
  const model = req.model?.trim() ? req.model : defaultModel

  const messages = [
    { role: 'system' as const, name: 'system', content: req.system },
    ...req.messages.map((m) => ({ role: m.role, name: m.role, content: m.content }))
  ]

  const body = {
    model,
    messages,
    max_tokens: req.maxTokens ?? maxTokensDefault,
    temperature: req.temperature ?? 0.7,
    ...(req.jsonMode ? { response_format: { type: 'json_object' } } : {})
  }

  return {
    url: MINIMAX_DEFAULTS.chatPath,
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' }
  }
}
