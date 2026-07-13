// src/lib/parser-weekly.ts
// M3b: Weekly Insight 生成 (PRD v1.4 §4.4 + module-specs/M3b-parser-weekly.md)
// 单文件 ~140 行: 包装 M1d `generateWeekly` + 周范围计算 + Top 5 排序 + cache stub (M4 待接入)
// 不引入新依赖 (M0 锁包); 失败不静默 (周报失败用户必须知道)

import type { IntelCategory, IntelItem, WeeklyInsight } from '@/types/intel'
import { generateWeekly, WEEKLY_MIN_ITEMS } from '@/lib/llm-client'
import { createLogger } from '@/lib/debug-logger'
import { newTraceId, withTrace } from '@/lib/debug-trace'
import { safeCall } from '@/lib/debug-error-boundary'
// M4 接入 (2026-07-06): 走 IndexedDB meta store (cache) + storage-cache (loadItemsForWeek)
import { getMeta, setMeta } from '@/lib/storage-queue'
import { getIntelItemsInRange } from '@/lib/storage-cache'

const log = createLogger('M3b')

// === 对外接口 (spec §2 + 用户 2026-07-06 拍板 B 方案) ===

// v1.1.1 改: WeeklyInsight 移到 src/types/intel.ts (全项目 import path 统一)
//   这里 re-export 保持旧代码 (lib/parser-weekly) 的 import 不破
export type { WeeklyInsight }

export interface GenerateWeeklyOptions {
  weekStart?: string // 默认上周一
  weekEnd?: string // 默认上周日
  traceId?: string // 默认 newTraceId
  customItems?: IntelItem[] // 自定义输入 (测试 + cache miss 时使用)
}

/**
 * 生成 Weekly Insight (周报)
 * @param options - 周范围 + traceId + 自定义输入
 * @returns WeeklyInsight (含 markdown + meta)
 * @throws M1d `generateWeekly` 失败时透传 (不静默 — 周报失败用户必须知道)
 */
export async function generateWeeklyInsight(
  options: GenerateWeeklyOptions = {}
): Promise<WeeklyInsight> {
  const traceId = options.traceId ?? newTraceId()
  return withTrace(traceId, async () => {
    const { weekStart, weekEnd } =
      options.weekStart && options.weekEnd
        ? { weekStart: options.weekStart, weekEnd: options.weekEnd }
        : getLastWeekRange()

    log.info('weekly start', {
      traceId,
      fn: 'generateWeeklyInsight',
      meta: { weekStart, weekEnd }
    })

    // 拉取数据: 测试用 customItems, 否则 v1 stub 返 [] (等 M4 接入)
    const items = options.customItems ?? (await loadItemsForWeek(weekStart, weekEnd))

    if (items.length < WEEKLY_MIN_ITEMS) {
      log.warn('too few items for weekly', {
        traceId,
        fn: 'generateWeeklyInsight',
        meta: { count: items.length, min: WEEKLY_MIN_ITEMS }
      })
    }

    // 调 M1d generateWeekly (LLM 步骤 + 重试 + JSON 解析在 M1d 内部)
    // 失败透传 — 周报失败用户必须知道
    const markdown = await generateWeekly({
      items,
      startDate: weekStart,
      endDate: weekEnd
    })

    const insight: WeeklyInsight = {
      id: crypto.randomUUID(),
      weekStart,
      weekEnd,
      markdown,
      meta: {
        itemCount: items.length,
        byCategory: countByCategory(items),
        topItems: items
          .slice()
          .sort((a, b) => (b.user_score_override ?? b.score) - (a.user_score_override ?? a.score))
          .slice(0, 5)
      },
      generated_at: new Date().toISOString(),
      traceId
    }

    log.info('weekly done', {
      traceId,
      fn: 'generateWeeklyInsight',
      meta: { itemCount: insight.meta.itemCount, markdownLen: markdown.length }
    })

    // v1.1.1 改: 每个 generate 都写缓存 (之前只 getOrGenerate 写, 导致 store.generate 后
    //   loadAll 读不到 → 默认视图空, 必须再点一次生成才看到 — 见 handoff M8-stores §3)
    //   safeCall 兜底, 写失败不影响主流程 (用户已拿到本周报)
    await cacheWeeklyInsight(insight)

    return insight
  })
}

/**
 * 缓存命中 → 直接返; miss → 调 generateWeeklyInsight + 写缓存
 *
 * v1.1.1 改: generateWeeklyInsight 内部已写缓存 (修复 loadAll 空问题),
 *   这里不再重复 setFn 调用 — 保留 cacheHooks.get 仅用于"预注入缓存"测试场景
 * @param weekStart - 周一 ISO date
 * @param weekEnd - 周日 ISO date
 * @param options - traceId + customItems (不含 week 范围, 已由参数传入)
 * @param cacheHooks - (测试用) 覆盖 getCachedWeeklyInsight (绕过 ES module live binding 限制)
 */
