// src/lib/llm-embedding.ts
// v2 (2026-07-21) - Ark doubao-embedding 接口 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.3.3)
//
// v2 (2026-07-21) 路由切换: Minimax embe-1 -> Ark doubao-embedding-vision-250615
//   - 与 arkProvider 共用 VITE_ARK_API_KEY + VITE_ARK_BASE_URL
//   - endpoint: ${ARK_BASE_URL}/embeddings (OpenAI 兼容格式)
//   - 请求体: {model, input: [...]} (OpenAI 风格, 不再用 Minimax 的 texts 字段)
//   - 响应: {data: [{embedding: [...]}], usage: {total_tokens: N}} (OpenAI 风格)
//
// v2.1 (2026-07-21): Ark embedding API 限制单次 input 最多 10 条
//   - 原代码 MAX_TEXTS_PER_CALL=32 (Minimax 时期) 被 Ark 拒 (400: max 10, got 32)
//   - 改 MAX_TEXTS_PER_CALL=10, embedTexts 自动分批: >10 条拆成多批顺序调用, 合并 embeddings
//
// 设计要点:
// - 独立模块, 不走 arkProvider (arkProvider 只暴露 chat/search, 无 embedding)
// - 复用 VITE_ARK_API_KEY + VITE_ARK_BASE_URL env (与 arkProvider 共享配置)
// - 走相对路径 /api/ark/api/plan/v3/embeddings (dev vite proxy, prod nginx 反代, 绕开 CORS)
//   baseUrl 与 ARK_DEFAULTS.baseUrl 保持一致 (不直接 import 避免依赖 llm-ark/ 内部, 走 env 覆盖)
// - 默认模型 doubao-embedding-vision-250615 (多模态 embedding, 纯文本也支持)
//   可通过 VITE_ARK_EMBEDDING_MODEL 覆盖 (如 doubao-embedding-text-240715)
// - 用于 event-cluster.ts 的 cosine 聚类兜底 (signature 漏的同事件靠语义合并)
//
// 错误处理:
// - API key 缺失 -> 抛 Error (embedding 是核心功能, 不静默返空)
// - 调用方 (event-cluster) 用 safeCall 包裹, 失败 fallback 到 signature 聚类
// - 超时 30s (与 ark chat 一致)
// - 不重试 (与 ark chat 一致, 让上层决定)
// - 用通用 Error 而非 ArkError: 避免依赖 llm-ark/ 内部, 调用方用 safeCall 不依赖错误类型
//
// 不引入新依赖 (M0 锁包)

import { createLogger } from './debug-logger'
import { withTrace } from './debug-trace'

const log = createLogger('M2d-embed')

/** Ark embedding 默认模型 (多模态, 纯文本也支持) */
const DEFAULT_EMBEDDING_MODEL = 'doubao-embedding-vision-250615'

/** Ark API base URL (与 arkProvider 共用, 走 VITE_ARK_BASE_URL 覆盖; 缺省与 ARK_DEFAULTS.baseUrl 一致) */
const DEFAULT_BASE_URL = '/api/ark/api/plan/v3'

/** Ark embedding API 单次最多 10 条 input (实测 400: max 10, got 32) */
export const MAX_TEXTS_PER_CALL = 10

/** 默认超时 30s (与 ark chat 一致) */
const DEFAULT_TIMEOUT_MS = 30000

export interface EmbeddingRequest {
  /** 待向量化的文本数组 (超过 MAX_TEXTS_PER_CALL 自动分批, 顺序调用合并结果) */
  texts: string[]
  /** 模型名, 缺省 doubao-embedding-vision-250615 (或 VITE_ARK_EMBEDDING_MODEL 覆盖) */
  model?: string
  /** 单次请求超时 (毫秒), 缺省 30000 */
  timeoutMs?: number
  /** 测试用: 自定义 fetch */
  fetchImpl?: typeof fetch
}

export interface EmbeddingResponse {
  /** [n_texts][dim] 向量数组 (dim 由模型决定, doubao-embedding-vision-250615 是 1024) */
  embeddings: number[][]
  /** 总 token 数 (多批调用时累加) */
  usage: { total_tokens: number }
}

/**
 * 调 Ark /embeddings (OpenAI 兼容) 拿 embedding
 *
 * 自动分批: texts.length > MAX_TEXTS_PER_CALL (10) 时拆成多批顺序调用, 合并 embeddings + 累加 total_tokens。
 * 顺序不并发: 避免打爆 Ark 配额 (embedding 通常配额较紧)。
 *
 * @param req      请求参数
 * @param traceId  调用方 traceId (用于日志串联)
 * @throws Error (API key 缺失 / HTTP 错误 / 超时 / 解析失败) - 任意一批失败整批抛错
 *
 * @example
 * const res = await embedTexts({ texts: ['GPT-5 发布', 'Claude Opus 5 推出'] }, traceId)
 * // res.embeddings = [[1024 个 float], [1024 个 float]]
 * // res.usage = { total_tokens: 42 }
 *
 * // 35 条 texts -> 4 批 (10+10+10+5), 顺序调用, 合并 35 条 embeddings
 * const res2 = await embedTexts({ texts: [...35 条] }, traceId)
 */
