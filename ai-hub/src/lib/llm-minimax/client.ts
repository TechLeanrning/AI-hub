// src/lib/llm-minimax/client.ts
// M1b: HTTP 客户端骨架 + 24h OAuth refresh (PRD §10 + module-specs/M1b §4.4)
// 责任: fetch + AbortController 超时 + Bearer 鉴权 + token 提前 refresh + 错误统一抛 MinimaxError
//
// 约束: 不自动重试, 让上层 parser 决定
//       token 提前 5 分钟 refresh (避免请求中过期)

import type { ChatRequest, ChatResponse, SearchRequest, SearchResult } from '@/types/llm'
import { createLogger } from '@/lib/debug-logger'
import { getCurrentTraceId, withTrace } from '@/lib/debug-trace'
import { MINIMAX_DEFAULTS, MinimaxError, type MinimaxOptions } from './adapters/types'
import { buildMinimaxRequest } from './adapters/request'
import { parseMinimaxResponse } from './adapters/response'
import {
  mapMinimaxHttpError,
  mapMinimaxNetworkError,
  mapMinimaxTimeoutError
} from './adapters/errors'
import { searchWithMinimax } from './adapters/search'

const log = createLogger('M1b')

/** 规范化 MinimaxOptions (env 兜底 + 默认值) */
function normalizeOptions(
  opts: MinimaxOptions | undefined,
  envKey: string | undefined
): Required<MinimaxOptions> {
  return {
    apiKey: opts?.apiKey ?? envKey ?? '',
    baseUrl: opts?.baseUrl ?? MINIMAX_DEFAULTS.baseUrl,
    defaultModel: opts?.defaultModel ?? MINIMAX_DEFAULTS.defaultModel,
    fetchImpl: opts?.fetchImpl ?? globalThis.fetch.bind(globalThis),
    timeoutMs: opts?.timeoutMs ?? MINIMAX_DEFAULTS.timeoutMs,
    maxTokensDefault: opts?.maxTokensDefault ?? MINIMAX_DEFAULTS.maxTokensDefault
  }
}

/** try to detect AbortError from fetch reject */
function isAbortError(err: unknown): boolean {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true
    return /aborted|abort/i.test(err.message)
  }
  return false
}

/**
 * token 状态 (闭包内可变)
 * - token: 当前 access token
 * - expiresAt: 过期时间 (ms epoch)
 * - refreshFn: 自定义 refresh 函数; 缺省返回原 token (即不 refresh, 也不刷新)
 */
interface TokenState {
  token: string
  expiresAt: number
}

/** 默认 refresh 实现 (v1 不真实 refresh, 仅 echo + 延长寿命) */
async function defaultRefresh(opts: Required<MinimaxOptions>): Promise<TokenState> {
  // v1: 若未配置 refreshFn, 直接返回当前 token + 延后寿命
  // 真实 refresh (v2): 调 minimax OAuth /v1/auth/refresh 或 mmx CLI
  // M1b 范围内: 假设外部已经配置了带 refresh 的 provider, 这里只兜底
  return {
    token: opts.apiKey,
    expiresAt: Date.now() + MINIMAX_DEFAULTS.tokenLifetimeMs
  }
}

