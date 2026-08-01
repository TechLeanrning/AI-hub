// src/lib/llm-deepseek/client.ts
// v1.1.25: HTTP 客户端 (镜像 llm-ark/client.ts 结构)
// 责任: fetch + AbortController 超时 + Bearer 鉴权 + 错误统一抛 DeepSeekError
// chat → POST /v1/responses; search → 显式 web_search_call input item
//
// 约束: 不自动重试, 让上层 parser 决定 (chatWithRetry 负责)

import type { ChatRequest, ChatResponse, SearchRequest, SearchResult } from '@/types/llm'
import { createLogger } from '@/lib/debug-logger'
import { getCurrentTraceId, withTrace } from '@/lib/debug-trace'
import { DeepSeekError, DEEPSEEK_DEFAULTS, type DeepSeekOptions } from './adapters/types'
import { buildDeepSeekResponsesRequest, buildDeepSeekSearchRequest } from './adapters/request'
import { parseDeepSeekResponsesResponse, extractWebSearchResults } from './adapters/response'
import { mapDeepSeekHttpError, mapDeepSeekNetworkError, mapDeepSeekTimeoutError } from './adapters/errors'

const log = createLogger('M1e')

/** 规范化 DeepSeekOptions (缺省值 + env 兜底) */
function normalizeDeepSeekOptions(opts: DeepSeekOptions | undefined, envKey: string | undefined): Required<DeepSeekOptions> {
  return {
    apiKey: opts?.apiKey ?? envKey ?? '',
    baseUrl: opts?.baseUrl ?? DEEPSEEK_DEFAULTS.baseUrl,
    defaultModel: opts?.defaultModel ?? DEEPSEEK_DEFAULTS.defaultModel,
    fetchImpl: opts?.fetchImpl ?? globalThis.fetch.bind(globalThis),
    timeoutMs: opts?.timeoutMs ?? DEEPSEEK_DEFAULTS.timeoutMs
  }
}

/** 尝试从 fetch reject 中识别超时 (AbortError) */
function isAbortError(err: unknown): boolean {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true
    return /aborted|abort/i.test(err.message)
  }
  return false
}

/**
 * 单次 POST /v1/responses (chat 或 search 共用)
 * - 响应 JSON 无论成功失败都要 parse (错误信息在 body)
 * - 超时用 AbortController + setTimeout
 */
