// src/lib/parser-weekly.ts
// M3b: Weekly Insight 生成 (PRD v1.4 §4.4 + module-specs/M3b-parser-weekly.md)
// 单文件 ~140 行: 包装 M1d `generateWeekly` + 周范围计算 + Top 5 排序 + cache stub (M4 待接入)
// 不引入新依赖 (M0 锁包); 失败不静默 (周报失败用户必须知道)
//
// v2 (2026-07-21): loadItemsForWeek 加 events fallback
//   - v2 默认 triggerFetchV2 只写 events 不写 intel -> 周报读 intel 0 条 -> LLM 返空
//   - 修: loadItemsForWeek 先读 intel (v1), 不足再读 events (v2) 并转 IntelItem 合并
//   - 转换: Event.{title,summary,category,why_it_matters,final_score} -> IntelItem 同名字段
//   - 派生: impact_area 从 impact 4 维 >= 7 阈值; time_sensitivity 从 timeframe 映射

import type { IntelCategory, IntelItem, WeeklyInsight } from '@/types/intel'
import type { Event } from '@/types/event'
import { generateWeekly, WEEKLY_MIN_ITEMS } from '@/lib/llm-client'
import { createLogger } from '@/lib/debug-logger'
import { newTraceId, withTrace } from '@/lib/debug-trace'
import { safeCall } from '@/lib/debug-error-boundary'
// M4 接入 (2026-07-06): 走 IndexedDB meta store (cache) + storage-cache (loadItemsForWeek)
import { getMeta, setMeta } from '@/lib/storage-queue'
import { getIntelItemsInRange, getEventsInRange } from '@/lib/storage-cache'
// v1.1.39: GitHub 周报板块数据层
import { fetchGitHubWeeklyStats } from '@/lib/sources-github-weekly'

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
  // v1.1.39: 是否拉取 GitHub 周报板块 (Settings 开关; 默认 true)
  enableGithubStats?: boolean
  /** v1.1.43: 流式输出回调 — 透传 M1d generateWeekly (周报边生成边实时渲染) */
  onDelta?: (text: string) => void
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
    let weekStart: string
    let weekEnd: string
    let items: IntelItem[]
    let usedFallback = false

    if (options.weekStart && options.weekEnd) {
      // 显式范围 (测试 + M6 UI 手动选周) — 不走 fallback
      weekStart = options.weekStart
      weekEnd = options.weekEnd
      items = options.customItems ?? (await loadItemsForWeek(weekStart, weekEnd))
    } else if (options.customItems) {
      // 测试场景 (无显式范围): 默认用上周 (向后兼容 — 旧 case 1/1b/6 默认行为)
      const last = getLastWeekRange()
      weekStart = last.weekStart
      weekEnd = last.weekEnd
      items = options.customItems
    } else {
      // 生产默认 (用户不指定 week, 也不传 customItems): 本周 → 上周 fallback
      // v1.1.1 改 (per proposal 2026-07-13-weekly-default-fallback):
      //   - 周一首次用户 IntelItem 都在本周 → 上周空 → 旧实现返空周报 (挫败)
      //   - 本周 ≥3 条 → 用本周 (主路径); <3 → fallback 上周; 双周都 <3 → 用本周 + warn
      const picked = await pickWeekRangeWithFallback(
        getCurrentWeekRange(),
        getLastWeekRange(),
        loadItemsForWeek
      )
      weekStart = picked.weekStart
      weekEnd = picked.weekEnd
      items = picked.items // 复用 fetchRange 结果, 不再二次调 loadItemsForWeek
      usedFallback = picked.usedFallback
    }

    log.info('weekly start', {
      traceId,
      fn: 'generateWeeklyInsight',
      meta: { weekStart, weekEnd, usedFallback }
    })

    if (items.length < WEEKLY_MIN_ITEMS) {
      log.warn('too few items for weekly', {
        traceId,
        fn: 'generateWeeklyInsight',
        meta: { count: items.length, min: WEEKLY_MIN_ITEMS, weekStart, weekEnd, usedFallback }
      })
    }

    // 调 M1d generateWeekly (LLM 步骤 + 重试 + JSON 解析在 M1d 内部)
    // 失败透传 — 周报失败用户必须知道
    // v1.1.43: onDelta 传入时走 SSE 流式路径 (2 参调用); 不传保持 1 参非流式 (行为与旧版一致)
    const weeklyReq = {
      items,
      startDate: weekStart,
      endDate: weekEnd
    }
    const markdown = options.onDelta
      ? await generateWeekly(weeklyReq, { onDelta: options.onDelta })
      : await generateWeekly(weeklyReq)

    // v1.1.39: GitHub 周报板块 (language 占比 + 万星 Top3)
    // - 开关关闭 → 不拉取 (省 GitHub 配额)
    // - 拉取/聚合失败 → safeCall 兜底 + null 归一为 undefined, 不阻塞周报主流程
    let github: WeeklyInsight['meta']['github']
    if (options.enableGithubStats !== false) {
      github = (await safeCall(
        'M3b',
        'generateWeeklyInsight.githubStats',
        () => fetchGitHubWeeklyStats(weekStart, weekEnd),
        null
      )) ?? undefined
    }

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
          .slice(0, 5),
        github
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
 * 计算"本周一~今天"的 ISO date 范围
 * - 周一 (weekStart=今天, weekEnd=今天): 1 天窗口, 用户首次装就跑有数据
 * - 周日 (weekStart=周一, weekEnd=今天=周日): 7 天窗口
 * - 周三 (weekStart=周一, weekEnd=今天=周三): 3 天窗口
 *
 * v1.1.1 新增 (per proposal 2026-07-13-weekly-default-fallback):
 *   与 `getLastWeekRange` 对比 — "本周" = 本周一~今天 (动态 end),
 *   "上周" = 上周一~上周日 (固定 end=Sunday)
 */