/** 单次 fetch chat (内部用, 不含 token refresh 重试) */
async function doChat(
  req: ChatRequest,
  token: string,
  options: Required<MinimaxOptions>,
  traceId: string | undefined
): Promise<ChatResponse> {
  const httpReq = buildMinimaxRequest(req, options.defaultModel, options.maxTokensDefault)

  const controller = new AbortController()
  // v1.1.1 改: 单次请求可覆盖 provider 默认 (chatWithRetry → UnifiedLLM.chat 透传 req.timeoutMs)
  //   - 不传 → options.timeoutMs (Minimax 默认 30000)
  //   - weekly 大 prompt 走 90000 避免 timeout 重试风暴
  const effectiveTimeoutMs = req.timeoutMs ?? options.timeoutMs
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs)

  try {
    const response = await options.fetchImpl(`${options.baseUrl}${httpReq.url}`, {
      method: 'POST',
      headers: {
        ...httpReq.headers,
        Authorization: `Bearer ${token}`
      },
      body: httpReq.body,
      signal: controller.signal
    })

    const raw = await response.json().catch(() => null)

    if (!response.ok) {
      log.warn('Minimax HTTP error', {
        traceId,
        fn: 'doChat',
        meta: { status: response.status, hasBody: raw !== null }
      })
      throw mapMinimaxHttpError(response, raw, traceId)
    }

    const parsed = parseMinimaxResponse(raw, traceId)
    log.info('Minimax chat ok', {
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
      log.warn('Minimax request aborted (timeout)', {
        traceId,
        fn: 'doChat',
        meta: { timeoutMs: effectiveTimeoutMs }
      })
      throw mapMinimaxTimeoutError(effectiveTimeoutMs, traceId)
    }
    throw mapMinimaxNetworkError(err, traceId)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 构造 Minimax LLMProvider 单例 (闭包持有 token state)
 *
 * @param options - 规范化后的配置 (含 fetchImpl 用于测试)
 * @returns 实现了 LLMProvider (name='minimax') 的对象, 含 chat() + search()
 */
export function createMinimaxClient(options: MinimaxOptions, envKey: string | undefined) {
  const normalized = normalizeOptions(options, envKey)

  // token 状态: 用 apiKey 初始, 寿命默认 24h
  const tokenState: TokenState = {
    token: normalized.apiKey,
    expiresAt: Date.now() + MINIMAX_DEFAULTS.tokenLifetimeMs
  }

  /** ensureAuth: 提前 5 分钟 refresh */
  async function ensureAuth(traceId: string | undefined): Promise<string> {
    if (!tokenState.token) {
      throw new MinimaxError('AUTH', 'Minimax API key missing (set VITE_MINIMAX_API_KEY)', 401, undefined, traceId)
    }
    const skewNow = Date.now() + MINIMAX_DEFAULTS.tokenRefreshSkewMs
    if (skewNow >= tokenState.expiresAt) {
      log.info('Minimax token refresh (5min skew)', { traceId, fn: 'ensureAuth' })
      try {
        const fresh = await defaultRefresh(normalized)
        tokenState.token = fresh.token
        tokenState.expiresAt = fresh.expiresAt
      } catch (err) {
        // refresh 失败: 仍用旧 token, 但记录 error
        log.error('Minimax token refresh failed', {
          traceId,
          fn: 'ensureAuth',
          meta: { error: err instanceof Error ? err.message : String(err) }
        })
      }
    }
    return tokenState.token
  }

  /**
   * chat with auto-refresh on TOKEN_EXPIRED (1 次重试)
   *
   * 触发: 401/TOKEN_EXPIRED → 强制 refresh → 重试 1 次; 仍失败抛 MinimaxError
   */
  async function chatWithAutoRefresh(req: ChatRequest, traceId: string | undefined): Promise<ChatResponse> {
    let token = await ensureAuth(traceId)
    try {
      return await doChat(req, token, normalized, traceId)
    } catch (err) {
      if (err instanceof MinimaxError && err.code === 'TOKEN_EXPIRED') {
        log.warn('Minimax token expired, force refresh + retry', { traceId, fn: 'chat' })
        const fresh = await defaultRefresh(normalized)
        tokenState.token = fresh.token
        tokenState.expiresAt = fresh.expiresAt
        token = fresh.token
        // 重试 1 次
        return await doChat(req, token, normalized, traceId)
      }
      throw err
    }
  }

  /** 公开 chat: 自动 traceId + withTrace */
  function chat(req: ChatRequest): Promise<ChatResponse> {
    const incomingTrace = getCurrentTraceId()
    const traceId = incomingTrace ?? `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    return withTrace(traceId, () => chatWithAutoRefresh(req, traceId))
  }

  /** 公开 search: 通过 chatWithAutoRefresh 调用 m2.7 (注入 fetchImpl) */
  async function search(req: SearchRequest): Promise<SearchResult[]> {
    const incomingTrace = getCurrentTraceId()
    const traceId = incomingTrace ?? `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    return withTrace(traceId, async () => {
      const results = await searchWithMinimax(req.query, (r) => chatWithAutoRefresh(r, traceId), log)
      // 截断到 maxResults
      const max = req.maxResults ?? results.length
      return results.slice(0, max)
    })
  }

  return { chat, search }
}
