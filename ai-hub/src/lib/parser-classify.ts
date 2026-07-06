// src/lib/parser-classify.ts
// M3: 分类 + 评分 (PRD v1.4 §4.2 §4.3 + module-specs/M3-parser-classify.md)
// 单文件 ~120 行: 包装 M1d `classifyIntel` + 跨源 URL dedupe + 2 个 prompt re-export
// 不引入新依赖 (M0 锁包); 失败不抛 (让上层 M4 调度决定降级)

import type { IntelItem, RawItem } from '@/types/intel'
import { classifyIntel } from '@/lib/llm-client'
// 方案 A: re-export 占位 (用户 2026-07-06 拍板)
// M1d 内部 SUMMARY_PROMPT / SCORE_PROMPT 加了 export 关键字 (内部清理, 不破接口)
// 这里 alias 到 spec §2 要求的 SUMMARY_SYSTEM_PROMPT / SCORE_SYSTEM_PROMPT 名称
export {
  SUMMARY_PROMPT as SUMMARY_SYSTEM_PROMPT,
  SCORE_PROMPT as SCORE_SYSTEM_PROMPT
} from '@/lib/llm-client'
import { createLogger } from '@/lib/debug-logger'
import { newTraceId, withTrace } from '@/lib/debug-trace'

const log = createLogger('M3')

// === 对外接口 (spec §2 锁, 1.0) ===

export interface ClassifyOptions {
  traceId?: string
  onProgress?: (done: number, total: number) => void
}

/**
 * 分类 + 评分: 把 RawItem[] 升级为 IntelItem[]
 * - 跨源 dedupe (URL host+pathname 小写化 + 去 trailing slash)
 * - 透传 traceId (M1d M3 链路串联)
 * - 空输入短路
 * - 失败不抛 (log error + 返空, 上层 M4 调度决定降级)
 * @param rawItems - 待处理的原始情报
 * @param opts - traceId + onProgress 回调
 * @returns intelItems (成功) + failed (LLM 解析失败的 RawItem, 上抛)
 */
export async function classify(
  rawItems: RawItem[],
  opts?: ClassifyOptions
): Promise<{ intelItems: IntelItem[]; failed: RawItem[] }> {
  const traceId = opts?.traceId ?? newTraceId()
  return withTrace(traceId, async () => {
    if (rawItems.length === 0) {
      log.info('classify: empty input', { traceId, fn: 'classify' })
      return { intelItems: [], failed: [] }
    }

    const deduped = dedupeByUrl(rawItems)
    const droppedCount = rawItems.length - deduped.length
    if (droppedCount > 0) {
      log.info('classify: deduped', {
        traceId,
        fn: 'classify',
        meta: { original: rawItems.length, kept: deduped.length, dropped: droppedCount }
      })
    }

    log.info('classify start', {
      traceId,
      fn: 'classify',
      meta: { count: deduped.length }
    })

    try {
      const result = await classifyIntel({ items: deduped, traceId })

      log.info('classify done', {
        traceId,
        fn: 'classify',
        meta: result.stats
      })

      opts?.onProgress?.(result.stats.classified, result.stats.total)

      return {
        intelItems: result.intelItems,
        failed: result.failed
      }
    } catch (err) {
      log.error('classify failed', {
        traceId,
        fn: 'classify',
        meta: {
          error: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
          count: deduped.length
        }
      })
      // 失败不抛 — 上层 (M4 / M8) 决定降级
      opts?.onProgress?.(0, deduped.length)
      return { intelItems: [], failed: deduped }
    }
  })
}

// === 内部 helper (testable, 不 export) ===

/**
 * 跨源 URL dedupe (spec §4.5 原版, 用户 2026-07-06 拍板)
 * 同一 URL 在 HN / GitHub / arXiv / blog / llm-search 多个源出现时, 只保留第一条 (FIFO)
 * - URL 解析成功: 取 host + pathname, 小写化, 去 trailing slash
 * - URL 解析失败: 整段 url 小写化 (fallback)
 * - query string 不去 (spec §6 明确 v1 局限)
 */
function dedupeByUrl(rawItems: RawItem[]): RawItem[] {
  const seen = new Set<string>()
  return rawItems.filter((item) => {
    const key = normalizeUrl(item.url)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 规范化 URL 用于 dedupe 比较 (spec §4.5) */
function normalizeUrl(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname}`.toLowerCase().replace(/\/$/, '')
  } catch {
    return url.toLowerCase()
  }
}
