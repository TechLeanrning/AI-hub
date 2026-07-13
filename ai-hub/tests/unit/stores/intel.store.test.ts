// tests/unit/stores/intel.store.test.ts
// M8 intel.store: 调度 source → 入队 → 消费 → 入库 → reload
// 全部 mock 外部依赖 (source / M3 classify / M4 storage), 验证 store 编排正确

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { IntelItem, RawItem } from '@/types/intel'

// === Mock 依赖 (vi.hoisted 避免 vitest hoisting 问题) ===
const mocks = vi.hoisted(() => ({
  hackerNewsFetch: vi.fn(),
  githubFetch: vi.fn(),
  arxivFetch: vi.fn(),
  blogsFetch: vi.fn(),
  classify: vi.fn(),
  enqueueRawItem: vi.fn(),
  getNextQueued: vi.fn(),
  markProcessing: vi.fn(),
  markDone: vi.fn(),
  markFailed: vi.fn(),
  getQueueStats: vi.fn(),
  setCachedIntel: vi.fn(),
  getIntelItemsInRange: vi.fn()
}))

vi.mock('@/lib/sources-hn', () => ({
  hackerNewsSource: { id: 'hn', fetch: mocks.hackerNewsFetch }
}))
vi.mock('@/lib/sources-github', () => ({
  githubTrendingSource: { id: 'github', fetch: mocks.githubFetch }
}))
vi.mock('@/lib/sources-arxiv', () => ({
  arxivSource: { id: 'arxiv', fetch: mocks.arxivFetch }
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
  getIntelItemsInRange: (...args: unknown[]) => mocks.getIntelItemsInRange(...args)
}))

import { useIntelStore } from '@/stores/intel.store'

// === 测试 ===
const sampleRaw: RawItem = {
  source: 'hn',
  external_id: 'hn-1',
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
    // 默认 source 返 1 条
    mocks.hackerNewsFetch.mockResolvedValue([sampleRaw])
    mocks.githubFetch.mockResolvedValue([])
    mocks.arxivFetch.mockResolvedValue([])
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

  describe('triggerFetch', () => {
    it('happy path: 4 source 并行拉 → 入队 → 消费 1 条 → 入库 → reload', async () => {
      // 队列有 1 条
      mocks.getNextQueued.mockResolvedValueOnce([{ id: 'q-1', raw: sampleRaw }])

      const store = useIntelStore()
      await store.triggerFetch()

      // 4 source 都调了
      expect(mocks.hackerNewsFetch).toHaveBeenCalledOnce()
      expect(mocks.githubFetch).toHaveBeenCalledOnce()
      expect(mocks.arxivFetch).toHaveBeenCalledOnce()
      expect(mocks.blogsFetch).toHaveBeenCalledOnce()
      // 入队 1 条 (hn 返 1 条, 其他 0)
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
      mocks.hackerNewsFetch.mockRejectedValueOnce(new Error('hn down'))
      mocks.githubFetch.mockResolvedValue([sampleRaw])

      const store = useIntelStore()
      await store.triggerFetch()

      // hn 失败被吞, github 继续
      expect(mocks.enqueueRawItem).toHaveBeenCalledOnce() // 只有 github 1 条
    })

    it('队列空 → consume 返 0, 不调 markDone/markFailed', async () => {
      mocks.getNextQueued.mockResolvedValueOnce([]) // 空队列

      const store = useIntelStore()
      await store.triggerFetch()

      expect(mocks.markProcessing).not.toHaveBeenCalled()
      expect(mocks.markDone).not.toHaveBeenCalled()
    })

    it('classify 返 failed → 调 markFailed, 不调 markDone', async () => {
      mocks.getNextQueued.mockResolvedValueOnce([{ id: 'q-1', raw: sampleRaw }])
      mocks.classify.mockResolvedValueOnce({ intelItems: [], failed: [sampleRaw] })

      const store = useIntelStore()
      await store.triggerFetch()

      expect(mocks.markFailed).toHaveBeenCalledWith('q-1', 'classify failed')
      expect(mocks.markDone).not.toHaveBeenCalled()
      expect(mocks.setCachedIntel).not.toHaveBeenCalled()
    })

    it('classify 抛异常 → 调 markFailed with err msg', async () => {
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

    it('找不到 id → no-op, 不调 setCachedIntel', async () => {
      const store = useIntelStore()
      await store.overrideScore('non-existent', 9.0)

      expect(mocks.setCachedIntel).not.toHaveBeenCalled()
    })
  })

  describe('filterByCategory', () => {
    it('无 cat → 返全部', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([
        { ...sampleIntel, id: '1', category: 'L0' },
        { ...sampleIntel, id: '2', category: 'L1' }
      ])

      const store = useIntelStore()
      await store.loadFromStorage()

      expect(store.filterByCategory()).toHaveLength(2)
    })

    it('指定 cat → 返该分类', async () => {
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
    it('找到 id → 返该 item', async () => {
      const target: IntelItem = { ...sampleIntel, id: 'target-id' }
      const other: IntelItem = { ...sampleIntel, id: 'other-id' }
      mocks.getIntelItemsInRange.mockResolvedValueOnce([other, target])

      const store = useIntelStore()
      const result = await store.getById('target-id')

      expect(result).toEqual(target)
    })

    it('找不到 id → 返 null', async () => {
      mocks.getIntelItemsInRange.mockResolvedValueOnce([sampleIntel])

      const store = useIntelStore()
      const result = await store.getById('non-existent')

      expect(result).toBeNull()
    })
  })
})
