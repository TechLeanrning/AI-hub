// src/lib/llm-deepseek/adapters/sse.ts
// v1.1.43: SSE (Server-Sent Events) 行解析纯函数 — DeepSeek Responses API 流式
//
// 背景: 周报生成 30-90s 白屏等待 → 改为 SSE 流式边生成边显示 markdown。
// 事件序列 (无 [DONE] 终止符, 以 response.completed / response.failed 结束):
//   - response.created / response.output_text.done → 无增量文本
//   - response.output_text.delta → { type, delta: '...' } 每 token 一个, delta 是增量文本
//   - response.completed → 结束 (含完整 output + usage)
//
// 本模块只做"一行 SSE → delta 文本"的纯函数拆解 (可单测),
// ReadableStream 读取 / TextDecoder 解码 / 事件循环放 client.ts impl 层。

/** SSE data 事件对象 (OpenAI Responses 兼容子集 — 只取需要的字段) */
export interface SSEDataEvent {
  type?: string
  /** response.output_text.delta 的增量文本 */
  delta?: string
}

/**
 * 从单行 SSE 原始行提取增量文本
 *
 * 规则:
 * - 空行 / 注释行 (`:` 开头) / 非 `data:` 前缀行 → null
 * - `data: [DONE]` → null (兼容旧格式, 实际 Responses API 无 [DONE])
 * - `data: {...}` JSON 解析失败 → null
 * - `type === 'response.output_text.delta'` 且 `delta` 是字符串 → 返回 delta
 * - 其他事件 (response.created / response.output_text.done / response.completed) → null
 *
 * @param line - SSE 原始行 (含或不含 `data:` 前缀; 含 \r 也无妨, 调用方已 trim)
 * @returns 增量文本; 非 delta 事件 / 注释 / 空行返 null
 */
export function parseSSEDelta(line: string): string | null {
  const trimmed = line.trim()
  if (trimmed === '' || trimmed.startsWith(':')) return null
  // SSE 规范: 字段名必须在行首 — 前导空格的行视为无效 (不用 trimmed 判前缀)
  if (!line.startsWith('data:')) return null

  const payload = line.slice('data:'.length).trim()
  if (payload === '' || payload === '[DONE]') return null

  let event: unknown
  try {
    event = JSON.parse(payload) as unknown
  } catch {
    return null
  }
  if (event === null || typeof event !== 'object') return null

  const e = event as SSEDataEvent
  if (e.type !== 'response.output_text.delta') return null
  if (typeof e.delta !== 'string') return null
  return e.delta
}