export async function getOrGenerateWeeklyInsight(
  weekStart: string,
  weekEnd: string,
  options: Omit<GenerateWeeklyOptions, 'weekStart' | 'weekEnd'> = {},
  cacheHooks?: {
    get?: typeof getCachedWeeklyInsight
  }
): Promise<WeeklyInsight> {
  const cacheKey = weeklyCacheKey(weekStart, weekEnd)
  log.debug('cache lookup', { fn: 'getOrGenerateWeeklyInsight', meta: { cacheKey } })

  const getFn = cacheHooks?.get ?? getCachedWeeklyInsight

  const cached = await getFn(weekStart, weekEnd)
  if (cached) {
    log.info('cache hit', { fn: 'getOrGenerateWeeklyInsight', meta: { cacheKey } })
    return cached
  }

  log.info('cache miss', { fn: 'getOrGenerateWeeklyInsight', meta: { cacheKey } })
  // v1.1.1 改: generateWeeklyInsight 内部已写缓存 (修复 loadAll 空问题), 这里不再 setFn 避免重复写
  const fresh = await generateWeeklyInsight({ ...options, weekStart, weekEnd })
  return fresh
}

// === 缓存 helper (M4 待接入, v1 stub) ===

/**
 * TODO: M4 storage 接入后实装 (走 PRD §10.11 接口变更协议)
 * 当前 v1 stub 返 null (cache miss), 写明 TODO 等 M4 实施时替换
 * @internal
 */
/**
 * 查缓存 (M4 接入 2026-07-06: 走 IndexedDB meta store)
 * @internal
 */
export async function getCachedWeeklyInsight(
  weekStart: string,
  weekEnd: string
): Promise<WeeklyInsight | null> {
  return safeCall('M3b', 'getCachedWeeklyInsight', async () => {
    // v1.1.1 改: getMeta 没泛型, cast 收窄 (getMeta 返 unknown → WeeklyInsight)
    const stored = await getMeta(
      `weekly:${weeklyCacheKey(weekStart, weekEnd)}`
    )
    return (stored as WeeklyInsight | null) ?? null
  }, null)
}

/**
 * 写缓存 (M4 接入 2026-07-06: 走 IndexedDB meta store)
 * @internal
 */
export async function cacheWeeklyInsight(insight: WeeklyInsight): Promise<void> {
  await safeCall('M3b', 'cacheWeeklyInsight', async () => {
    await setMeta(
      `weekly:${weeklyCacheKey(insight.weekStart, insight.weekEnd)}`,
      insight
    )
  }, undefined)
}

/** 缓存键: (weekStart, weekEnd) 唯一 — spec §6 锁定 */
export function weeklyCacheKey(weekStart: string, weekEnd: string): string {
  return `${weekStart}__${weekEnd}`
}

// === 内部 helper (testable, 不 export) ===

/**
 * 计算"上周一~上周日"的 ISO date 范围
 * 中国习惯: 周一为一周开始, 周日为结束
 * - 当前是周一: 上周 = 上周一~上周日 (offset 7)
 * - 当前是周日: 上周 = 上周一~上周日 (offset 6+7=13)
 * - 当前是周三: 上周 = 上周一~上周日 (offset 2+7=9)
 */
function getLastWeekRange(): { weekStart: string; weekEnd: string } {
  const now = new Date()
  const dayOfWeek = now.getDay() // 0=Sun, 1=Mon, ..., 6=Sat
  // 距上周一的天数: 周一=7, 周二=8, ..., 周日=6+7=13
  const offsetToLastMonday = dayOfWeek === 0 ? 6 + 7 : dayOfWeek - 1 + 7
  const lastMonday = new Date(now)
  lastMonday.setDate(now.getDate() - offsetToLastMonday)
  const lastSunday = new Date(lastMonday)
  lastSunday.setDate(lastMonday.getDate() + 6)
  return {
    weekStart: lastMonday.toISOString().split('T')[0]!,
    weekEnd: lastSunday.toISOString().split('T')[0]!
  }
}

/** 5 分类计数, Record<IntelCategory, number> 初始化全 0 */
function countByCategory(items: IntelItem[]): Record<IntelCategory, number> {
  const counts: Record<IntelCategory, number> = { L0: 0, L1: 0, L2: 0, L3: 0, L4: 0 }
  for (const item of items) counts[item.category]++
  return counts
}

/**
 * 拉取指定周的所有 IntelItem
 * M4 接入 (2026-07-06): 调 M4 getIntelItemsInRange(weekStart, weekEnd)
 * safeCall 兜底返 [], 失败不会让主流程炸
 */
async function loadItemsForWeek(weekStart: string, weekEnd: string): Promise<IntelItem[]> {
  return safeCall(
    'M3b',
    'loadItemsForWeek',
    async () => {
      return await getIntelItemsInRange(weekStart, weekEnd)
    },
    []
  )
}
