// src/lib/llm-ark/adapters/request.ts
// M1a: ChatRequest → Ark API 请求体 (PRD §12.3, module-specs/M1a §4.1)
// Ark 网关 OpenAI 兼容, system 消息放在 messages[0]

import type { ChatRequest } from '@/types/llm'
import { ARK_DEFAULTS } from './types'

/** buildArkRequest 的输出 (含 url/body/headers, 便于 client.ts 直接 fetch) */
export interface ArkHttpRequest {
  url: string
  body: string // 已 JSON.stringify, 减少 client.ts 重复实现
  headers: Record<string, string>
}

/**
 * 把 ChatRequest 转换为 Ark API HTTP 请求
 *
 * Ark OpenAI 兼容格式:
 * - system 作为 messages[0]
 * - max_tokens 缺省 2048
 * - temperature 缺省 0.7
 * - jsonMode → response_format: { type: 'json_object' }
 *
 * @param req - 上层传入的 ChatRequest (LLMProvider.chat 入参)
 * @param defaultModel - 兜底 model (req.model 空时用); 通常来自 ArkOptions
 * @returns ArkHttpRequest (含 url / body / headers)
 */
export function buildArkRequest(req: ChatRequest, defaultModel: string): ArkHttpRequest {
  const model = req.model?.trim() ? req.model : defaultModel

  // 顺序: system → user messages → assistant messages
  const messages = [
    { role: 'system' as const, content: req.system },
    ...req.messages
  ]

  const body = {
    model,
    messages,
    max_tokens: req.maxTokens ?? 2048,
    temperature: req.temperature ?? 0.7,
    ...(req.jsonMode ? { response_format: { type: 'json_object' } } : {})
  }

  return {
    url: ARK_DEFAULTS.chatPath,
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json'
    }
  }
}
