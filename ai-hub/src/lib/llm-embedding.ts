// src/lib/llm-embedding.ts
// v2 (2026-07-21) - Minimax Embedding 接口 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.3.3)
//
// 设计要点:
// - 独立模块, 零侵入 llm-minimax/ (避免破 60+ 现有测试 + 不走 §10.11 L3 扩展)
// - 只走 @/lib/llm-minimax 公开接口 (MinimaxError), 不直 import adapters/ 内部 (PRD §6.3 模块边界)
// - 复用同样的 env (VITE_MINIMAX_API_KEY + VITE_MINIMAX_BASE_URL)
// - 走相对路径 /v1/embeddings (dev 直连 Minimax, prod 可走 nginx 反代)
// - Minimax embe-1 模型, 768-dim, ¥0.0005/千token (Plan 内免费)
// - 用于 event-cluster.ts 的 cosine 聚类兜底 (signature 漏的同事件靠语义合并)
//
// 错误处理:
// - API key 缺失 -> 抛 MinimaxError(AUTH) (embedding 是核心功能, 不静默返空)
// - 调用方 (event-cluster) 用 safeCall 包裹, 失败 fallback 到 signature 聚类
// - 超时 30s (与 minimax chat 一致)
// - 不重试 (与 minimax chat 一致, 让上层决定)
//
// 不引入新依赖 (M0 锁包)

import { createLogger } from './debug-logger'
import { withTrace } from './debug-trace'
import { MinimaxError } from './llm-minimax'

const log = createLogger('M2d-embed')

/** Minimax embe-1 默认模型 */
const DEFAULT_EMBEDDING_MODEL = 'embe-1'

/** Minimax API base URL (与 llm-minimax MINIMAX_DEFAULTS.baseUrl 一致, 此处 hardcode 避免侵入模块内部) */
const DEFAULT_BASE_URL = 'https://api.minimaxi.com'

/** 单次最多 32 条 texts (Minimax API 限制) */
export const MAX_TEXTS_PER_CALL = 32

/** 默认超时 30s (与 minimax chat 一致) */
const DEFAULT_TIMEOUT_MS = 30000

export interface EmbeddingRequest {
  /** 待向量化的文本数组 (最多 32 条) */
  texts: string[]
  /** 模型名, 缺省 'embe-1' */
  model?: string
  /** 单次请求超时 (毫秒), 缺省 30000 */
  timeoutMs?: number
  /** 测试用: 自定义 fetch */
  fetchImpl?: typeof fetch
}

export interface EmbeddingResponse {
  /** [n_texts][768] 向量数组 */
  embeddings: number[][]
  /** 总 token 数 */
  usage: { total_tokens: number }
}

/**
 * 简单 HTTP status -> MinimaxErrorCode 映射 (不依赖 llm-minimax 内部 helpers)
 * - 与 adapters/errors.ts codeFromStatus 一致, 但只看 status 不看 body 子码 (embedding 错误体格式简单)
 */
function codeFromStatus(status: number): 'AUTH' | 'RATE_LIMIT' | 'BAD_REQUEST' | 'SERVER' {
  if (status === 401) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status === 400 || status === 403 || status === 404) return 'BAD_REQUEST'
  return 'SERVER'
}

/**
 * 调 Minimax /v1/embeddings 拿 embedding
 *
 * @param req      请求参数
 * @param traceId  调用方 traceId (用于日志串联)
 * @throws MinimaxError (AUTH / RATE_LIMIT / SERVER / NETWORK / PARSE)
 *
 * @example
 * const res = await embedTexts({ texts: ['GPT-5 发布', 'Claude Opus 5 推出'] }, traceId)
 * // res.embeddings = [[768 个 float], [768 个 float]]
 * // res.usage = { total_tokens: 42 }
 */
