// tests/unit/stores/intel.store.test.ts
// M8 intel.store: 调度 source -> 入队 -> 消费 -> 入库 -> reload
// 全部 mock 外部依赖 (source / M3 classify / M4 storage), 验证 store 编排正确
// v1.1.6: 3 源 (github + llm-search + blogs umbrella), 移除 hn + arxiv
//
// v2 (2026-07-21): intel.store 默认走 v2 event 流程, ?legacy=classify 回退 v1
//   - 现有 6 triggerFetch case 都是 v1 路径测试, beforeEach 设 ?legacy=classify 强制走 v1
//   - v2 event 流程测试后续单独加 (Phase 4 不扩, 保 v1 覆盖率)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { IntelItem, RawItem } from '@/types/intel'

// === Mock 依赖 (vi.hoisted 避免 vitest hoisting 问题) ===
const mocks = vi.hoisted(() => ({
  githubFetch: vi.fn(),
  llmSearchFetch: vi.fn(),
  blogsFetch: vi.fn(),
  classify: vi.fn(),
  enqueueRawItem: vi.fn(),
  getNextQueued: vi.fn(),
  markProcessing: vi.fn(),
  markDone: vi.fn(),
  markFailed: vi.fn(),
  getQueueStats: vi.fn(),
  setCachedIntel: vi.fn(),
  getIntelItemsInRange: vi.fn(),
  // v1.1.39: hasTodayData v2 路径用
  getEventsInRange: vi.fn()
}))

vi.mock('@/lib/sources-github', () => ({
  githubTrendingSource: { id: 'github', fetch: mocks.githubFetch }
}))
vi.mock('@/lib/sources-llm-search', () => ({
  llmSearchSource: { id: 'llm-search', fetch: mocks.llmSearchFetch }
}))
vi.mock('@/lib/sources-blogs', () => ({
  officialBlogsSource: { id: 'blogs', fetch: mocks.blogsFetch }
}))

vi.mock('@/lib/parser-classify', () => ({
  classify: (...args: unknown[]) => mocks.classify(...args)
}))

vi.mock('@/lib/storage-queue', () => ({
  enqueueRawItem: (...args: unknown[]) => mocks.enqueueRawItem(...args),
  getNextQueued: (...args: unknown[]) => mocks.getNextQueued(...args),
  markProcessing: (...args: unknown[]) => mocks.markProcessing(...args),
  markDone: (...args: unknown[]) => mocks.markDone(...args),
  markFailed: (...args: unknown[]) => mocks.markFailed(...args),
  getQueueStats: (...args: unknown[]) => mocks.getQueueStats(...args)
}))
vi.mock('@/lib/storage-cache', () => ({
  setCachedIntel: (...args: unknown[]) => mocks.setCachedIntel(...args),
  getIntelItemsInRange: (...args: unknown[]) => mocks.getIntelItemsInRange(...args),
  // v1.1.39: hasTodayData v2 路径用
  getEventsInRange: (...args: unknown[]) => mocks.getEventsInRange(...args)
}))

import { useIntelStore } from '@/stores/intel.store'

// v2: 保存原始 URL, beforeEach 设 ?legacy=classify 强制走 v1 路径 (现有 case 都验 v1)
const originalHref = typeof window !== 'undefined' ? window.location.href : ''

// === 测试 ===
const sampleRaw: RawItem = {
  source: 'llm-search',
  external_id: 'llm-search-1',
  title: 'Test',
  url: 'https://example.com/1',
  snippet: 'snippet',
  published_at: new Date().toISOString()
}

const sampleIntel: IntelItem = {
  ...sampleRaw,
  id: 'intel-1',
  category: 'L1',
  summary: 'summary',
  why_it_matters: 'why',
  impact_area: ['model'],
  time_sensitivity: 'short',
  score: 7.5,
  fetched_at: new Date().toISOString(),
  ai_processed_at: new Date().toISOString()
}

