// src/stores/intel.store.ts
// M8: 情报 store (PRD v1.4 §11 + module-specs/M8-stores.md §4.1)
// 调度: triggerFetch 触发所有 source → 入队 → 消费 1 条 → 入库 → load
// 不缓存历史: 每次 triggerFetch 重新触发, loadFromStorage 读 IndexedDB

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { IntelCategory, IntelItem, RawItem } from '@/types/intel'
import { createLogger } from '@/lib/debug-logger'
import { withTrace, newTraceId } from '@/lib/debug-trace'
import { classify } from '@/lib/parser-classify'
import { hackerNewsSource } from '@/lib/sources-hn'
import { githubTrendingSource } from '@/lib/sources-github'
import { arxivSource } from '@/lib/sources-arxiv'
import { officialBlogsSource } from '@/lib/sources-blogs'
import {
  enqueueRawItem,
  getNextQueued,
  markProcessing,
  markDone,
  markFailed,
  getQueueStats,
  type QueueItem
} from '@/lib/storage-queue'
import { setCachedIntel, getIntelItemsInRange } from '@/lib/storage-cache'
import { useConfigStore } from './config.store'

const log = createLogger('M8-intel')

// Source 列表 (按 spec §4.1, v1 暂时全开, v2 接 config.enabledSources)
const ALL_SOURCES = [hackerNewsSource, githubTrendingSource, arxivSource, officialBlogsSource] as const

/**
 * Intel store: state + actions
 * - items: 内存中的情报列表 (来自 IndexedDB, 最近 7 天)
 * - triggerFetch: 拉 source → 入队 → 消费 1 条 → 入库 → reload
 * - overrideScore: 用户改分数, 写回 IndexedDB
 * - classifyPending: 手动补处理 (从队列消费 N 条)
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
   * 触发一次抓取 (抓 → 入队 → 消费 1 条 → 入库 → reload)
   * - 抓所有 4 个 source (并行)
   * - 入队前不去重 (M4 storage-queue 入队时按 URL 去重)
   * - 消费 1 条 (日限流 10 条, v1 先消费 1 条避免单次阻塞)
   * - 失败: 单条 fail 不阻塞其他
   */
  async function triggerFetch(): Promise<void> {
    const traceId = newTraceId()
    loading.value = true
    try {
      await withTrace(traceId, async () => {
        log.info('triggerFetch start', { traceId })

        // 1. 拉所有 source (并行, 失败不阻塞)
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

        // 2. 入队 (M4 内部去重 + 30 条上限)
        for (const raw of allRaw) {
          await enqueueRawItem(raw, 5) // priority 5 默认
        }

        // 3. 消费 1 条 (日限流, M8 handoff §3 决策: 每次 fetch 只消费 1 条)
        const consumed = await consumeOne(traceId)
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
   * 从队列消费 1 条: 取 1 条 → classify → 入库 (或失败标 failed)
   */
  async function consumeOne(traceId: string): Promise<number> {
    const queue = await getNextQueued(1)
    if (queue.length === 0) return 0
    const item: QueueItem = queue[0]!
    await markProcessing(item.id)

    try {
      const { intelItems, failed } = await classify([item.raw], { traceId })
      for (const intel of intelItems) {
        await setCachedIntel(intel)
      }
      if (failed.length > 0) {
        await markFailed(item.id, 'classify failed')
        return 0
      }
      await markDone(item.id)
      log.info('consumed one', { traceId, meta: { id: item.id } })
      return 1
    } catch (err) {
      await markFailed(item.id, String(err))
      log.error('consume failed', {
        traceId,
        meta: { id: item.id, err: String(err) }
      })
      return 0
    }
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

  /**
   * 手动补处理: 从队列消费 limit 条 (默认 5)
   */
  async function classifyPending(limit = 5): Promise<number> {
    const traceId = newTraceId()
    let count = 0
    for (let i = 0; i < limit; i++) {
      const ok = await consumeOne(traceId)
      if (ok === 0) break
      count++
    }
    queueStats.value = await getQueueStats()
    await loadFromStorage()
    return count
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
