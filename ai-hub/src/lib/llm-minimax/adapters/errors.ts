// src/lib/llm-minimax/adapters/errors.ts
// M1b: HTTP status + Minimax 错误码 → MinimaxError (module-specs/M1b §4.3-like + TOKEN_EXPIRED)

import { MinimaxError, type MinimaxErrorCode } from './types'

/** Minimax 错误体结构 (兼容 OpenAI 风格 + Minimax 私有字段) */
interface MinimaxErrorBody {
  error?: {
    code?: string
    type?: string
    message?: string
    param?: unknown
  }
  /** Minimax 私有: type='error' 时存在 */
  type?: string
  /** Minimax 私有: 顶层 error 字段 */
  error_msg?: string
}

/** Minimax 已知子错误码/类型 */
const MINIMAX_KNOWN_CODES = {
  AUTH: new Set(['invalid_api_key', 'AuthenticationError', 'unauthorized', 'auth_error']),
  TOKEN_EXPIRED: new Set([
    'token_expired',
    'expired_token',
    'invalid_access_token',
    'access_token_expired',
    'oauth_expired'
  ]),
  RATE_LIMIT: new Set(['rate_limit_exceeded', 'TPMExceeded', 'RPMExceeded', 'rate_limit', 'quota_exceeded']),
  BAD_REQUEST: new Set([
    'invalid_request_error',
    'InvalidParameter',
    'invalid_param',
    'context_length_exceeded',
    'invalid_messages'
  ]),
  SERVER: new Set(['server_error', 'InternalServerError', 'service_unavailable', 'internal_error'])
} as const

/**
 * type guard
 */
function isMinimaxErrorBody(raw: unknown): raw is MinimaxErrorBody {
  if (raw === null || typeof raw !== 'object') return false
  const obj = raw as Record<string, unknown>
  if (typeof obj['error'] === 'object' && obj['error'] !== null) return true
  if (typeof obj['error_msg'] === 'string') return true
  return obj['type'] === 'error'
}

/**
 * 从 response headers 提取 Retry-After (秒)
 */
export function extractRetryAfter(headers: Headers): number | undefined {
  const raw = headers.get('Retry-After') ?? headers.get('retry-after')
  if (!raw) return undefined
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

/**
 * HTTP status → MinimaxErrorCode (主线)
 */
function codeFromStatus(status: number): MinimaxErrorCode | undefined {
  if (status === 401) return 'AUTH' // 默认 401 → AUTH; TOKEN_EXPIRED 由 body 子码覆盖
  if (status === 429) return 'RATE_LIMIT'
  if (status === 400 || status === 403 || status === 404) return 'BAD_REQUEST'
  if (status >= 500 && status <= 599) return 'SERVER'
  return undefined
}

/**
 * 从 body 推断错误码 (子码更具体时优先级高)
 */
function codeFromBody(body: MinimaxErrorBody | null): MinimaxErrorCode | undefined {
  if (!body) return undefined

  const subCode = body.error?.code ?? ''
  const subType = body.error?.type ?? ''

  // TOKEN_EXPIRED 优先级最高 (401 经常被 token 过期, 而非真 invalid_api_key)
  if (MINIMAX_KNOWN_CODES.TOKEN_EXPIRED.has(subCode) || MINIMAX_KNOWN_CODES.TOKEN_EXPIRED.has(subType)) {
    return 'TOKEN_EXPIRED'
  }
  if (MINIMAX_KNOWN_CODES.AUTH.has(subCode) || MINIMAX_KNOWN_CODES.AUTH.has(subType)) return 'AUTH'
  if (MINIMAX_KNOWN_CODES.RATE_LIMIT.has(subCode) || MINIMAX_KNOWN_CODES.RATE_LIMIT.has(subType)) {
    return 'RATE_LIMIT'
  }
  if (MINIMAX_KNOWN_CODES.BAD_REQUEST.has(subCode) || MINIMAX_KNOWN_CODES.BAD_REQUEST.has(subType)) {
    return 'BAD_REQUEST'
  }
  if (MINIMAX_KNOWN_CODES.SERVER.has(subCode) || MINIMAX_KNOWN_CODES.SERVER.has(subType)) return 'SERVER'
  return undefined
}

/**
 * 把 HTTP 错误响应 + body 包装为 MinimaxError
 *
 * 优先级: body 子码 > HTTP status
 * - 例: 401 + body.code='token_expired' → TOKEN_EXPIRED (而不是 AUTH)
 */
export function mapMinimaxHttpError(
  response: Response,
  body: unknown,
  traceId?: string
): MinimaxError {
  const status = response.status
  const errBody = isMinimaxErrorBody(body) ? body : null

  const code: MinimaxErrorCode = codeFromBody(errBody) ?? codeFromStatus(status) ?? 'SERVER'

  const rawMessage =
    errBody?.error?.message ?? errBody?.error_msg ?? `Minimax API error (status ${status})`

  const sub = errBody?.error?.code ?? errBody?.error?.type ?? errBody?.type ?? 'error'
  const message = `${sub}: ${rawMessage}`

  return new MinimaxError(
    code,
    message,
    status,
    code === 'RATE_LIMIT' ? extractRetryAfter(response.headers) : undefined,
    traceId
  )
}

/**
 * 网络层错误包装 (fetch reject / 无响应)
 */
export function mapMinimaxNetworkError(err: unknown, traceId?: string): MinimaxError {
  if (err instanceof MinimaxError) return err
  const message = err instanceof Error ? err.message : String(err)
  return new MinimaxError('NETWORK', `network error: ${message}`, undefined, undefined, traceId)
}

/**
 * 超时错误 (AbortController) 包装
 */
export function mapMinimaxTimeoutError(timeoutMs: number, traceId?: string): MinimaxError {
  return new MinimaxError(
    'NETWORK',
    `Minimax request timeout after ${timeoutMs}ms`,
    undefined,
    undefined,
    traceId
  )
}
