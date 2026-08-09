// src/lib/sources-llm-search.ts
// M2b-sources-llm-search: LLM 联网搜索数据源 (PRD v1.4 §8.2, module-specs/M2b)
//
// 设计要点:
// - 走 M1d searchIntel() (v1.1.25 起走 DeepSeek Responses API 内置 web_search; v1.1.29 弃用改独立 searchWeb 博查+Tavily)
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
  DAILY_PRODUCT_TEMPLATE,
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
  DAILY_PRODUCT_TEMPLATE,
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
  maxItems: 14, // v1.1.7: 2 模板 (daily + weekly) × 7 results
  mockPath: '/tests/mocks/sources/llm-search-mock.json'
}

// === 配额控制 (spec §4.4) ===
//
// M4 接入 (2026-07-06): 同步→异步 + 走 IndexedDB meta store (多 tab 共享)
// 旧版走 localStorage + 周滚动 JSON 包装, 新版走 M4 `getMeta` / `incrementWeeklySearchCount`
// 周滚动语义保留: `resetWeeklyCountersIfNeeded` 在读/写前调一次, 跨周自动清零

import {
  getWeeklySearchCount as m4GetCount,
  incrementWeeklySearchCount,
  resetWeeklyCountersIfNeeded
} from './storage-queue'

const WEEKLY_LIMIT = 20

/** 读本周已触发次数 (M4 storage 接入后, 走 IndexedDB meta store) */
export async function getWeeklySearchCount(): Promise<number> {
  await resetWeeklyCountersIfNeeded()
  return await m4GetCount()
}

/** 增加本周计数 (搜之前 +1, 实际搜失败也 +1 — 本周配额就算用掉了) */
export async function bumpWeeklySearchCount(): Promise<void> {
  await resetWeeklyCountersIfNeeded()
  await incrementWeeklySearchCount()
}

/** 触发守门: 配额未用完就允许 (≤19 还允许, ==20 不允许) */
export async function shouldTriggerSearch(): Promise<boolean> {
  return (await getWeeklySearchCount()) < WEEKLY_LIMIT
}

/** 测试用 — 重置配额计数 (M4 走 resetWeeklyCountersIfNeeded 强制重置) */
export async function __resetWeeklyCount(): Promise<void> {
  const { setMeta } = await import('./storage-queue')
  await setMeta('weeklySearchCount', 0)
  await setMeta('lastWeeklyReset', new Date().toISOString())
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
 * v1.1.7 改: 静态默认 Source 跑 DAILY + WEEKLY 双模板 (Promise.allSettled 并行)
 * - DAILY: 注入今天日期, 给 Daily Brief 拿当天内容
 * - WEEKLY: 注入本周一~今天日期范围, 给 Weekly 拿本周内容
 * - 配额成本: 2 search/fetch × 7 day/周 = 14/周 (< WEEKLY_LIMIT=20 ✓)
 * - bumpWeeklySearchCount 只调 1 次 (per fetch 计数, 不是 per template)
 * - 调用方也可以调 searchByTemplate(opts) 跑其他模板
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
    if (!(await shouldTriggerSearch())) {
      log.warn('weekly quota exceeded, skip', { fn: 'fetch' })
      return []
    }

    // per fetch 计数 (不是 per template) - 1 次触发算 1 个配额
    await bumpWeeklySearchCount()

    // v1.1.7: 并行跑 daily + weekly, 单模板失败不影响另一个
    const perTemplateMax = Math.floor(llmSearchSourceConfig.maxItems / 2) // 14/2 = 7
    const traceId = newTraceId()
    const settled = await Promise.allSettled([
      searchByTemplate({ template: DAILY_PRODUCT_TEMPLATE, maxResults: perTemplateMax, traceId }),
      searchByTemplate({ template: WEEKLY_PRODUCT_TEMPLATE, maxResults: perTemplateMax, traceId })
    ])

    const out: RawItem[] = []
    for (const r of settled) {
      if (r.status === 'fulfilled') out.push(...r.value)
    }
    return out
  }
}

// === 测试用 re-export (供测试探查本周模板 id) ===
export const __test = { PRICE_CHANGE_TEMPLATE, DAILY_PRODUCT_TEMPLATE, WEEKLY_PRODUCT_TEMPLATE }
