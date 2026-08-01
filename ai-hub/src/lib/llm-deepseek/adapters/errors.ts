// src/lib/llm-deepseek/adapters/errors.ts
// v1.1.25: HTTP/网络/超时 → DeepSeekError 映射 (镜像 llm-ark/adapters/errors.ts, code 同构)
// 上层 llm-client.ts isRetryable 依赖 code ∈ {RATE_LIMIT, SERVER, NETWORK}

import { DeepSeekError, type DeepSeekErrorCode } from './types'

/** DeepSeek API 已知错误体: { error: { message, type, code } } (OpenAI 兼容) */
interface DeepSeekErrorBody {
  error?: { message?: string; type?: string; code?: string }
}

/** HTTP 状态 → DeepSeekErrorCode */
function statusToCode(status: number): DeepSeekErrorCode {
  if (status === 401) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status >= 500) return 'SERVER'
  return 'BAD_REQUEST'
}

/** 从错误体提取 message + retryAfter */
function extractBody(body: unknown): { message: string; retryAfter?: number } {
  const b = (body ?? {}) as DeepSeekErrorBody
  const message = b.error?.message ?? (typeof body === 'string' ? body : '')
  // OpenAI 兼容: error.code 可能是 "rate_limit_exceeded" 或带数字
  let retryAfter: number | undefined
  const code = b.error?.code ?? ''
  const numMatch = String(code).match(/(\d+)/)
  if (numMatch) retryAfter = Number(numMatch[1])
  return { message: message || `DeepSeek API ${b.error?.type ?? 'error'}`, retryAfter }
}

/** HTTP 非 2xx → DeepSeekError */
export function mapDeepSeekHttpError(
  response: { status: number },
  body: unknown,
  traceId: string | undefined
): DeepSeekError {
  const { message, retryAfter } = extractBody(body)
  return new DeepSeekError(
    statusToCode(response.status),
    `DeepSeek API ${response.status}: ${message}`,
    response.status,
    retryAfter,
    traceId
  )
}

/** 网络层失败 (DNS/连接/拒绝) → DeepSeekError */
export function mapDeepSeekNetworkError(err: unknown, traceId: string | undefined): DeepSeekError {
  const message = err instanceof Error ? err.message : String(err)
  return new DeepSeekError('NETWORK', `DeepSeek network error: ${message}`, undefined, undefined, traceId)
}

/** 超时 (AbortError) → DeepSeekError */
export function mapDeepSeekTimeoutError(timeoutMs: number, traceId: string | undefined): DeepSeekError {
  return new DeepSeekError('NETWORK', `DeepSeek request timeout (${timeoutMs}ms)`, undefined, undefined, traceId)
}
