// src/stores/intel.store.ts
// M8: 情报 store (PRD v1.4 §11 + module-specs/M8-stores.md §4.1)
// 调度: triggerFetch 触发所有 source -> 入队 -> consumeBatch(32) -> 入库 -> load
// 不缓存历史: 每次 triggerFetch 重新触发, loadFromStorage 读 IndexedDB
//
// v2 (2026-07-21, proposal §2.5.2): 双层共存, URL ?legacy=classify 切换流程
//   - 默认 (v2): 5 源 -> clusterEvents -> rankEvents -> setCachedEvents -> loadEventsFromStorage
//   - ?legacy=classify (v1): 3 源 -> 入队 -> consumeBatch(32) -> classify -> setCachedIntel -> loadFromStorage
//   - 两条流程互斥 (单次 triggerFetch 只走一条), 但 IDB 双 store 共存 (insight 详情仍可读 intel)

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { IntelCategory, IntelItem, RawItem } from '@/types/intel'
import type { Event } from '@/types/event'
import { createLogger } from '@/lib/debug-logger'
import { withTrace, newTraceId } from '@/lib/debug-trace'
import { safeCall } from '@/lib/debug-error-boundary'
import { classify } from '@/lib/parser-classify'
import { clusterEvents } from '@/lib/event-cluster'
import { rankEvents } from '@/lib/event-ranker'
import { githubTrendingSource } from '@/lib/sources-github'
import { officialBlogsSource } from '@/lib/sources-blogs'
import { llmSearchSource } from '@/lib/sources-llm-search'
import { rssMirrorSource } from '@/lib/rss-mirror'
import { tavilySource } from '@/lib/sources-tavily'
import {
  enqueueRawItem,
  getNextQueued,
  markProcessing,
  markDone,
  markFailed,
  getQueueStats
} from '@/lib/storage-queue'
import {
  setCachedIntel,
  getIntelItemsInRange,
  upsertEventsBySignature,
  getEventsInRange,
  getSeenRawUrls,
  normalizeRawUrl
} from '@/lib/storage-cache'
import { useConfigStore } from './config.store'

// v1.1.6 (2026-07-20): 3 源 (github + llm-search + blogs umbrella) × maxItems 配置见各 source
//       llm-search 有独立 weekly quota (sources-llm-search.ts __WEEKLY_LIMIT), 不完全受 batch 限制
//       紧耦合: 加源 / 改 maxItems 时这里要同步 (或抽常量走 §10.11)
const DAILY_BATCH_SIZE = 32

// v2 (2026-07-21): 5 源融合 (proposal §2.2)
//   - github: GitHub Trending (4 个 AI 主题)
//   - llm-search: 豆包 web_search (有 weekly quota)
//   - blogs: 4 个 RSS 子源 (leiphone/oschina/36kr/deepmind) 聚合
//   - rss-mirror: 4 个官方源 (openai/deepmind/arxiv/hf-trending) 反代
//   - tavily: AI 友好搜索 API (2 个 query, 每个最多 4 条)
const ALL_V2_SOURCES = [githubTrendingSource, llmSearchSource, officialBlogsSource, rssMirrorSource, tavilySource] as const

// v1 legacy sources (?legacy=classify 用, 保持 v1.1.6 行为不变)
const ALL_V1_SOURCES = [githubTrendingSource, llmSearchSource, officialBlogsSource] as const

const log = createLogger('M8-intel')

/**
 * 检测 URL 是否带 ?legacy=classify (v1 流程开关)
 * - 浏览器: 读 window.location.search
 * - 测试/SSR: 无 window, 返 false (默认走 v2)
 * @returns true=走 v1 classify 流程, false=走 v2 event 流程
 */
function useLegacyClassify(): boolean {
  if (typeof window === 'undefined' || !window.location) return false
  const params = new URLSearchParams(window.location.search)
  return params.get('legacy') === 'classify'
}

/**
 * v1.1.43 (2026-08-02): 跨日增量过滤 — 只保留未处理过的 raw
 * - 背景: 每天 3AM 抓取窗口 7 天, 已入库的 raw 下轮还会重新抓回; 重复跑
 *   entity_extract + event_rank 浪费 LLM 配额。过滤掉已处理的, 只对新条目做 LLM
 * - 归一化: 与 parser-classify dedupeByUrl / storage-cache normalizeRawUrl 同规则
 *   (host+pathname 小写去 trailing slash), seen 集合由 getSeenRawUrls() 提供同款 key
 * - 保持原顺序 (allRaw 顺序不变, 聚类/评估语义不受影响)
 * - 失败隔离: 此函数纯同步无 IO, 不抛; seen 为空 → 全量通过 (等价旧行为)
 *
 * @param raws 本轮抓取的全部 raw
 * @param seen 已处理 raw URL 集合 (normalized key, getSeenRawUrls 输出)
 * @returns 只含新增 raw 的子集 (空 = 全量已处理, 上层跳过 LLM 直接 return)
 */
