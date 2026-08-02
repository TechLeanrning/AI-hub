// tests/unit/stores/intel.store.v2.test.ts
// v2 (2026-07-21): intel.store triggerFetchV2 编排测试
// 验: 5 源 -> clusterEvents -> rankEvents -> upsertEventsBySignature -> loadEventsFromStorage
// 默认不设 ?legacy=classify (走 v2 路径)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Event, EventCandidate } from '@/types/event'
import type { RawItem } from '@/types/intel'

// === Mock 依赖 ===
const mocks = vi.hoisted(() => ({
  // 5 源
  githubFetch: vi.fn(),
  llmSearchFetch: vi.fn(),
  blogsFetch: vi.fn(),
  rssMirrorFetch: vi.fn(),
  tavilyFetch: vi.fn(),
  // event 流程
  clusterEvents: vi.fn(),
  rankEvents: vi.fn(),
  // storage-cache (v2 用)
  upsertEventsBySignature: vi.fn(),
  getEventsInRange: vi.fn(),
  // v1.1.43: 跨日增量过滤 (getSeenRawUrls 已处理 URL 集合)
  getSeenRawUrls: vi.fn(),
  // storage-queue (finally 块 getQueueStats)
  getQueueStats: vi.fn()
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
vi.mock('@/lib/rss-mirror', () => ({
  rssMirrorSource: { id: 'rss-mirror', fetch: mocks.rssMirrorFetch }
}))
vi.mock('@/lib/sources-tavily', () => ({
  tavilySource: { id: 'tavily', fetch: mocks.tavilyFetch }
}))
vi.mock('@/lib/parser-classify', () => ({
  classify: vi.fn()
}))
vi.mock('@/lib/event-cluster', () => ({
  clusterEvents: (...args: unknown[]) => mocks.clusterEvents(...args)
}))
vi.mock('@/lib/event-ranker', () => ({
  rankEvents: (...args: unknown[]) => mocks.rankEvents(...args)
}))
vi.mock('@/lib/storage-cache', async (importOriginal) => {
  // spread actual: filterUnseenRaw 依赖真实 normalizeRawUrl (归一化逻辑由 storage-cache 单测覆盖)
  const actual = await importOriginal<typeof import('@/lib/storage-cache')>()
  return {
    ...actual,
    setCachedIntel: vi.fn(),
    getIntelItemsInRange: vi.fn().mockResolvedValue([]),
    upsertEventsBySignature: (...args: unknown[]) => mocks.upsertEventsBySignature(...args),
    getEventsInRange: (...args: unknown[]) => mocks.getEventsInRange(...args),
    getTopEventsByScore: vi.fn().mockResolvedValue([]),
    getSeenRawUrls: (...args: unknown[]) => mocks.getSeenRawUrls(...args)
  }
})
vi.mock('@/lib/storage-queue', () => ({
  enqueueRawItem: vi.fn(),
  getNextQueued: vi.fn().mockResolvedValue([]),
  markProcessing: vi.fn(),
  markDone: vi.fn(),
  markFailed: vi.fn(),
  getQueueStats: (...args: unknown[]) => mocks.getQueueStats(...args)
}))

import { useIntelStore } from '@/stores/intel.store'
import { useConfigStore } from '@/stores/config.store'
import { normalizeRawUrl } from '@/lib/storage-cache'

// === 测试数据 ===
const sampleRaw: RawItem = {
  source: 'rss-mirror',
  external_id: 'openai-1',
  title: 'OpenAI 发布 GPT-5',
  url: 'https://openai.com/blog/gpt-5',
  snippet: 'GPT-5 1M context',
  published_at: new Date().toISOString(),
  meta: { source_type: 'official', source_weight: 1.0, vendor: 'openai' }
}

const sampleCandidate: EventCandidate = {
  id: 'cand-1',
  signature: 'evt:gpt5|openai|release|2026-07',
  title: 'GPT-5 发布',
  summary: 'GPT-5 1M context',
  sources: [{ raw: sampleRaw, weight: 9.6, snippet: sampleRaw.snippet! }],
  entities: { model: 'GPT-5', vendor: 'openai', action: 'release' },
  embedding: [],
  first_seen: new Date().toISOString(),
  last_updated: new Date().toISOString(),
  source_count: 3,
  source_types: ['official', 'media'],
  confidence: 0.97
}

const sampleEvent: Event = {
  ...sampleCandidate,
  category: 'L0',
  impact: { model: 10, tool: 8, cost: 5, ecosystem: 9 },
  impact_score: 8.3,
  final_score: 8.69,
  why_it_matters: 'GPT-5 是行业里程碑',
  recommendation: 'act_now',
  timeframe: 'today',
  evaluated_at: new Date().toISOString()
}

const originalHref = typeof window !== 'undefined' ? window.location.href : ''

describe('v2 intel.store triggerFetchV2', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    // v1.1.16: config.store 真接入 (源开关), 清 localStorage 防测试间配置污染
    localStorage.clear()
    // v1.1.33: 显式启用 5 源 (config 默认 rss-mirror=false, 测试与默认解耦; 源开关测试自行覆盖)
    const cfg = useConfigStore()
    for (const key of ['github', 'llm-search', 'blogs', 'rss-mirror', 'tavily']) {
      cfg.enabledSources[key] = true
    }
    vi.clearAllMocks()
    // v2 路径: 不带 ?legacy=classify (走 v2 event 流程)
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/')
    }
    mocks.githubFetch.mockResolvedValue([])
    mocks.llmSearchFetch.mockResolvedValue([])
    mocks.blogsFetch.mockResolvedValue([])
    mocks.rssMirrorFetch.mockResolvedValue([])
    mocks.tavilyFetch.mockResolvedValue([])
    mocks.clusterEvents.mockResolvedValue([])
    mocks.rankEvents.mockResolvedValue([])
    mocks.getEventsInRange.mockResolvedValue([])
    // v1.1.43: 默认空 seen (未处理过任何 URL) → 增量过滤全量通过, 现有用例行为不变
    mocks.getSeenRawUrls.mockResolvedValue(new Set())
    mocks.getQueueStats.mockResolvedValue({
      pending: 0, processing: 0, done: 0, failed: 0, total: 0
    })
  })

  afterEach(() => {
    if (typeof window !== 'undefined' && originalHref) {
      window.history.replaceState({}, '', originalHref)
    }
  })

  it('happy path: 5 源 -> cluster -> rank -> upsertEventsBySignature -> loadEventsFromStorage', async () => {
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.llmSearchFetch.mockResolvedValue([sampleRaw])
    mocks.blogsFetch.mockResolvedValue([sampleRaw])
    mocks.rssMirrorFetch.mockResolvedValue([sampleRaw])
    mocks.tavilyFetch.mockResolvedValue([sampleRaw])
    mocks.clusterEvents.mockResolvedValueOnce([sampleCandidate])
    mocks.rankEvents.mockResolvedValueOnce([sampleEvent])

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.githubFetch).toHaveBeenCalledOnce()
    expect(mocks.llmSearchFetch).toHaveBeenCalledOnce()
    expect(mocks.blogsFetch).toHaveBeenCalledOnce()
    expect(mocks.rssMirrorFetch).toHaveBeenCalledOnce()
    expect(mocks.tavilyFetch).toHaveBeenCalledOnce()

    expect(mocks.clusterEvents).toHaveBeenCalledOnce()
    expect(mocks.clusterEvents.mock.calls[0]![0]).toHaveLength(5)

    expect(mocks.rankEvents).toHaveBeenCalledOnce()
    expect(mocks.rankEvents.mock.calls[0]![0]).toHaveLength(1)
    expect(mocks.rankEvents.mock.calls[0]![1]).toMatchObject({ topN: 10 })

    expect(mocks.upsertEventsBySignature).toHaveBeenCalledWith([sampleEvent])
    expect(mocks.getEventsInRange).toHaveBeenCalledOnce()

    expect(store.loading).toBe(false)
    expect(store.lastFetchAt).not.toBeNull()
  })

  it('v1.1.43: 增量过滤 — 已处理 raw 不重跑, clusterEvents 只收到新条目', async () => {
    // seen 含 sampleRaw.url (已处理过), 新条目 newRaw 是唯一未处理项
    const seen = new Set([normalizeRawUrl(sampleRaw.url)])
    const newRaw: RawItem = {
      ...sampleRaw,
      external_id: 'new-1',
      url: 'https://openai.com/blog/gpt-5.5'
    }
    mocks.getSeenRawUrls.mockResolvedValue(seen)
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.llmSearchFetch.mockResolvedValue([newRaw])
    mocks.clusterEvents.mockResolvedValueOnce([sampleCandidate])
    mocks.rankEvents.mockResolvedValueOnce([sampleEvent])

    const store = useIntelStore()
    await store.triggerFetch()

    // 5 源照常拉 (增量过滤只在 cluster 之前, 不改变抓取行为)
    expect(mocks.githubFetch).toHaveBeenCalledOnce()
    expect(mocks.llmSearchFetch).toHaveBeenCalledOnce()
    expect(mocks.getSeenRawUrls).toHaveBeenCalledOnce()
    // clusterEvents 只收到新 raw (sampleRaw 被过滤, 不再跑 entity_extract)
    expect(mocks.clusterEvents).toHaveBeenCalledOnce()
    expect(mocks.clusterEvents.mock.calls[0]![0]).toHaveLength(1)
    expect(mocks.clusterEvents.mock.calls[0]![0]![0]!.url).toBe(newRaw.url)
    // rank 继续 (只对新条目评估)
    expect(mocks.rankEvents).toHaveBeenCalledOnce()
    expect(mocks.upsertEventsBySignature).toHaveBeenCalledWith([sampleEvent])
    expect(store.loading).toBe(false)
  })

  it('v1.1.43: 全旧 → 跳过 LLM, 不调 clusterEvents/rankEvents', async () => {
    // 本轮 2 条 raw 的 URL 都在 seen 里 → 过滤后为空 → 直接 return
    const seen = new Set([normalizeRawUrl(sampleRaw.url)])
    mocks.getSeenRawUrls.mockResolvedValue(seen)
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.llmSearchFetch.mockResolvedValue([sampleRaw])

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.getSeenRawUrls).toHaveBeenCalledOnce()
    expect(mocks.clusterEvents).not.toHaveBeenCalled()
    expect(mocks.rankEvents).not.toHaveBeenCalled()
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
    expect(store.loading).toBe(false)
  })

  it('source 失败不阻塞其他 (4 源成功, 1 源失败)', async () => {
    mocks.tavilyFetch.mockRejectedValueOnce(new Error('tavily 429'))
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.rssMirrorFetch.mockResolvedValue([sampleRaw])

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.clusterEvents).toHaveBeenCalledOnce()
    expect(mocks.clusterEvents.mock.calls[0]![0]).toHaveLength(2)
  })

  it('clusterEvents 失败 -> safeCall 兜底返 [], rankEvents 收到 []', async () => {
    mocks.clusterEvents.mockRejectedValueOnce(new Error('Minimax 500'))
    mocks.githubFetch.mockResolvedValue([sampleRaw])

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.clusterEvents).toHaveBeenCalledOnce()
    // safeCall 兜底返 [], rankEvents 仍被调 (收到空 candidates)
    expect(mocks.rankEvents).toHaveBeenCalledOnce()
    expect(mocks.rankEvents.mock.calls[0]![0]).toEqual([])
    // rankEvents 默认 mock 返 [], upsertEventsBySignature 不调
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
    expect(store.loading).toBe(false)
  })

  it('rankEvents 失败 -> safeCall 兜底返 [], 不调 upsertEventsBySignature', async () => {
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.clusterEvents.mockResolvedValueOnce([sampleCandidate])
    mocks.rankEvents.mockRejectedValueOnce(new Error('Minimax event_rank 500'))

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.clusterEvents).toHaveBeenCalledOnce()
    expect(mocks.rankEvents).toHaveBeenCalledOnce()
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
    expect(store.loading).toBe(false)
  })

  it('rankEvents 返 [] -> upsertEventsBySignature 不调 (跳过空写)', async () => {
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.clusterEvents.mockResolvedValueOnce([sampleCandidate])
    mocks.rankEvents.mockResolvedValueOnce([])

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.rankEvents).toHaveBeenCalledOnce()
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
  })

  it('v1.1.43: 全部 source 返空 → 增量过滤后为空, 跳过 LLM (cluster/rank 不调)', async () => {
    const store = useIntelStore()
    await store.triggerFetch()

    // v1.1.43 起: 过滤后为空直接 return, clusterEvents/rankEvents 不再被调 (空输入无 LLM 可省)
    expect(mocks.getSeenRawUrls).toHaveBeenCalledOnce()
    expect(mocks.clusterEvents).not.toHaveBeenCalled()
    expect(mocks.rankEvents).not.toHaveBeenCalled()
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
    expect(store.loading).toBe(false)
  })

  it('loading 在整个 triggerFetch 期间为 true', async () => {
    let loadingDuringFetch = false
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.clusterEvents.mockImplementationOnce(async () => {
      loadingDuringFetch = useIntelStore().loading
      return []
    })

    const store = useIntelStore()
    await store.triggerFetch()

    expect(loadingDuringFetch).toBe(true)
    expect(store.loading).toBe(false)
  })

  it('v1.1.16: Settings 源开关 — 关掉 tavily → tavily.fetch 不调, 其余 4 源正常', async () => {
    const config = useConfigStore()
    config.enabledSources['tavily'] = false
    mocks.githubFetch.mockResolvedValue([sampleRaw])
    mocks.llmSearchFetch.mockResolvedValue([sampleRaw])
    mocks.blogsFetch.mockResolvedValue([sampleRaw])
    mocks.rssMirrorFetch.mockResolvedValue([sampleRaw])
    mocks.clusterEvents.mockResolvedValueOnce([sampleCandidate])
    mocks.rankEvents.mockResolvedValueOnce([sampleEvent])

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.githubFetch).toHaveBeenCalledOnce()
    expect(mocks.llmSearchFetch).toHaveBeenCalledOnce()
    expect(mocks.blogsFetch).toHaveBeenCalledOnce()
    expect(mocks.rssMirrorFetch).toHaveBeenCalledOnce()
    expect(mocks.tavilyFetch).not.toHaveBeenCalled()
    expect(mocks.clusterEvents.mock.calls[0]![0]).toHaveLength(4)
  })

  it('v1.1.16+v1.1.43: 全部源关闭 → allRaw 为空, 跳过 LLM (clusterEvents 不调)', async () => {
    const config = useConfigStore()
    for (const key of ['github', 'llm-search', 'blogs', 'rss-mirror', 'tavily']) {
      config.enabledSources[key] = false
    }

    const store = useIntelStore()
    await store.triggerFetch()

    expect(mocks.githubFetch).not.toHaveBeenCalled()
    // v1.1.43: 无 raw 可抓 → 增量过滤后为空直接 return
    expect(mocks.clusterEvents).not.toHaveBeenCalled()
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
  })
})