export async function embedTexts(
  req: EmbeddingRequest,
  traceId: string
): Promise<EmbeddingResponse> {
  return withTrace(traceId, async () => {
    const apiKey = import.meta.env.VITE_ARK_API_KEY as string | undefined
    if (!apiKey) {
      throw new Error(
        `Ark API key missing (set VITE_ARK_API_KEY for embedding) [trace=${traceId}]`
      )
    }

    if (req.texts.length === 0) {
      return { embeddings: [], usage: { total_tokens: 0 } }
    }

    const baseUrl =
      (import.meta.env.VITE_ARK_BASE_URL as string | undefined) ?? DEFAULT_BASE_URL
    const model =
      req.model ??
      (import.meta.env.VITE_ARK_EMBEDDING_MODEL as string | undefined) ??
      DEFAULT_EMBEDDING_MODEL
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const fetchImpl = req.fetchImpl ?? globalThis.fetch.bind(globalThis)

    // 分批: 每批最多 MAX_TEXTS_PER_CALL (10) 条
    const batches: string[][] = []
    for (let i = 0; i < req.texts.length; i += MAX_TEXTS_PER_CALL) {
      batches.push(req.texts.slice(i, i + MAX_TEXTS_PER_CALL))
    }

    log.info('embedding request', {
      traceId,
      fn: 'embedTexts',
      meta: {
        model,
        textCount: req.texts.length,
        batchCount: batches.length,
        totalChars: req.texts.reduce((s, t) => s + t.length, 0)
      }
    })

    // 顺序调用每批, 合并结果 (不并发, 避免配额打爆)
    const allEmbeddings: number[][] = []
    let totalTokens = 0
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i]!
      const batchRes = await embedBatch(batch, apiKey, baseUrl, model, timeoutMs, fetchImpl, traceId, i, batches.length)
      allEmbeddings.push(...batchRes.embeddings)
      totalTokens += batchRes.usage.total_tokens
    }

    log.info('embedding done', {
      traceId,
      fn: 'embedTexts',
      meta: {
        count: allEmbeddings.length,
        dim: allEmbeddings[0]?.length ?? 0,
        total_tokens: totalTokens,
        batchCount: batches.length
      }
    })

    return { embeddings: allEmbeddings, usage: { total_tokens: totalTokens } }
  })
}

/**
 * 内部: 单次 Ark /embeddings 调用 (单批, 最多 MAX_TEXTS_PER_CALL 条)
 * 任何 HTTP/超时/解析错误直接抛, 由外层 embedTexts 决定是否继续。
 */
async function embedBatch(
  texts: string[],
  apiKey: string,
  baseUrl: string,
  model: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  traceId: string,
  batchIndex: number,
  batchTotal: number
): Promise<EmbeddingResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    if (batchTotal > 1) {
      log.info('embedding batch', {
        traceId,
        fn: 'embedBatch',
        meta: { batchIndex: batchIndex + 1, batchTotal, textCount: texts.length }
      })
    }

    // OpenAI 兼容: {model, input: [...]}
    const response = await fetchImpl(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({ model, input: texts }),
      signal: controller.signal
    })

    const raw = await response.json().catch(() => null)

    if (!response.ok) {
      log.warn('embedding HTTP error', {
        traceId,
        fn: 'embedBatch',
        meta: { status: response.status, hasBody: raw !== null, batchIndex: batchIndex + 1 }
      })
      const errMsg =
        (raw as { error?: { message?: string } })?.error?.message ??
        `Ark embedding API error (status ${response.status})`
      throw new Error(`[${response.status}] ${errMsg} [trace=${traceId}, batch ${batchIndex + 1}/${batchTotal}]`)
    }

    // OpenAI 兼容: {data: [{embedding: [...]}], usage: {total_tokens}}
    // 兼容 fallback: vectors (旧 Minimax 格式) / embeddings (proposal 写法)
    const vectors =
      (raw as { data?: Array<{ embedding?: number[] }> })?.data?.map((d) => d.embedding ?? []) ??
      (raw as { vectors?: number[][] })?.vectors ??
      (raw as { embeddings?: number[][] })?.embeddings

    if (!Array.isArray(vectors) || vectors.length === 0) {
      throw new Error(
        `embedding response missing data field (raw keys: ${Object.keys(raw ?? {}).join(',')}) [trace=${traceId}, batch ${batchIndex + 1}/${batchTotal}]`
      )
    }

    const total_tokens =
      (raw as { usage?: { total_tokens?: number } })?.usage?.total_tokens ??
      (raw as { total_tokens?: number })?.total_tokens ??
      0

    return { embeddings: vectors, usage: { total_tokens } }
  } catch (err) {
    // AbortError -> timeout
    if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) {
      log.warn('embedding aborted (timeout)', {
        traceId,
        fn: 'embedBatch',
        meta: { timeoutMs, batchIndex: batchIndex + 1 }
      })
      throw new Error(
        `Ark embedding timeout after ${timeoutMs}ms [trace=${traceId}, batch ${batchIndex + 1}/${batchTotal}]`
      )
    }
    // 其他错误直接抛 (已经是 Error 或网络错误)
    if (err instanceof Error) throw err
    throw new Error(`network error: ${String(err)} [trace=${traceId}]`)
  } finally {
    clearTimeout(timer)
  }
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
 * - 用于 event-cluster 把 N 条 RawItem 中"同事件但 signature 没匹配上"的合并
 * - O(n²) 暴力对, n=35 时 595 对, 性能可接受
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
