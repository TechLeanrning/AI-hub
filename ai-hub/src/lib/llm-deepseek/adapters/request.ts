// src/lib/llm-deepseek/adapters/request.ts
// v1.1.25: Responses API 请求体构造
// - chat: POST /v1/responses { model, instructions, input, max_output_tokens, temperature }
// - search: 显式 web_search_call input item (无状态搜索, max_output_tokens 最小化)

import type { ChatRequest } from '@/types/llm'

/** Responses API chat 请求体 */
export interface DeepSeekResponsesBody {
  model: string
  /** system prompt → Responses API instructions 字段 */
  instructions?: string
  /** [{role:'user'|'assistant', content}] 简写 input items */
  input: Array<{ role: 'user' | 'assistant'; content: string }>
  max_output_tokens?: number
  temperature?: number
  /** v1.1.30: JSON 强制输出 (OpenAI Responses 风格, DeepSeek 实测支持) — jsonMode=true 时启用 */
  text?: { format: { type: 'json_object' } }
  /** v1.1.30: thinking 控制 (方案 C) — 传 {effort:'none'} 关闭 thinking; 不传保留默认 */
  reasoning?: { effort: 'none' | 'low' | 'medium' | 'high' }
  /** v1.1.43: SSE 流式输出 — stream:true 时服务端逐 token 推事件, 客户端边收边回调 */
  stream?: boolean
}

/**
 * 构造 chat 请求体 (Responses API)
 * - ChatRequest.system → instructions
 * - ChatRequest.messages → input (user/assistant 原样透传)
 * - maxTokens/temperature 透传 (Responses API 同名参数)
 * - jsonMode → text.format = {type:'json_object'} (v1.1.30 实测支持; prompt 均含 "JSON" 字样满足要求)
 * - reasoning → 透传 (v1.1.30 方案 C: JSON 任务关 thinking, weekly 保留)
 */
export function buildDeepSeekResponsesRequest(
  req: ChatRequest,
  defaultModel: string
): DeepSeekResponsesBody {
  const body: DeepSeekResponsesBody = {
    model: req.model || defaultModel,
    input: req.messages.map((m) => ({ role: m.role, content: m.content }))
  }
  if (req.system) body.instructions = req.system
  if (req.maxTokens) body.max_output_tokens = req.maxTokens
  if (req.temperature !== undefined) body.temperature = req.temperature
  if (req.jsonMode) body.text = { format: { type: 'json_object' } }
  if (req.reasoning) body.reasoning = req.reasoning
  return body
}

/** 显式 web_search_call 搜索请求体 (无状态: 每次带 query, 服务端执行) */
export interface DeepSeekSearchBody {
  model: string
  input: Array<{ type: 'web_search_call'; query: string }>
  /** 搜索是纯工具调用, 无文本生成任务, 小值即可 */
  max_output_tokens: number
  /**
   * v1.1.28: 搜索关闭 thinking — v1.1.26 撤销 reasoning 参数时 search 也受影响,
   * 生产实测 126B 搜索请求永久 pending (thinking 默认开启 + max_output_tokens=50 →
   * 服务端尝试生成 reasoning 被上限卡住不返回)
   * chat 保持默认 thinking (用户拍板保留推理质量), search 是纯工具调用不需要思考
   */
  reasoning: { effort: 'none' }
}

export function buildDeepSeekSearchRequest(query: string, defaultModel: string): DeepSeekSearchBody {
  return {
    model: defaultModel,
    input: [{ type: 'web_search_call', query }],
    max_output_tokens: 500,
    reasoning: { effort: 'none' }
  }
}
