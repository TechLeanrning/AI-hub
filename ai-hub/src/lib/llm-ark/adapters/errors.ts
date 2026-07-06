// src/lib/llm-ark/adapters/errors.ts
// M1a: HTTP status + Ark 错误码 → ArkError (module-specs/M1a §4.3)
// 关键: 429 必须从 Retry-After header 提取秒数 (单位是秒, 不是毫秒)

import { ArkError, type ArkErrorCode } from './types'

/** Ark 错误体结构 (OpenAI 兼容格式) */
interface ArkErrorBody {
  error?: {
    code?: string
    type?: string
    message?: string
    param?: unknown
  }
}

/** Ark 网关已知子错误码/类型 (PRD + 实测, 用作分类参考) */
const ARK_KNOWN_CODES = {
  AUTH: new Set(['invalid_api_key', 'AuthenticationError', 'unauthorized']),
  RATE_LIMIT: new Set(['rate_limit_exceeded', 'TPMExceeded', 'RPMExceeded']),
  BAD_REQUEST: new Set(['invalid_request_error', 'InvalidParameter', 'context_length_exceeded']),
  SERVER: new Set(['server_error', 'InternalServerError', 'service_unavailable'])
} as const

/**
 * 从 response 提取 Retry-After 数值 (秒)
 *
 * 优先级: header `Retry-After` > body.error.code 判断不到则不设
 * 单位: 始终为秒 (Ark 规范)
 * @returns 秒数; 不存在则 undefined
 */
export function extractRetryAfter(headers: Headers): number | undefined {
  const raw = headers.get('Retry-After') ?? headers.get('retry-after')
  if (!raw) return undefined
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

/**
 * 根据 Ark 错误 body 推断错误码
 *
 * 优先级: HTTP status → 兜底 (status 主导, body 只用做日志/消息)
 * 注意: 即使 body 报错, 我们也优先看 HTTP status, 这与 OpenAI/Ark 实际行为一致
 */
function codeFromBody(body: ArkErrorBody | null): ArkErrorCode | undefined {
  if (!body?.error) return undefined
  const subCode = body.error.code ?? ''
  const subType = body.error.type ?? ''
  if (ARK_KNOWN_CODES.AUTH.has(subCode) || ARK_KNOWN_CODES.AUTH.has(subType)) return 'AUTH'
  if (ARK_KNOWN_CODES.RATE_LIMIT.has(subCode) || ARK_KNOWN_CODES.RATE_LIMIT.has(subType)) return 'RATE_LIMIT'
  if (ARK_KNOWN_CODES.BAD_REQUEST.has(subCode) || ARK_KNOWN_CODES.BAD_REQUEST.has(subType)) return 'BAD_REQUEST'
  if (ARK_KNOWN_CODES.SERVER.has(subCode) || ARK_KNOWN_CODES.SERVER.has(subType)) return 'SERVER'
  return undefined
}

/**
 * HTTP status → ArkErrorCode 映射 (主线)
 */
function codeFromStatus(status: number): ArkErrorCode | undefined {
  if (status === 401) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status === 400 || status === 403 || status === 404) return 'BAD_REQUEST'
  if (status >= 500 && status <= 599) return 'SERVER'
  return undefined
}

/**
 * 把 HTTP 错误响应 (含 Response + 解析过的 body) 转换为 ArkError
 *
 * @param response - fetch 的 Response (有 headers / status)
 * @param body - 已 JSON.parse 的错误体 (可为 null)
 * @param traceId - traceId, 透传到 ArkError
 */
export function mapArkHttpError(
  response: Response,
  body: unknown,
  traceId?: string
): ArkError {
  const status = response.status
  const code = codeFromStatus(status) ?? codeFromBody(isArkErrorBody(body) ? body : null) ?? 'SERVER'
  const message =
    isArkErrorBody(body) && body.error?.message
      ? `${body.error.code ?? body.error.type ?? 'error'}: ${body.error.message}`
      : `Ark API error (status ${status})`

  return new ArkError(
    code,
    message,
    status,
    code === 'RATE_LIMIT' ? extractRetryAfter(response.headers) : undefined,
    traceId
  )
}

/**
 * 网络层错误 (无响应 / fetch reject) 包装
 */
export function mapArkNetworkError(err: unknown, traceId?: string): ArkError {
  if (err instanceof ArkError) return err
  const message = err instanceof Error ? err.message : String(err)
  return new ArkError('NETWORK', `network error: ${message}`, undefined, undefined, traceId)
}

/**
 * 超时错误 (AbortController 触发) 包装
 * @param timeoutMs - 超时阈值 (毫秒), 用于错误消息
 */
export function mapArkTimeoutError(timeoutMs: number, traceId?: string): ArkError {
  return new ArkError('NETWORK', `Ark request timeout after ${timeoutMs}ms`, undefined, undefined, traceId)
}

/** type guard: 是否为 Ark 错误体 */
function isArkErrorBody(raw: unknown): raw is ArkErrorBody {
  if (raw === null || typeof raw !== 'object') return false
  const err = (raw as Record<string, unknown>)['error']
  if (err === null || typeof err !== 'object') return false
  const errObj = err as Record<string, unknown>
  return typeof errObj['message'] === 'string'
}