export function filterUnseenRaw(raws: RawItem[], seen: Set<string>): RawItem[] {
  return raws.filter((raw) => !seen.has(normalizeRawUrl(raw.url)))
}

/**
 * Intel store: state + actions
 * - items: 内存中的情报列表 (来自 IndexedDB, 最近 7 天, v1 文章级)
 * - events: 内存中的事件列表 (来自 IndexedDB, 最近 7 天, v2 事件级, 默认渲染)
 * - triggerFetch: 拉 source -> (v2: cluster+rank | v1: 入队+classify) -> 入库 -> reload
 * - overrideScore: 用户改分数, 写回 IndexedDB
 * - classifyPending: 手动补处理 (consumeBatch 单次拉 N 条, v1 流程专用)
 */
export const useIntelStore = defineStore('intel', () => {
  const items = ref<IntelItem[]>([])
  const events = ref<Event[]>([])
  const loading = ref(false)
  const lastFetchAt = ref<string | null>(null)
  const queueStats = ref({ pending: 0, processing: 0, done: 0, failed: 0, total: 0 })

  // 暴露 config (供 enabledSources 读取, v1.1.16 源开关真接入)
  const config = useConfigStore()

  /**
   * 触发一次抓取
   * - v2 默认: 5 源 -> clusterEvents -> rankEvents -> setCachedEvents -> loadEventsFromStorage
   * - v1 ?legacy=classify: 3 源 -> 入队 -> consumeBatch(32) -> classify -> setCachedIntel -> loadFromStorage
   *
   * v2 配额代价 (proposal §6):
   *   - entity_extract: 32 条 / batch=10 = 4 次, 每次 ~1k token ≈ 4k
   *   - embedding: 5-10 个代表, 1 次 ≈ 1k
   *   - event_rank: 5-10 个 / batch=10 = 1 次, ~1.5k
   *   - 合计 ~6.5k token/轮, 3 轮/天 = ~20k/月 (Minimax 配额内)
   */
  async function triggerFetch(): Promise<void> {
    const traceId = newTraceId()
    const legacy = useLegacyClassify()
    loading.value = true
    try {
      await withTrace(traceId, async () => {
        log.info('triggerFetch start', { traceId, meta: { mode: legacy ? 'v1-classify' : 'v2-event' } })

        if (legacy) {
          await triggerFetchV1(traceId)
        } else {
          await triggerFetchV2(traceId)
        }

        lastFetchAt.value = new Date().toISOString()
      })
    } finally {
      loading.value = false
      // 刷新 queue stats (UI 显示, v1 流程才有意义; v2 不入队但也不报错)
      queueStats.value = await getQueueStats()
      // 只加载当前模式需要的那一侧 (省一次 IDB 读, 与 BriefView.onMounted 同逻辑)
      if (legacy) {
        await loadFromStorage()
      } else {
        await loadEventsFromStorage()
      }
    }
  }

  /**
   * v2 事件流: 5 源 -> clusterEvents -> rankEvents -> setCachedEvents
   * - 失败兜底: 任一 source 失败用 try/catch 吞, 不阻塞; clusterEvents/rankEvents 失败 safeCall 返 []
   * - 不入队 (跳过 storage-queue, 直接过 cluster + rank)
   * - 不写 intel store (双层共存, v2 只写 events; v1 ?legacy=classify 才写 intel)
   */
  async function triggerFetchV2(traceId: string): Promise<void> {
    // v1.1.16: 源开关过滤 (Settings → 数据源, 关掉的源不抓)
    const sources = ALL_V2_SOURCES.filter((s) => config.enabledSources[s.id] !== false)

    // 1. 拉启用的 source — v1.1.33: 顺序 await → Promise.all 并行 (用户反馈"抓取太慢";
    //   各源内部 safeCall 独立, 并行不相互阻塞; 总耗时 = 最慢单源而非 5 源之和)
    // v1.1.31: 抓取窗口 24h → 7 天 (用户反馈 Today's Pick 过时; 数据源均支持长 since)
    //   每天凌晨 3 点抓一次 → 覆盖当天 + 最近一周, 事件不因错过窗口丢失
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    const sourceResults = await Promise.all(
      sources.map((source) =>
        source.fetch(since)
          .then((raw) => {
            log.info('source done', {
              traceId,
              meta: { source: source.id, count: raw.length }
            })
            return raw
          })
          .catch((err) => {
            log.error('source failed', {
              traceId,
              meta: { source: source.id, err: String(err) }
            })
            return [] as RawItem[]
          })
      )
    )
    const allRaw: RawItem[] = sourceResults.flat()
    log.info('all v2 sources done', {
      traceId,
      meta: { totalRaw: allRaw.length }
    })

    // 2. 增量过滤 (v1.1.43): 跨日抓取跳过已处理 raw — 7 天窗口内 events store 已收录的
    //    URL 不再跑 entity_extract + event_rank, 只对新条目做 LLM (省配额省时间)
    //    getSeenRawUrls 内部 safeCall, 失败返空 Set → 等价全量抓取 (失败隔离不破坏旧行为)
    const seenRawUrls = await getSeenRawUrls()
    const freshRaw = filterUnseenRaw(allRaw, seenRawUrls)
    const skippedCount = allRaw.length - freshRaw.length
    if (freshRaw.length === 0) {
      log.info('incremental: all raw already processed', {
        traceId,
        meta: { totalRaw: allRaw.length, skipped: skippedCount }
      })
      return
    }
    log.info('incremental filter done', {
      traceId,
      meta: { totalRaw: allRaw.length, freshRaw: freshRaw.length, skipped: skippedCount }
    })

    // 3. 聚类 (LLM entity_extract + signature + embedding 兜底)
    const candidates = await safeCall(
      'M8-intel',
      'triggerFetchV2.clusterEvents',
      () => clusterEvents(freshRaw, traceId),
      []
    )
    log.info('clusterEvents done', {
      traceId,
      meta: { rawCount: freshRaw.length, candidateCount: candidates.length }
    })

    // 4. 评估 (LLM event_rank + impact + final_score)
    const events = await safeCall(
      'M8-intel',
      'triggerFetchV2.rankEvents',
      () => rankEvents(candidates, { traceId, topN: 10 }),
      []
    )
    log.info('rankEvents done', {
      traceId,
      meta: { candidateCount: candidates.length, eventCount: events.length }
    })

    // 5. 入库 (Top 10 一次性写, v1.1.16 跨轮去重: 同 signature 覆盖保留旧 id)
    if (events.length > 0) {
      await upsertEventsBySignature(events)
    }
  }

  /**
   * v1 classify 流程 (?legacy=classify 用, 保持 v1.1.6 行为不变)
   * - 4 源 -> 入队 -> consumeBatch(32) 一次性 classify -> 入库
   * - 配额代价: 32 条 × ~70 token ≈ 2.2k token/轮, 3 轮/天 ≈ 200k/月
   */
  async function triggerFetchV1(traceId: string): Promise<void> {
    // v1.1.16: 源开关过滤 (v1 legacy 同款)
    const sources = ALL_V1_SOURCES.filter((s) => config.enabledSources[s.id] !== false)

    // 1. 拉所有 source — v1.1.33: 并行 (与 V2 对齐)
    // v1.1.31: 抓取窗口 24h → 7 天 (与 V2 对齐)
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    const sourceResults = await Promise.all(
      sources.map((source) =>
        source.fetch(since)
          .then((raw) => {
            log.info('source done', {
              traceId,
              meta: { source: source.id, count: raw.length }
            })
            return raw
          })
          .catch((err) => {
            log.error('source failed', {
              traceId,
              meta: { source: source.id, err: String(err) }
            })
            return [] as RawItem[]
          })
      )
    )
    const allRaw: RawItem[] = sourceResults.flat()
    log.info('all v1 sources done', {
      traceId,
      meta: { totalRaw: allRaw.length }
    })

    // 2. 入队 (M4 内部去重 + 32 条上限)
    for (const raw of allRaw) {
      await enqueueRawItem(raw, 5) // priority 5 默认
    }

    // 3. 一次性 consumeBatch(32) (v1.1 改: 取代 v1.0 的 consumeOne 拉 1 条)
    const consumed = await consumeBatch(traceId, DAILY_BATCH_SIZE)
    log.info('triggerFetchV1 done', {
      traceId,
      meta: { enqueued: allRaw.length, consumed }
    })
  }

  /**
   * v1.1 改: 一次性消费 N 条 (取代 v1.0 的 consumeOne 循环)
   * - 取 N 条 -> mark processing -> 一次性 classify -> 逐条 setCachedIntel + markDone/markFailed
   * - classify 失败时, 整批 markFailed (后续 v2 改进: 失败隔离到单条)
   * @returns 成功 classify + 入库的条数
   */
  async function consumeBatch(traceId: string, limit: number): Promise<number> {
    const queue = await getNextQueued(limit)
    if (queue.length === 0) return 0
    for (const item of queue) {
      await markProcessing(item.id)
    }

    try {
      const raws = queue.map((q) => q.raw)
      const { intelItems, failed } = await classify(raws, { traceId })
      for (const intel of intelItems) {
        await setCachedIntel(intel)
      }
      // 失败条目 markFailed (按 queue.id 找)
      for (const failRaw of failed) {
        const failQueueItem = queue.find((q) => q.raw.url === failRaw.url)
        if (failQueueItem) {
          await markFailed(failQueueItem.id, 'classify failed')
        }
      }
      // 成功条目 markDone (失败条目已 markFailed)
      const successQueueItems = queue.filter(
        (q) => !failed.some((f) => f.url === q.raw.url)
      )
      for (const ok of successQueueItems) {
        await markDone(ok.id)
      }
      log.info('consumeBatch done', {
        traceId,
        meta: { consumed: queue.length, success: intelItems.length, failed: failed.length }
      })
      return intelItems.length
    } catch (err) {
      // 整体失败 (M1d LLM 抛异常) -> 整批 markFailed
      for (const item of queue) {
        await markFailed(item.id, String(err))
      }
      log.error('consumeBatch failed', {
        traceId,
        meta: { count: queue.length, err: String(err) }
      })
      return 0
    }
  }

  /**
   * v1.1.39: 今日是否已有数据 (数据维度, 供 Brief 自动抓取去重用)
   * - 本地自然日 00:00 ~ now 范围查 IndexedDB (v2: events.evaluated_at / v1: intel.fetched_at)
   * - 今天有数据 → 返回 true, 调用方跳过自动抓取 (省 LLM 配额)
   * - 与 lastFetchAt 时间维度互补: prefetch 合并不更新 lastFetchAt, 数据维度判断更准
   */
  async function hasTodayData(): Promise<boolean> {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const todayStart = start.toISOString()
    const now = new Date().toISOString()
    const legacy = useLegacyClassify()
    if (legacy) {
      const items = await getIntelItemsInRange(todayStart, now)
      return items.length > 0
    }
    const events = await getEventsInRange(todayStart, now)
    return events.length > 0
  }

  /**
   * v1.1 改: 手动补处理 - 走 consumeBatch 单次拉 N 条 (取代 v1.0 循环 consumeOne)
   * @param limit - 本次最多处理多少条 (默认 5)
   * @returns 实际处理成功的条数
   */
  async function classifyPending(limit = 5): Promise<number> {
    const traceId = newTraceId()
    const count = await consumeBatch(traceId, limit)
    queueStats.value = await getQueueStats()
    await loadFromStorage()
    return count
  }

  /**
   * 从 IndexedDB 加载最近 7 天 IntelItem 到内存 (v1 文章级)
   */
  async function loadFromStorage(): Promise<void> {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const end = new Date().toISOString()
    items.value = await getIntelItemsInRange(since, end)
  }

  /**
   * v2: 从 IndexedDB 加载最近 7 天 Event 到内存 (事件级, BriefView 默认渲染)
   * - 按 evaluated_at 范围查 (不按 final_score, 因为 loadFromStorage 同样按 fetched_at 范围)
   * - 范围内的 events 在前端再按 final_score desc 排 (EventList 内做)
   */
  async function loadEventsFromStorage(): Promise<void> {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const end = new Date().toISOString()
    events.value = await getEventsInRange(since, end)
  }

  /**
   * 按 id 查单条情报 (M9 L2 扩展, 给 InsightDetailView 用)
   * - 扫最近 7 天 IntelItem, 找到返该 item, miss 返 null
   * - v1 简化: 全表扫描, 跟 M9 spec §4.7 一致; v2 加索引
   * @param id - IntelItem.id (本地生成 UUID)
   * @returns 命中返 IntelItem, miss 返 null
   */
  async function getById(id: string): Promise<IntelItem | null> {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const end = new Date().toISOString()
    const items = await getIntelItemsInRange(since, end)
    return items.find((i) => i.id === id) ?? null
  }

  /**
   * v2: 按 id 查单条 Event (扫最近 7 天, 给 EventDetailView 用)
   * @param id - Event.id
   * @returns 命中返 Event, miss 返 null
   */
  async function getEventById(id: string): Promise<Event | null> {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const end = new Date().toISOString()
    const all = await getEventsInRange(since, end)
    return all.find((e) => e.id === id) ?? null
  }

  /**
   * 用户 override 分数, 写回 IndexedDB
   */
  async function overrideScore(id: string, newScore: number): Promise<void> {
    const item = items.value.find((i) => i.id === id)
    if (!item) return
    item.user_score_override = newScore
    await setCachedIntel(item)
  }

  /**
   * 按分类过滤 (内存中, 不重查 IndexedDB)
   */
  function filterByCategory(cat?: IntelCategory): IntelItem[] {
    if (!cat) return items.value
    return items.value.filter((i) => i.category === cat)
  }

  return {
    // state
    items,
    events,
    loading,
    lastFetchAt,
    queueStats,
    // actions
    triggerFetch,
    loadFromStorage,
    loadEventsFromStorage,
    hasTodayData,
    overrideScore,
    filterByCategory,
    classifyPending,
    getById,
    getEventById
  }
})
