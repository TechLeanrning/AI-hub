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
import { parseSSEDelta } from './adapters/sse'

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

/**
 * v1.1.43: 流式 POST /v1/responses (SSE) — 周报边生成边回调 onDelta
 *
 * - 请求体带 `stream: true`, 响应体是 SSE 流 (非单 JSON)
 * - 事件序列 (无 [DONE] 终止符, 以 response.completed / response.failed 结束):
 *   response.created → ... → response.output_text.delta (每 token 一个,
 *   { type: 'response.output_text.delta', delta: '...' }) → response.output_text.done → response.completed
 * - 每个 delta 回调 onDelta(增量文本); 结束后汇总返回完整 content
 * - 错误处理与非流式一致: HTTP 非 2xx → mapDeepSeekHttpError; AbortError → 超时;
 *   其他网络错误 → mapDeepSeekNetworkError
 *
 * @param onDelta - 每收到一段增量文本回调一次 (调用方拼装实时渲染)
 * @returns 流式汇总后的完整 content
 */
async function doResponsesCallStream(
  path: string,
  body: unknown,
  options: Required<DeepSeekOptions>,
  timeoutMs: number,
  traceId: string | undefined,
  context: string,
  onDelta: (text: string) => void
): Promise<string> {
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

    if (!response.ok) {
      const raw = await response.json().catch(() => null)
      log.warn('DeepSeek HTTP error (stream)', {
        traceId,
        fn: 'doResponsesCallStream',
        meta: { status: response.status, hasBody: raw !== null }
      })
      throw mapDeepSeekHttpError(response, raw, traceId)
    }
    if (!response.body) {
      throw new DeepSeekError('SERVER', 'DeepSeek responses: empty response body (stream)', undefined, undefined, traceId)
    }

    // SSE 逐行解析: ReadableStream + TextDecoder (无新依赖, 原生 API)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''

    const processLines = (): void => {
      let nlIdx = buffer.indexOf('\n')
      while (nlIdx >= 0) {
        const line = buffer.slice(0, nlIdx)
        buffer = buffer.slice(nlIdx + 1)
        const delta = parseSSEDelta(line)
        if (delta !== null) {
          content += delta
          onDelta(delta)
        }
        nlIdx = buffer.indexOf('\n')
      }
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      processLines()
    }
    // 解码器尾部 flush (多字节字符跨 chunk 边界) + 处理末行 (无尾随 \n 的最后一帧)
    buffer += decoder.decode()
    processLines()
    if (buffer.trim() !== '') {
      const delta = parseSSEDelta(buffer)
      if (delta !== null) {
        content += delta
        onDelta(delta)
      }
    }

    log.info('DeepSeek stream done', {
      traceId,
      fn: 'doResponsesCallStream',
      meta: { contentLen: content.length, context }
    })
    return content
  } catch (err) {
    if (isAbortError(err)) {
      log.warn('DeepSeek stream aborted (timeout)', {
        traceId,
        fn: 'doResponsesCallStream',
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

      // v1.1.43: 流式路径 — req.onDelta 传入时走 SSE 边生成边回调 (周报)
      //   周报长文本 30-90s, 非流式白屏等待; 流式后 UI 实时渲染增量 markdown
      if (req.onDelta) {
        const content = await doResponsesCallStream(
          DEEPSEEK_DEFAULTS.responsesPath,
          { ...httpBody, stream: true },
          normalized,
          effectiveTimeoutMs,
          traceId,
          'chat-stream',
          req.onDelta
        )
        log.info('DeepSeek chat-stream ok', {
          traceId,
          fn: 'chat-stream',
          meta: { model: httpBody.model, contentLen: content.length }
        })
        return { content, usage: { input: 0, output: 0 }, raw: undefined }
      }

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
