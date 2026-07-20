// src/stores/intel.store.ts
// M8: 情报 store (PRD v1.4 §11 + module-specs/M8-stores.md §4.1)
// 调度: triggerFetch 触发所有 source → 入队 → consumeBatch(32) → 入库 → load
// 不缓存历史: 每次 triggerFetch 重新触发, loadFromStorage 读 IndexedDB

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { IntelCategory, IntelItem, RawItem } from '@/types/intel'
import { createLogger } from '@/lib/debug-logger'
import { withTrace, newTraceId } from '@/lib/debug-trace'
import { classify } from '@/lib/parser-classify'
import { githubTrendingSource } from '@/lib/sources-github'
import { officialBlogsSource } from '@/lib/sources-blogs'
import { llmSearchSource } from '@/lib/sources-llm-search'
import {
  enqueueRawItem,
  getNextQueued,
  markProcessing,
  markDone,
  markFailed,
  getQueueStats
} from '@/lib/storage-queue'
import { setCachedIntel, getIntelItemsInRange } from '@/lib/storage-cache'
import { useConfigStore } from './config.store'

// v1.1.6 (2026-07-20): 3 源 (github + llm-search + blogs umbrella) × maxItems 配置见各 source
//       llm-search 有独立 weekly quota (sources-llm-search.ts __WEEKLY_LIMIT), 不完全受 batch 限制
//       紧耦合: 加源 / 改 maxItems 时这里要同步 (或抽常量走 §10.11)
const DAILY_BATCH_SIZE = 32

const log = createLogger('M8-intel')

// Source 列表 (v1.1.6: 移除 hn + arxiv, 加 llm-search 豆包搜索)
// - github: GitHub Trending (4 个 AI 主题)
// - llm-search: 豆包 web_search (有 weekly quota)
// - blogs: 4 个 RSS 子源 (leiphone/oschina/36kr/deepmind) 聚合
const ALL_SOURCES = [githubTrendingSource, llmSearchSource, officialBlogsSource] as const

/**
 * Intel store: state + actions
 * - items: 内存中的情报列表 (来自 IndexedDB, 最近 7 天)
 * - triggerFetch: 拉 source → 入队 → consumeBatch(32) → 入库 → reload
 * - overrideScore: 用户改分数, 写回 IndexedDB
 * - classifyPending: 手动补处理 (consumeBatch 单次拉 N 条)
 */
export const useIntelStore = defineStore('intel', () => {
  const items = ref<IntelItem[]>([])
  const loading = ref(false)
  const lastFetchAt = ref<string | null>(null)
  const queueStats = ref({ pending: 0, processing: 0, done: 0, failed: 0, total: 0 })

  // 暴露 config (供 enabledSources 读取, v2 用)
  // 当前 v1 全部启用, 保留接口便于扩展
  const _config = useConfigStore()
  void _config // suppress unused warning; v2 启用

  /**
   * 触发一次抓取 (v1.1 改: 4 源 → 入队 → consumeBatch(32) 一次性 classify → 入库 → reload)
   * - 抓所有 4 个 source (顺序 await, 每个 source 失败用 try/catch 吞, 不阻塞)
   * - 入队前不去重 (M4 storage-queue 入队时按 URL 去重)
   * - consumeBatch(32) 一次性 classify 全部入队 (v1.0 是 consumeOne 拉 1 条, 84% 原料浪费)
   * - 失败: 单条 fail 不阻塞其他 (consumeBatch 内部 try/catch 隔离)
   * - 配额代价: 32 条 × ~70 token ≈ 2.2k token/轮, 3 轮/天 ≈ 200k/月 (用户接受 10x 超火山方舟配额)
   */
  async function triggerFetch(): Promise<void> {
    const traceId = newTraceId()
    loading.value = true
    try {
      await withTrace(traceId, async () => {
        log.info('triggerFetch start', { traceId })

        // 1. 拉所有 source (顺序 await, 失败不阻塞)
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000) // 默认 24h
        const allRaw: RawItem[] = []
        for (const source of ALL_SOURCES) {
          try {
            const raw = await source.fetch(since)
            allRaw.push(...raw)
            log.info('source done', {
              traceId,
              meta: { source: source.id, count: raw.length }
            })
          } catch (err) {
            log.error('source failed', {
              traceId,
              meta: { source: source.id, err: String(err) }
            })
          }
        }
        log.info('all sources done', {
          traceId,
          meta: { totalRaw: allRaw.length }
        })

        // 2. 入队 (M4 内部去重 + 32 条上限)
        for (const raw of allRaw) {
          await enqueueRawItem(raw, 5) // priority 5 默认
        }

        // 3. 一次性 consumeBatch(32) (v1.1 改: 取代 v1.0 的 consumeOne 拉 1 条)
        const consumed = await consumeBatch(traceId, DAILY_BATCH_SIZE)
        log.info('triggerFetch done', {
          traceId,
          meta: { enqueued: allRaw.length, consumed }
        })

        lastFetchAt.value = new Date().toISOString()
      })
    } finally {
      loading.value = false
      // 刷新 queue stats (UI 显示)
      queueStats.value = await getQueueStats()
      // 刷新 items (从 IndexedDB 读最近 7 天)
      await loadFromStorage()
    }
  }

  /**
   * v1.1 改: 一次性消费 N 条 (取代 v1.0 的 consumeOne 循环)
   * - 取 N 条 → mark processing → 一次性 classify → 逐条 setCachedIntel + markDone/markFailed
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
      // 整体失败 (M1d LLM 抛异常) → 整批 markFailed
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
   * v1.1 改: 手动补处理 — 走 consumeBatch 单次拉 N 条 (取代 v1.0 循环 consumeOne)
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
   * 从 IndexedDB 加载最近 7 天情报到内存
   */
  async function loadFromStorage(): Promise<void> {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const end = new Date().toISOString()
    items.value = await getIntelItemsInRange(since, end)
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
    items,
    loading,
    lastFetchAt,
    queueStats,
    triggerFetch,
    loadFromStorage,
    overrideScore,
    filterByCategory,
    classifyPending,
    getById
  }
})
