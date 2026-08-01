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
  // v1.1.25 决策 3: jsonMode 第一版不传 text.format (json_schema 工程量大),
  // 靠 prompt 约束 + 客户端 parseJSON/sanitize/宽松重试兜底 (与 v1.1.8 前行为一致)
  // v1.1.26: 保留 thinking 模式 (用户拍板), 靠 max_output_tokens=60000 余量容纳
  //   reasoning_tokens + 输出 (生产实测 thinking 下 4000 被吃光 → content 空 → JSON 全挂)
}

/**
 * 构造 chat 请求体 (Responses API)
 * - ChatRequest.system → instructions
 * - ChatRequest.messages → input (user/assistant 原样透传)
 * - maxTokens/temperature 透传 (Responses API 同名参数)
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
