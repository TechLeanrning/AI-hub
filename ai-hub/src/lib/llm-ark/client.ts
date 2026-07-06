// src/lib/llm-ark/client.ts
// M1a: HTTP 客户端骨架 (module-specs/M1a §4.4)
// 责任: fetch + AbortController 超时 + Bearer 鉴权 + 错误统一抛 ArkError
//
// 约束: 不自动重试, 让上层 parser 决定

import type { ChatRequest, ChatResponse } from '@/types/llm'
import { createLogger } from '@/lib/debug-logger'
import { getCurrentTraceId, withTrace } from '@/lib/debug-trace'
import { ArkError, ARK_DEFAULTS, type ArkOptions } from './adapters/types'
import { buildArkRequest } from './adapters/request'
import { parseArkResponse } from './adapters/response'
import { mapArkHttpError, mapArkNetworkError, mapArkTimeoutError } from './adapters/errors'

const log = createLogger('M1a')

/**
 * 规范化 ArkOptions (缺省值 + env 兜底)
 * @internal
 */
function normalizeArkOptions(opts: ArkOptions | undefined, envKey: string | undefined): Required<ArkOptions> {
  return {
    apiKey: opts?.apiKey ?? envKey ?? '',
    baseUrl: opts?.baseUrl ?? ARK_DEFAULTS.baseUrl,
    defaultModel: opts?.defaultModel ?? ARK_DEFAULTS.defaultModel,
    fetchImpl: opts?.fetchImpl ?? globalThis.fetch.bind(globalThis),
    timeoutMs: opts?.timeoutMs ?? ARK_DEFAULTS.timeoutMs
  }
}

/**
 * 尝试从 fetch reject 中识别超时 (AbortError)
 * @internal
 */
function isAbortError(err: unknown): boolean {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true
    // 部分 Node 环境 AbortController 实现通过 message 区分
    return /aborted|abort/i.test(err.message)
  }
  return false
}

/**
 * 单次 Ark Chat 调用 (含超时 + 错误包装)
 *
 * 不在 safeCall 内部, 因为错误必须传出 (上层 parser 决定如何降级)
 *
 * @throws ArkError (各类 code + 状态码)
 */
async function doChat(
  req: ChatRequest,
  options: Required<ArkOptions>,
  traceId: string | undefined
): Promise<ChatResponse> {
  if (!options.apiKey) {
    throw new ArkError('AUTH', 'Ark API key missing (set VITE_ARK_API_KEY)', 401, undefined, traceId)
  }

  const httpReq = buildArkRequest(req, options.defaultModel)

  // AbortController + setTimeout 实现超时
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs)

  try {
    const response = await options.fetchImpl(`${options.baseUrl}${httpReq.url}`, {
      method: 'POST',
      headers: {
        ...httpReq.headers,
        Authorization: `Bearer ${options.apiKey}`
      },
      body: httpReq.body,
      signal: controller.signal
    })

    // 解析 body (无论成功/失败都要 parse 才能拿到错误信息)
    const raw = await response.json().catch(() => null)

    if (!response.ok) {
      log.warn('Ark HTTP error', {
        traceId,
        fn: 'doChat',
        meta: { status: response.status, hasBody: raw !== null }
      })
      throw mapArkHttpError(response, raw, traceId)
    }

    const parsed = parseArkResponse(raw, traceId)
    log.info('Ark chat ok', {
      traceId,
      fn: 'doChat',
      meta: {
        input: parsed.usage?.input ?? 0,
        output: parsed.usage?.output ?? 0
      }
    })
    return parsed
  } catch (err) {
    if (isAbortError(err)) {
      log.warn('Ark request aborted (timeout)', {
        traceId,
        fn: 'doChat',
        meta: { timeoutMs: options.timeoutMs }
      })
      throw mapArkTimeoutError(options.timeoutMs, traceId)
    }
    throw mapArkNetworkError(err, traceId)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 创建 Ark provider 单例的 chat 实现 (经 withTrace 包, 便于与上层 traceId 联动)
 *
 * 关键路径 (M3 parser 依赖错误码做降级) — 异常必须传播, 不被 safeCall 吞
 * @internal
 */
export function createArkChatImpl(options: ArkOptions, envKey: string | undefined) {
  const normalized = normalizeArkOptions(options, envKey)

  return function chat(req: ChatRequest): Promise<ChatResponse> {
    // 链路追溯: 若调用方未通过 withTrace 设置, 取 currentTraceId; 否则新建
    const incomingTrace = getCurrentTraceId()
    const traceId = incomingTrace ?? `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    return withTrace(traceId, () => doChat(req, normalized, traceId))
  }
}