function getCurrentWeekRange(): { weekStart: string; weekEnd: string } {
  const now = new Date()
  const dayOfWeek = now.getDay() // 0=Sun, 1=Mon, ..., 6=Sat
  // 距本周一的天数: 周一=0, 周二=1, ..., 周六=5, 周日=6
  const offsetToThisMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1
  const thisMonday = new Date(now)
  thisMonday.setDate(now.getDate() - offsetToThisMonday)
  // weekEnd = 今天 (本周未结束, 不补到周日 — 数据是"本周累积" 而非"上周累积")
  return {
    weekStart: thisMonday.toISOString().split('T')[0]!,
    weekEnd: now.toISOString().split('T')[0]!
  }
}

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

/**
 * v1.1.1 新增 (per proposal 2026-07-13-weekly-default-fallback):
 *   本周 → 上周 fallback 决策
 *
 * 决策表 (WEEKLY_MIN_ITEMS = 3):
 * | 本周 count | 上周 count | 选哪个 | log |
 * |---|---|---|---|
 * | ≥ 3 | 任意 | 本周 | (无额外日志) |
 * | < 3 | ≥ 3 | 上周 | `info: weekly fallback to last week` |
 * | < 3 | < 3 | 本周 | `warn: both weeks insufficient, using current week` |
 *
 * @param current - 本周范围 (本周一~今天)
 * @param last - 上周范围 (上周一~上周日)
 * @param fetchRange - 拉取函数 (testable: 测试可注入 mock, 默认 = loadItemsForWeek)
 * @returns 选中的范围 + 该范围的 items + 是否 fallback
 */