export async function embedTexts(
  req: EmbeddingRequest,
  traceId: string
): Promise<EmbeddingResponse> {
  return withTrace(traceId, async () => {
    const apiKey = import.meta.env.VITE_MINIMAX_API_KEY as string | undefined
    if (!apiKey) {
      throw new MinimaxError(
        'AUTH',
        'Minimax API key missing (set VITE_MINIMAX_API_KEY for embedding)',
        401,
        undefined,
        traceId
      )
    }

    // 输入校验: 截断到 32 条, 防超限
    const texts = req.texts.slice(0, MAX_TEXTS_PER_CALL)
    if (texts.length === 0) {
      return { embeddings: [], usage: { total_tokens: 0 } }
    }

    const baseUrl =
      (import.meta.env.VITE_MINIMAX_BASE_URL as string | undefined) ?? DEFAULT_BASE_URL
    const model = req.model ?? DEFAULT_EMBEDDING_MODEL
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const fetchImpl = req.fetchImpl ?? globalThis.fetch.bind(globalThis)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      log.info('embedding request', {
        traceId,
        fn: 'embedTexts',
        meta: { model, textCount: texts.length, totalChars: texts.reduce((s, t) => s + t.length, 0) }
      })

      const response = await fetchImpl(`${baseUrl}/v1/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({ model, texts }),
        signal: controller.signal
      })

      const raw = await response.json().catch(() => null)

      if (!response.ok) {
        log.warn('embedding HTTP error', {
          traceId,
          fn: 'embedTexts',
          meta: { status: response.status, hasBody: raw !== null }
        })
        const code = codeFromStatus(response.status)
        const errMsg =
          (raw as { error?: { message?: string } })?.error?.message ??
          `Minimax embedding API error (status ${response.status})`
        throw new MinimaxError(code, errMsg, response.status, undefined, traceId)
      }

      // Minimax embeddings 返回 { vectors: [[...]], total_tokens }
      // 兼容 fallback: data (OpenAI 格式) / embeddings (proposal §2.3.3 写法)
      const vectors =
        (raw as { vectors?: number[][] })?.vectors ??
        (raw as { embeddings?: number[][] })?.embeddings ??
        (raw as { data?: Array<{ embedding?: number[] }> })?.data?.map((d) => d.embedding ?? [])

      if (!Array.isArray(vectors) || vectors.length === 0) {
        throw new MinimaxError(
          'PARSE',
          `embedding response missing vectors field (raw keys: ${Object.keys(raw ?? {}).join(',')})`,
          200,
          undefined,
          traceId
        )
      }

      const total_tokens =
        (raw as { total_tokens?: number })?.total_tokens ??
        (raw as { usage?: { total_tokens?: number } })?.usage?.total_tokens ??
        0

      log.info('embedding done', {
        traceId,
        fn: 'embedTexts',
        meta: { count: vectors.length, dim: vectors[0]?.length ?? 0, total_tokens }
      })

      return { embeddings: vectors, usage: { total_tokens } }
    } catch (err) {
      // AbortError -> timeout
      if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) {
        log.warn('embedding aborted (timeout)', {
          traceId,
          fn: 'embedTexts',
          meta: { timeoutMs }
        })
        throw new MinimaxError(
          'NETWORK',
          `Minimax embedding timeout after ${timeoutMs}ms`,
          undefined,
          undefined,
          traceId
        )
      }
      // 已经是 MinimaxError 直接抛
      if (err instanceof MinimaxError) throw err
      // 其他网络错误
      const message = err instanceof Error ? err.message : String(err)
      throw new MinimaxError('NETWORK', `network error: ${message}`, undefined, undefined, traceId)
    } finally {
      clearTimeout(timer)
    }
  })
}

/**
 * Cosine similarity - 衡量两个向量的语义相似度
 * - 1.0 = 完全相同, 0.0 = 无关, -1.0 = 完全相反
 * - event-cluster 用 threshold 0.85 判同事件
 *
 * @example
 * cosineSim([1, 0], [1, 0]) // 1.0
 * cosineSim([1, 0], [0, 1]) // 0.0
 */
export function cosineSim(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!
    normA += a[i]! * a[i]!
    normB += b[i]! * b[i]!
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

/**
 * 找出所有 sim > threshold 的向量对
 * - 用于 event-cluster 把 32 条 RawItem 中"同事件但 signature 没匹配上"的合并
 * - O(n²) 暴力对, n=32 时 496 对, 性能可接受
 * - threshold 默认 0.85 (proposal §2.3.3 决策)
 *
 * @returns Array<[i, j, sim]> 已按 sim desc 排序 (优先合并最相似的)
 */
export function findSimilarPairs(
  embeddings: number[][],
  threshold = 0.85
): Array<[i: number, j: number, sim: number]> {
  const pairs: Array<[i: number, j: number, sim: number]> = []
  for (let i = 0; i < embeddings.length; i++) {
    for (let j = i + 1; j < embeddings.length; j++) {
      const sim = cosineSim(embeddings[i]!, embeddings[j]!)
      if (sim >= threshold) {
        pairs.push([i, j, sim])
      }
    }
  }
  // 按 sim desc 排序, 优先合并最相似的
  pairs.sort((a, b) => b[2] - a[2])
  return pairs
}
