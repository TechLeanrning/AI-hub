// src/lib/sources-llm-search.ts
// M2b-sources-llm-search: LLM 联网搜索数据源 (PRD v1.4 §8.2, module-specs/M2b)
//
// 设计要点:
// - 走 M1d searchIntel() (强制 Minimax, 因 m2.7 是唯一有 search 能力的源)
// - 3 个内置模板 (sources-search-templates.ts): 价格变化 / 官方公告兜底 / 周产品
// - 失败降级: searchIntel 抛错 (含 TOKEN_EXPIRED) → safeCall 兜底返回 []
//   不阻塞其他源 (与 M2a 同款: 单源失败不影响整条数据链)
// - 循环依赖解决: 不直接 import M3, 仅暴露 ParseFunction 类型 + searchByTemplate
//   接口, M8 stores 实施时 wire 起来 (spec §4.1)
// - 配额限制: 20 次/周, 走 shouldTriggerSearch() 守门 (spec §4.4),
//   但 v1 storage 未到位, 计数器走 localStorage 占位 (M4 实施时换 IndexedDB)
// - ?mock=sources 时直接返回 mock path, 不发调用
//
// 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { Source, SourceConfig } from '@/types/source'
import { searchIntel } from './llm-client'
import { createLogger } from './debug-logger'
import { newTraceId, withTrace } from './debug-trace'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'
import {
  PRICE_CHANGE_TEMPLATE,
  WEEKLY_PRODUCT_TEMPLATE,
  type SearchTemplate
} from './sources-search-templates'

const log = createLogger('M2b')

// === 对外接口 (spec §2) ===

export type ParseFunction = (raw: RawItem[]) => Promise<unknown[]>

export interface LLMSearchSourceOptions {
  template: SearchTemplate
  params?: Record<string, string> // 给 buildQuery 用, 可选
  maxResults?: number
  traceId?: string
}

// re-export 给上层用
export {
  PRICE_CHANGE_TEMPLATE,
  OFFICIAL_ANNOUNCEMENT_TEMPLATE,
  WEEKLY_PRODUCT_TEMPLATE,
  searchTemplates
} from './sources-search-templates'

// re-export 给上层 (M3 parser / M4 调度) 显式拿到 router 类型
export { getProvider } from './llm-client'
export type { LLMTask } from './llm-client'

// === 对外配置 (SourceConfig, 与 M2a 同款) ===

export const llmSearchSourceConfig: SourceConfig = {
  id: 'llm-search',
  interval: { hours: 24 }, // 联网配额高门槛, 1 天一次
  enabled: () => true,
  maxItems: 15, // 3 模板 × 5 results
  mockPath: '/tests/mocks/sources/llm-search-mock.json'
}

// === 配额控制 (spec §4.4) ===

const WEEKLY_LIMIT = 20
const QUOTA_KEY = 'ai-hub:llm-search:weekly-count'

/** 读本周已触发次数 (v1 走 localStorage; M4 storage 实施后换 IndexedDB) */
export function getWeeklySearchCount(): number {
  try {
    const raw = localStorage.getItem(QUOTA_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw) as { weekStart: string; count: number }
    // 周滚动: 不是同一周就清零
    const weekStart = new Date(parsed.weekStart)
    const now = new Date()
    const sameWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) < weekStart
    return sameWeek ? parsed.count : 0
  } catch {
    return 0
  }
}

/** 增加本周计数 (搜之前 +1, 实际搜失败也 +1 — 本周配额就算用掉了) */
export function bumpWeeklySearchCount(): void {
  try {
    const count = getWeeklySearchCount()
    const next = { weekStart: new Date().toISOString(), count: count + 1 }
    localStorage.setItem(QUOTA_KEY, JSON.stringify(next))
  } catch {
    // quota 满静默
  }
}

/** 触发守门: 配额未用完就允许 */
export function shouldTriggerSearch(): boolean {
  return getWeeklySearchCount() < WEEKLY_LIMIT
}

/** 测试用 — 重置配额计数 */
export function __resetWeeklyCount(): void {
  try { localStorage.removeItem(QUOTA_KEY) } catch { /* ignore */ }
}

/** 测试用 — 读配额上限 */
export const __WEEKLY_LIMIT = WEEKLY_LIMIT

// === searchByTemplate (主入口, spec §2) ===

/**
 * 按模板跑一次联网搜索, 返回 RawItem[]
 * 失败 (TOKEN_EXPIRED 等) 不抛, 走 safeCall 返回 []
 */
export async function searchByTemplate(opts: LLMSearchSourceOptions): Promise<RawItem[]> {
  const traceId = opts.traceId ?? newTraceId()
  return withTrace(traceId, async () => {
    const query = opts.template.buildQuery(opts.params ?? {})
    log.info('search start', {
      traceId,
      fn: 'searchByTemplate',
      meta: { template: opts.template.id, query }
    })

    return safeCall('M2b', 'searchByTemplate', async () => {
      const results = await searchIntel({ query, maxResults: opts.maxResults ?? 5 })
      const items = opts.template.toRawItems(results, query)
      log.info('search done', {
        traceId,
        fn: 'searchByTemplate',
        meta: { template: opts.template.id, count: items.length }
      })
      return items
    }, [])
  })
}

// === Mock loader (?mock=sources) ===

async function loadMockData(): Promise<RawItem[]> {
  const res = await fetch(llmSearchSourceConfig.mockPath!)
  if (!res.ok) throw new Error(`llm-search mock fetch ${res.status}`)
  const data = (await res.json()) as { items: RawItem[] }
  return data.items
}

// === 默认 Source 实例 (spec §2 "通用接口适配") ===

/**
 * 静态默认 Source: 跑 WEEKLY_PRODUCT_TEMPLATE 一次 (最具代表性的搜索场景),
 * 调用方也可以调 searchByTemplate(opts) 跑其他模板
 */
export const llmSearchSource: Source = {
  id: 'llm-search',
  async fetch(since: Date): Promise<RawItem[]> {
    // since 暂未用 (Minimax search 拿热结果, 不像 RSS 有时间戳过滤)
    void since
    log.info('llm-search fetch start', { fn: 'fetch', meta: { since: since.toISOString() } })

    // mock 优先 (M0 debug-url.ts 已支持)
    if (getDebugFlags().mocks.sources) {
      log.info('llm-search mock mode', { fn: 'fetch' })
      return safeCall('M2b', 'fetch-mock', () => loadMockData(), [])
    }

    // 配额守门: 本周已 ≥20 直接返空
    if (!shouldTriggerSearch()) {
      log.warn('weekly quota exceeded, skip', { fn: 'fetch' })
      return []
    }

    bumpWeeklySearchCount()

    // 默认跑 weekly product
    // since 暂未用 (Minimax search 拿热结果, 不像 RSS 有时间戳过滤)
    return searchByTemplate({
      template: WEEKLY_PRODUCT_TEMPLATE,
      maxResults: llmSearchSourceConfig.maxItems / 3, // 平分给潜在 3 模板
      traceId: newTraceId()
    })
  }
}

// === 测试用 re-export (供测试探查本周模板 id) ===
export const __test = { PRICE_CHANGE_TEMPLATE, WEEKLY_PRODUCT_TEMPLATE }