async function pickWeekRangeWithFallback(
  current: { weekStart: string; weekEnd: string },
  last: { weekStart: string; weekEnd: string },
  fetchRange: (start: string, end: string) => Promise<IntelItem[]>
): Promise<{
  weekStart: string
  weekEnd: string
  items: IntelItem[]
  usedFallback: boolean
}> {
  const currentItems = await fetchRange(current.weekStart, current.weekEnd)
  if (currentItems.length >= WEEKLY_MIN_ITEMS) {
    return { ...current, items: currentItems, usedFallback: false }
  }

  const lastItems = await fetchRange(last.weekStart, last.weekEnd)
  if (lastItems.length >= WEEKLY_MIN_ITEMS) {
    log.info('weekly fallback to last week', {
      fn: 'pickWeekRangeWithFallback',
      meta: {
        currentCount: currentItems.length,
        lastCount: lastItems.length,
        currentRange: current,
        lastRange: last
      }
    })
    return { ...last, items: lastItems, usedFallback: true }
  }

  // 双周都不足 → 用本周 (LLM 自行处理空数据, 输出"无数据"周报, 与既有 0 条行为一致)
  log.warn('weekly: both weeks insufficient, using current week', {
    fn: 'pickWeekRangeWithFallback',
    meta: {
      currentCount: currentItems.length,
      lastCount: lastItems.length,
      currentRange: current,
      lastRange: last,
      minRequired: WEEKLY_MIN_ITEMS
    }
  })
  return { ...current, items: currentItems, usedFallback: false }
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
 *
 * v2 (2026-07-21): 加 events fallback
 *   - v2 默认 triggerFetchV2 只写 events 不写 intel -> 单读 intel 周报 0 条 -> LLM 返空
 *   - 修: 先读 intel (v1 path), 再读 events (v2 path) 转 IntelItem 合并
 *   - 合并策略: 不去重 (intel 与 events 是不同 id 空间, 同事件可能既在 intel 也在 events, 但用户切模式时不会同时写两层)
 *   - 转换: eventsToIntelItems 派生 impact_area / time_sensitivity
 */
async function loadItemsForWeek(weekStart: string, weekEnd: string): Promise<IntelItem[]> {
  return safeCall(
    'M3b',
    'loadItemsForWeek',
    async () => {
      const intelItems = await getIntelItemsInRange(weekStart, weekEnd)
      const events = await getEventsInRange(weekStart, weekEnd)
      const eventsAsIntel = eventsToIntelItems(events)
      if (events.length > 0) {
        log.info('weekly items: intel + events fallback', {
          fn: 'loadItemsForWeek',
          meta: { intelCount: intelItems.length, eventCount: events.length, mergedCount: intelItems.length + eventsAsIntel.length }
        })
      }
      return [...intelItems, ...eventsAsIntel]
    },
    []
  )
}

/**
 * v2 (2026-07-21): Event -> IntelItem 转换 (weekly LLM 输入兼容)
 * - 周报 LLM prompt 期望 IntelItem 结构, v2 默认模式只有 events, 需转换
 * - 字段映射: title/summary/category/why_it_matters 直接复用
 * - 派生字段:
 *   - score: final_score (event-ranker 加权, 范围 1-10 与 IntelItem.score 一致)
 *   - impact_area: impact 4 维中 >= 7 的维度 (高影响领域)
 *   - time_sensitivity: timeframe 映射 (today/this_week=short, this_month=medium, watch=long)
 *   - url/source: 取 sources[0].raw (事件主源)
 *   - published_at: first_seen (事件首次发现时间)
 *   - fetched_at/ai_processed_at: evaluated_at (事件评估时间)
 * - meta.fromEvent 标记, 便于调试 + 后续真要分流时不混淆
 */
function eventsToIntelItems(events: Event[]): IntelItem[] {
  return events.map((evt) => {
    const primarySource = evt.sources[0]?.raw
    const impact_area: IntelItem['impact_area'] = []
    if (evt.impact.model >= 7) impact_area.push('model')
    if (evt.impact.tool >= 7) impact_area.push('tool')
    if (evt.impact.cost >= 7) impact_area.push('cost')
    if (evt.impact.ecosystem >= 7) impact_area.push('ecosystem')

    const time_sensitivity: IntelItem['time_sensitivity'] =
      evt.timeframe === 'today' || evt.timeframe === 'this_week'
        ? 'short'
        : evt.timeframe === 'this_month'
          ? 'medium'
          : 'long'

    return {
      id: evt.id,
      source: primarySource?.source ?? 'llm-search',
      external_id: evt.id,
      title: evt.title,
      url: primarySource?.url ?? '',
      snippet: evt.summary,
      published_at: evt.first_seen,
      meta: { fromEvent: true, event_id: evt.id, source_count: evt.source_count },
      category: evt.category,
      summary: evt.summary,
      why_it_matters: evt.why_it_matters,
      impact_area,
      time_sensitivity,
      score: evt.final_score,
      fetched_at: evt.evaluated_at,
      ai_processed_at: evt.evaluated_at
    } satisfies IntelItem
  })
}