async function doResponsesCall(
  path: string,
  body: unknown,
  options: Required<DeepSeekOptions>,
  timeoutMs: number,
  traceId: string | undefined,
  context: string
): Promise<unknown> {
  if (!options.apiKey) {
    throw new DeepSeekError('AUTH', 'DeepSeek API key missing (set VITE_DEEPSEEK_API_KEY)', 401, undefined, traceId)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await options.fetchImpl(`${options.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    })

    const raw = await response.json().catch(() => null)

    if (!response.ok) {
      log.warn('DeepSeek HTTP error', {
        traceId,
        fn: 'doResponsesCall',
        meta: { status: response.status, hasBody: raw !== null }
      })
      throw mapDeepSeekHttpError(response, raw, traceId)
    }
    return raw
  } catch (err) {
    if (isAbortError(err)) {
      log.warn('DeepSeek request aborted (timeout)', {
        traceId,
        fn: 'doResponsesCall',
        meta: { timeoutMs, context }
      })
      throw mapDeepSeekTimeoutError(timeoutMs, traceId)
    }
    if (err instanceof DeepSeekError) throw err
    throw mapDeepSeekNetworkError(err, traceId)
  } finally {
    clearTimeout(timer)
  }
}

/** 创建 chat 实现 */
export function createDeepSeekChatImpl(options: DeepSeekOptions, envKey: string | undefined) {
  const normalized = normalizeDeepSeekOptions(options, envKey)

  return function chat(req: ChatRequest): Promise<ChatResponse> {
    const incomingTrace = getCurrentTraceId()
    const traceId = incomingTrace ?? `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    return withTrace(traceId, async () => {
      const httpBody = buildDeepSeekResponsesRequest(req, normalized.defaultModel)
      const effectiveTimeoutMs = req.timeoutMs ?? normalized.timeoutMs

      const raw = await doResponsesCall(
        DEEPSEEK_DEFAULTS.responsesPath,
        httpBody,
        normalized,
        effectiveTimeoutMs,
        traceId,
        'chat'
      )

      const parsed = parseDeepSeekResponsesResponse(raw, traceId)
      log.info('DeepSeek chat ok', {
        traceId,
        fn: 'chat',
        meta: {
          model: httpBody.model,
          input: parsed.usage?.input ?? 0,
          output: parsed.usage?.output ?? 0
        }
      })
      return parsed
    })
  }
}

/**
 * v1.1.38: DeepSeek flash 联网搜索 — tools web_search 一步出 JSON
 *
 * 背景: v1.1.25-29 用 input item (web_search_call + query) 格式 → 挂起/400;
 * 实测 (2026-08-01) 正确格式是 OpenAI 标准 tools: [{ type: 'web_search' }] +
 * 普通 user message。模型自动多轮搜索, 结果嵌入 message 输出。
 *
 * 用途: 价格市场等需要"搜索+抽取"一步的场景:
 * - 非 thinking (reasoning none) — 用户拍板 "价格市场只用非 thinking 生成 JSON"
 * - json_object 强制 — 模型直接输出 JSON, 免二次解析
 * - 旗舰判断交给搜索+LLM (搜索证实), 替代正则黑名单 (用户反馈 "非旗舰规则太土")
 */
export function createDeepSeekWebSearchImpl(options: DeepSeekOptions, envKey: string | undefined) {
  const normalized = normalizeDeepSeekOptions(options, envKey)

  return async function webSearchJson(
    instructions: string,
    userContent: string,
    traceId: string,
    opts: { maxTokens?: number; timeoutMs?: number } = {}
  ): Promise<string> {
    return withTrace(traceId, async () => {
      const body = {
        model: normalized.defaultModel,
        instructions,
        input: [{ role: 'user' as const, content: userContent }],
        tools: [{ type: 'web_search' as const }],
        max_output_tokens: opts.maxTokens ?? 4000,
        reasoning: { effort: 'none' as const },
        text: { format: { type: 'json_object' as const } }
      }
      const raw = await doResponsesCall(
        DEEPSEEK_DEFAULTS.responsesPath,
        body,
        normalized,
        opts.timeoutMs ?? 60000,
        traceId,
        'web_search'
      )
      const parsed = parseDeepSeekResponsesResponse(raw, traceId)
      log.info('DeepSeek web_search ok', {
        traceId,
        fn: 'webSearchJson',
        meta: { input: parsed.usage?.input ?? 0, output: parsed.usage?.output ?? 0, textLen: parsed.content.length }
      })
      return parsed.content
    })
  }
}

/**
 * 创建 search 实现 (显式 web_search_call input item, 无状态每次带 query)
 *
 * v1.1.29 弃用: 生产实测 126B 请求永久 pending (v1.1.28 加 reasoning none 仍挂起),
 * 用户拍板不再用 DeepSeek web_search — 搜索统一走 src/lib/web-search.ts (博查+Tavily)。
 * 本实现保留供未来 API 修复后复用, 当前无调用方。
 *
 * v1.1.38: input item 格式已证伪 (400 missing action/queries) — 正确格式是
 * tools: [{type:'web_search'}] (见 createDeepSeekWebSearchImpl)。本函数最终废弃。
 */
export function createDeepSeekSearchImpl(options: DeepSeekOptions, envKey: string | undefined) {
  const normalized = normalizeDeepSeekOptions(options, envKey)

  return async function search(req: SearchRequest): Promise<SearchResult[]> {
    const incomingTrace = getCurrentTraceId()
    const traceId = incomingTrace ?? `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    return withTrace(traceId, async () => {
      const httpBody = buildDeepSeekSearchRequest(req.query, normalized.defaultModel)

      const raw = await doResponsesCall(
        DEEPSEEK_DEFAULTS.responsesPath,
        httpBody,
        normalized,
        normalized.timeoutMs,
        traceId,
        'search'
      )

      const body = raw as { output?: Array<Record<string, unknown>> } | null
      const results = extractWebSearchResults(body?.output as Parameters<typeof extractWebSearchResults>[0])
      const max = req.maxResults ?? results.length
      const sliced = results.slice(0, max)
      log.info('DeepSeek search ok', {
        traceId,
        fn: 'search',
        meta: { query: req.query, resultCount: sliced.length }
      })
      return sliced
    })
  }
}