describe('M8 intel.store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    // v2: 强制 v1 路径 (?legacy=classify), 现有 case 都验 v1 classify 流程
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/?legacy=classify')
    }
    // 默认 source 返 1 条 (llm-search), 其他返空
    mocks.githubFetch.mockResolvedValue([])
    mocks.llmSearchFetch.mockResolvedValue([sampleRaw])
    mocks.blogsFetch.mockResolvedValue([])
    // 默认 classify 返 1 条成功
    mocks.classify.mockResolvedValue({ intelItems: [sampleIntel], failed: [] })
    // 默认队列空
    mocks.getNextQueued.mockResolvedValue([])
    mocks.getQueueStats.mockResolvedValue({
      pending: 0, processing: 0, done: 0, failed: 0, total: 0
    })
    // 默认 IndexedDB 空
    mocks.getIntelItemsInRange.mockResolvedValue([])
  })

  afterEach(() => {
    // 恢复原始 URL, 避免污染其他测试
    if (typeof window !== 'undefined' && originalHref) {
      window.history.replaceState({}, '', originalHref)
    }
  })

  describe('triggerFetch', () => {
    it('happy path: 3 source 顺序拉 -> 入队 -> 消费 1 条 -> 入库 -> reload', async () => {
      // 队列有 1 条
      mocks.getNextQueued.mockResolvedValueOnce([{ id: 'q-1', raw: sampleRaw }])

      const store = useIntelStore()
      await store.triggerFetch()

      // 3 source 都调了
      expect(mocks.githubFetch).toHaveBeenCalledOnce()
      expect(mocks.llmSearchFetch).toHaveBeenCalledOnce()
      expect(mocks.blogsFetch).toHaveBeenCalledOnce()
      // 入队 1 条 (llm-search 返 1 条, 其他 0)
      expect(mocks.enqueueRawItem).toHaveBeenCalledOnce()
      // 消费 1 条
      expect(mocks.markProcessing).toHaveBeenCalledWith('q-1')
      expect(mocks.classify).toHaveBeenCalledWith([sampleRaw], expect.objectContaining({ traceId: expect.any(String) }))
      expect(mocks.setCachedIntel).toHaveBeenCalledWith(sampleIntel)
      expect(mocks.markDone).toHaveBeenCalledWith('q-1')
      // reload
      expect(mocks.getIntelItemsInRange).toHaveBeenCalledOnce()
      // 状态
      expect(store.loading).toBe(false)
      expect(store.lastFetchAt).not.toBeNull()
      expect(store.queueStats).toBeDefined()
    })

    it('source 失败不阻塞其他', async () => {
      mocks.llmSearchFetch.mockRejectedValueOnce(new Error('llm-search down'))
      mocks.githubFetch.mockResolvedValue([sampleRaw])

      const store = useIntelStore()
      await store.triggerFetch()

      // llm-search 失败被吞, github 继续
      expect(mocks.enqueueRawItem).toHaveBeenCalledOnce() // 只有 github 1 条
    })

    it('队列空 -> consume 返 0, 不调 markDone/markFailed', async () => {
      mocks.getNextQueued.mockResolvedValueOnce([]) // 空队列

      const store = useIntelStore()
      await store.triggerFetch()

      expect(mocks.markProcessing).not.toHaveBeenCalled()
      expect(mocks.markDone).not.toHaveBeenCalled()
    })

    it('classify 返 failed -> 调 markFailed, 不调 markDone', async () => {
      mocks.getNextQueued.mockResolvedValueOnce([{ id: 'q-1', raw: sampleRaw }])
      mocks.classify.mockResolvedValueOnce({ intelItems: [], failed: [sampleRaw] })

      const store = useIntelStore()
      await store.triggerFetch()

      expect(mocks.markFailed).toHaveBeenCalledWith('q-1', 'classify failed')
      expect(mocks.markDone).not.toHaveBeenCalled()
      expect(mocks.setCachedIntel).not.toHaveBeenCalled()
    })

    it('classify 抛异常 -> 调 markFailed with err msg', async () => {
      mocks.getNextQueued.mockResolvedValueOnce([{ id: 'q-1', raw: sampleRaw }])
      mocks.classify.mockRejectedValueOnce(new Error('LLM 500'))

      const store = useIntelStore()
      await store.triggerFetch()

      expect(mocks.markFailed).toHaveBeenCalledWith('q-1', expect.stringContaining('LLM 500'))
    })

    it('loading 在整个 triggerFetch 期间为 true', async () => {
      let loadingDuringFetch = false
      mocks.getNextQueued.mockImplementationOnce(async () => {
        loadingDuringFetch = useIntelStore().loading
        return []
      })

      const store = useIntelStore()
      await store.triggerFetch()

      expect(loadingDuringFetch).toBe(true)
      expect(store.loading).toBe(false)
    })
  })

  describe('overrideScore', () => {
    it('找到 item, 改分数, 写回 IndexedDB', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([sampleIntel])

      const store = useIntelStore()
      await store.loadFromStorage()

      await store.overrideScore('intel-1', 9.0)

      expect(store.items[0]?.user_score_override).toBe(9.0)
      expect(mocks.setCachedIntel).toHaveBeenCalledWith(
        expect.objectContaining({ user_score_override: 9.0 })
      )
    })

    it('找不到 id -> no-op, 不调 setCachedIntel', async () => {
      const store = useIntelStore()
      await store.overrideScore('non-existent', 9.0)

      expect(mocks.setCachedIntel).not.toHaveBeenCalled()
    })
  })

  describe('filterByCategory', () => {
    it('无 cat -> 返全部', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([
        { ...sampleIntel, id: '1', category: 'L0' },
        { ...sampleIntel, id: '2', category: 'L1' }
      ])

      const store = useIntelStore()
      await store.loadFromStorage()

      expect(store.filterByCategory()).toHaveLength(2)
    })

    it('指定 cat -> 返该分类', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([
        { ...sampleIntel, id: '1', category: 'L0' },
        { ...sampleIntel, id: '2', category: 'L1' }
      ])

      const store = useIntelStore()
      await store.loadFromStorage()

      const result = store.filterByCategory('L1')
      expect(result).toHaveLength(1)
      expect(result[0]?.id).toBe('2')
    })
  })

  describe('classifyPending', () => {
    it('v1.1 改: 一次 consumeBatch(limit) 拉最多 limit 条 (不再循环 consumeOne)', async () => {
      // 新行为: getNextQueued(5) 单次返 2 条, 不再循环到队列空
      mocks.getNextQueued.mockResolvedValueOnce([
        { id: 'q-1', raw: sampleRaw },
        { id: 'q-2', raw: sampleRaw }
      ])
      // classify 对 2 条输入返 2 条 intel (默认 mock 只返 1 条, 这里覆盖)
      mocks.classify.mockResolvedValueOnce({
        intelItems: [sampleIntel, { ...sampleIntel, id: 'intel-2' }],
        failed: []
      })

      const store = useIntelStore()
      const count = await store.classifyPending(5)

      expect(count).toBe(2)
      expect(mocks.markDone).toHaveBeenCalledTimes(2)
      // 只调一次 getNextQueued (v1.0 是 5 次循环)
      expect(mocks.getNextQueued).toHaveBeenCalledTimes(1)
      expect(mocks.getNextQueued).toHaveBeenCalledWith(5)
    })
  })

  describe('getById', () => {
    it('找到 id -> 返该 item', async () => {
      const target: IntelItem = { ...sampleIntel, id: 'target-id' }
      const other: IntelItem = { ...sampleIntel, id: 'other-id' }
      mocks.getIntelItemsInRange.mockResolvedValueOnce([other, target])

      const store = useIntelStore()
      const result = await store.getById('target-id')

      expect(result).toEqual(target)
    })

    it('找不到 id -> 返 null', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([sampleIntel])

      const store = useIntelStore()
      const result = await store.getById('non-existent')

      expect(result).toBeNull()
    })
  })

  describe('v1.1.39 hasTodayData (当天有数据就不用更新)', () => {
    it('v1 模式: 今日有 intel 数据 → true', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([sampleIntel])

      const store = useIntelStore()
      const result = await store.hasTodayData()

      expect(result).toBe(true)
      // 查询范围: 起点是今天 00:00 (本地时区), 终点 now
      expect(mocks.getIntelItemsInRange).toHaveBeenCalledOnce()
      expect(mocks.getIntelItemsInRange.mock.calls[0]?.[0]).toEqual(expect.any(String))
      expect(mocks.getIntelItemsInRange.mock.calls[0]?.[1]).toEqual(expect.any(String))
    })

    it('v1 模式: 今日无数据 → false', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([])

      const store = useIntelStore()
      const result = await store.hasTodayData()

      expect(result).toBe(false)
    })

    it('v2 模式 (无 ?legacy=classify): 查 events 表, 今日有事件 → true', async () => {
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/')
      }
      mocks.getEventsInRange.mockResolvedValueOnce([{ id: 'evt-1' } as never])

      const store = useIntelStore()
      const result = await store.hasTodayData()

      expect(result).toBe(true)
      expect(mocks.getEventsInRange).toHaveBeenCalledOnce()
      expect(mocks.getIntelItemsInRange).not.toHaveBeenCalled()
    })

    it('v2 模式: events 今日无数据 → false', async () => {
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/')
      }
      mocks.getEventsInRange.mockResolvedValueOnce([])

      const store = useIntelStore()
      const result = await store.hasTodayData()

      expect(result).toBe(false)
      expect(mocks.getIntelItemsInRange).not.toHaveBeenCalled()
    })
  })
})
