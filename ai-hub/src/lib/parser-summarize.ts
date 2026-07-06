// src/lib/parser-summarize.ts
// M3: 摘要 (PRD v1.4 §4.4 + module-specs/M3-parser-classify.md §2)
// 单文件 ~80 行: 包装 M1d `generateWeekly` + focusCategory 过滤 + maxItems 截断
// 不引入新依赖 (M0 锁包); 失败返空字符串 (与 classify 不抛风格一致 — 中间件可降级)

import type { IntelCategory, IntelItem } from '@/types/intel'
import { generateWeekly } from '@/lib/llm-client'
import { createLogger } from '@/lib/debug-logger'
import { newTraceId, withTrace } from '@/lib/debug-trace'

const log = createLogger('M3')

// === 对外接口 (spec §2 锁, 1.0) ===

export interface SummarizeOptions {
  /** 限制输入数, 防 token 超限 */
  maxItems?: number
  /** 只摘要某分类 */
  focusCategory?: IntelCategory
}

/**
 * 把一批 IntelItem 摘要成 markdown 文本
 * - focusCategory 优先 (先过滤)
 * - maxItems 截断 (后截断)
 * - 空输入短路 (返 '')
 * - 失败兜底 (try/catch + 返 '', 不抛 — summarize 是中间件)
 * @param items - 已分类+已评分的 IntelItem
 * @param opts - 过滤/截断选项
 * @returns markdown 字符串 (800-1500 字) 或 '' (失败/空输入)
 */
export async function summarize(
  items: IntelItem[],
  opts?: SummarizeOptions
): Promise<string> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    // 1. focusCategory 过滤
    let filtered = items
    if (opts?.focusCategory) {
      filtered = filtered.filter((i) => i.category === opts.focusCategory)
    }

    // 2. maxItems 截断
    if (opts?.maxItems !== undefined && opts.maxItems >= 0) {
      filtered = filtered.slice(0, opts.maxItems)
    }

    // 3. 空输入短路
    if (filtered.length === 0) {
      log.info('summarize: empty input', {
        traceId,
        fn: 'summarize',
        meta: { originalCount: items.length, focusCategory: opts?.focusCategory ?? null, maxItems: opts?.maxItems ?? null }
      })
      return ''
    }

    log.info('summarize start', {
      traceId,
      fn: 'summarize',
      meta: {
        originalCount: items.length,
        usedCount: filtered.length,
        focusCategory: opts?.focusCategory ?? null,
        maxItems: opts?.maxItems ?? null
      }
    })

    // 4. 调 M1d generateWeekly (LLM 步骤 + 重试在 M1d 内部)
    try {
      const markdown = await generateWeekly({
        items: filtered,
        startDate: getStartOfWeek(),
        endDate: new Date().toISOString()
      })

      log.info('summarize done', {
        traceId,
        fn: 'summarize',
        meta: { markdownLen: markdown.length }
      })

      return markdown
    } catch (err) {
      log.error('summarize failed', {
        traceId,
        fn: 'summarize',
        meta: {
          error: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
          count: filtered.length
        }
      })
      return ''
    }
  })
}

// === 内部 helper (testable, 不 export) ===

/**
 * 计算本周起始 (周一 00:00) ISO date 字符串
 * 中国习惯: 周一为一周开始
 * - 当前是周一: 返回今天 (00:00)
 * - 当前是周三: 返回 2 天前 (00:00)
 * - 当前是周日: 返回 6 天前 (00:00)
 */
function getStartOfWeek(): string {
  const now = new Date()
  const dayOfWeek = now.getDay() // 0=Sun, 1=Mon, ..., 6=Sat
  const offsetToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1
  const monday = new Date(now)
  monday.setDate(now.getDate() - offsetToMonday)
  monday.setHours(0, 0, 0, 0)
  return monday.toISOString()
}
