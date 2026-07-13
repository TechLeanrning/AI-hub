// src/lib/llm-ark/client.ts
// M1a: HTTP 客户端骨架 (module-specs/M1a §4.4)
// 责任: fetch + AbortController 超时 + Bearer 鉴权 + 错误统一抛 ArkError
// v1.1.1 加: createArkSearchImpl — 豆包 bot 端点 (/bots/chat) 真实联网搜索
//
// 约束: 不自动重试, 让上层 parser 决定

import type { ChatRequest, ChatResponse, SearchRequest, SearchResult } from '@/types/llm'
import { createLogger } from '@/lib/debug-logger'
import { getCurrentTraceId, withTrace } from '@/lib/debug-trace'
import { ArkError, ARK_DEFAULTS, type ArkOptions } from './adapters/types'
import { buildArkRequest } from './adapters/request'
import { parseArkResponse } from './adapters/response'
import { mapArkHttpError, mapArkNetworkError, mapArkTimeoutError } from './adapters/errors'
import { searchWithArk, type ArkSearchInvoker } from './adapters/search'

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
  // v1.1.1 改: 单次请求可覆盖 provider 默认 (chatWithRetry → UnifiedLLM.chat 透传 req.timeoutMs)
  //   - 不传 → options.timeoutMs (Ark 默认 30000)
  //   - weekly 大 prompt 走 90000 避免 timeout 重试风暴
  const controller = new AbortController()
  const effectiveTimeoutMs = req.timeoutMs ?? options.timeoutMs
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs)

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
        meta: { timeoutMs: effectiveTimeoutMs }
      })
      throw mapArkTimeoutError(effectiveTimeoutMs, traceId)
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

/**
 * 创建 Ark provider 的 search 实现 (豆包 web search 端点真实联网)
 *
 * - 与 chat 共用 apiKey (Bearer ark-XXX)
 * - POST {searchHost}{searchPath}, body 是 { Query, SearchType, Count, Filter, ... }
 * - 响应通过 searchWithArk → extractResults 抠 results, 容错 3 种结构
 * - 闭包持有 fetchImpl + auth, 与 chat 一致
 * - 失败 (无 key / 网络挂 / 5xx) → safeCall-style 返 [], 由上层 llm-client 走 Minimax 兜底
 * @internal
 */
export function createArkSearchImpl(options: ArkOptions, envKey: string | undefined) {
  const normalized = normalizeArkOptions(options, envKey)

  /** 真实 web search 调用: 单次 POST, AbortController 超时 */
  const invoker: ArkSearchInvoker = async (query, count, timeoutMs) => {
    if (!normalized.apiKey) {
      throw new ArkError('AUTH', 'Ark API key missing (set VITE_ARK_API_KEY)', 401)
    }

    // dev 走 vite proxy /api/ark/search → open.feedcoopapi.com/search_api/web_search
    // prod 直连 open.feedcoopapi.com (CORS 已开放)
    const isDev = normalized.baseUrl.startsWith('/api/ark')
    const url = isDev
      ? `/api/ark/search${ARK_DEFAULTS.searchPath}`
      : `${ARK_DEFAULTS.searchHost}${ARK_DEFAULTS.searchPath}`

    const body = JSON.stringify({
      Query: query,
      SearchType: 'web',
      Count: count,
      Filter: {
        NeedContent: true,
        NeedUrl: true,
        Sites: '',
        BlockHosts: '',
        AuthInfoLevel: 0
      },
      NeedSummary: true,
      TimeRange: '',
      QueryControl: { QueryRewrite: false }
    })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await normalized.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${normalized.apiKey}`
        },
        body,
        signal: controller.signal
      })

      if (!response.ok) {
        const raw = await response.json().catch(() => null)
        log.warn('Ark web search HTTP error', {
          fn: 'createArkSearchImpl.invoker',
          meta: { status: response.status, hasBody: raw !== null }
        })
        throw mapArkHttpError(response, raw, undefined)
      }

      return await response.json().catch(() => null)
    } catch (err) {
      if (isAbortError(err)) {
        throw mapArkTimeoutError(timeoutMs, undefined)
      }
      throw mapArkNetworkError(err, undefined)
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 公开 search(req) — 接 SearchRequest
   * 内部固定 count=10 (豆包默认), maxResults 二次截断
   */
  return function search(req: SearchRequest): Promise<SearchResult[]> {
    const incomingTrace = getCurrentTraceId()
    const traceId = incomingTrace ?? `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    return withTrace(traceId, async () => {
      const results = await searchWithArk(req.query, 10, invoker, log)
      const max = req.maxResults ?? results.length
      return results.slice(0, max)
    })
  }
}
