// tests/unit/lib/sources-ranking-llm.test.ts
// M2c (v1.1.3 改造) 3 个 LLM-driven 数据源 - 单测 (proposal §2.7: 4 case)
//
// 覆盖: getLlmRanking happy path / quota 超限 fallback / getLlmCampaigns / getLlmPricing
// mock 策略: vi.hoisted 让 mock fn 在 vi.mock 工厂前初始化 (vitest 经典 hoist 问题)
//
// v1.1.3 schema 变化:
//   - ranking: VendorRanking -> ModelRanking (vendor + model + dimension + position)
//   - campaigns: 加 group 字段 (6 固定 + other 兜底)
//   - 不再有 TRACKED_VENDORS 常量 (LLM 动态决定 10 model)
//
// v1.1.8 改造 (2026-07-21, proposal 2026-07-21-infra-ranking-v4):
//   - LLM 输出改回 JSON 数组 (glm-5.2 jsonMode 稳定, 不再需要 markdown 兜底)
//   - mock 返 JSON.stringify([...]) 字符串, 走 parseJSON<LlmXxxResult[]>
//   - getLlmPricing 加 OpenRouter 直连 (mockOpenRouter 默认返 [], 不干扰既有 assert)
//   - pricing 每条加 currency 字段 ('CNY' | 'USD')
//   - pricing meta.source: 'llm-fetched-v1.1.5' -> 'llm-fetched-v1.1.8'

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PricingRecord } from '@/types/source'

// === 必须 hoisted: vi.mock 工厂被 hoist 到 import 之前, 此时下面 const 还没初始化 ===
const { mockArkSearch, mockChat, mockGetMeta, mockSetMeta, mockOpenRouter, mockOfficialFetch, mockDsWebSearch } = vi.hoisted(() => ({
  mockArkSearch: vi.fn(),
  mockChat: vi.fn(),
  mockGetMeta: vi.fn(),
  mockSetMeta: vi.fn(),
  mockOpenRouter: vi.fn(),
  // v1.1.35: 官方直连 mock fn (默认返 [], 静默失败路径; 用例可注入)
  mockOfficialFetch: vi.fn(() => Promise.resolve([])),
  // v1.1.38: DeepSeek flash 联网搜索 (默认 reject → 降级现有链路, 不干扰既有断言)
  mockDsWebSearch: vi.fn<(instructions: string, userContent: string, traceId: string, opts: unknown) => Promise<string>>(() => Promise.reject(new Error('ds web_search not mocked')))
}))

// v1.1.25: searchAll 走 llm.search (路由) → deepseekProvider.search (Responses web_search)
// v1.1.29: DeepSeek web_search 弃用 → searchAll 走 searchWeb (博查+Tavily), mock web-search
// mockArkSearch 变量名保留 (语义: 搜索腿返回), 断言不变
vi.mock('@/lib/web-search', () => ({
  searchWeb: (query: string, maxResults: number, traceId: string | undefined) => mockArkSearch({ query, maxResults, traceId })
}))

vi.mock('@/lib/llm-client', async (importOriginal) => {
  // v1.1.8: 保留真实 parseJSON (用于 JSON 模式解析), 只 mock chatWithRetry
  const actual = await importOriginal<typeof import('@/lib/llm-client')>()
  return {
    ...actual,
    chatWithRetry: (task: unknown, req: unknown) => mockChat(task, req)
  }
})

vi.mock('@/lib/storage-queue', () => ({
  getMeta: (key: string) => mockGetMeta(key),
  setMeta: (key: string, value: unknown) => mockSetMeta(key, value)
}))

// v1.1.8: mock OpenRouter 直连 (默认返 [], 不干扰既有 LLM-only 测试)
vi.mock('@/lib/sources-pricing-openrouter', () => ({
  fetchOpenRouterPricing: (traceId: string) => mockOpenRouter(traceId)
}))

// v1.1.19: mock 博查 (默认返 [], 三源融合另一路为空, 不干扰既有断言)
vi.mock('@/lib/sources-bocha', () => ({
  searchBocha: () => Promise.resolve([])
}))

// v1.1.19: mock Tavily (默认返 [], 同上)
vi.mock('@/lib/sources-tavily', () => ({
  fetchTavily: () => Promise.resolve([])
}))

// v1.1.38: DeepSeek flash 联网搜索 mock (默认 reject → fetchPricingInternal 降级现有链路)
vi.mock('@/lib/llm-deepseek', () => ({
  deepseekWebSearch: (instructions: string, userContent: string, traceId: string, opts: unknown) =>
    mockDsWebSearch(instructions, userContent, traceId, opts)
}))

// v1.1.20: mock 官方定价页 (默认返 [], 不干扰既有断言)
// v1.1.23: 补 EMBEDDED_DEEPSEEK_PRICING export (getLlmPricing 官方失败 catch 分支引用)
// v1.1.31: 补 EMBEDDED_DOMESTIC_PRICING
// v1.1.36: 用真实 4 家 (official-ref 不受非旗舰过滤, 测试断言与生产一致)
vi.mock('@/lib/sources-pricing-official', () => ({
  fetchOfficialPricingDeepseek: (() => mockOfficialFetch()) as typeof import('@/lib/sources-pricing-official').fetchOfficialPricingDeepseek,
  EMBEDDED_DEEPSEEK_PRICING: [
    { vendor: 'deepseek', model: 'deepseek-v4-flash', inputPrice: 1, outputPrice: 2, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'official-embedded' } },
    { vendor: 'deepseek', model: 'deepseek-v4-pro', inputPrice: 3, outputPrice: 6, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'official-embedded' } }
  ],
  EMBEDDED_DOMESTIC_PRICING: [
    { vendor: 'glm', model: 'glm-5.2', inputPrice: 20, outputPrice: 100, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } },
    { vendor: 'kimi', model: 'kimi-k3', inputPrice: 4, outputPrice: 16, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } },
    { vendor: 'doubao', model: 'doubao-seed-2-0-pro', inputPrice: 0.8, outputPrice: 2, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } },
    { vendor: 'qwen', model: 'qwen3.8-max-preview', inputPrice: 2.4, outputPrice: 9.6, currency: 'CNY', contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } }
  ]
}))

import { getLlmRanking, getLlmCampaigns, getLlmPricing, llmRankingSource, llmCampaignsSource, llmPricingSource, EXPECTED_RANKING_COUNT, DOMESTIC_RATIO, OVERSEAS_RATIO, PRICING_DOMESTIC_TOP, PRICING_OVERSEAS_TOP, DAILY_LLM_CALL_LIMIT, __test } from '@/lib/sources-ranking-llm'

describe('M2c-llm-ranking constants (v1.1.5)', () => {
  it('EXPECTED_RANKING_COUNT = 80 (10 model × 8 dim, v1.1.5: cost->tool)', () => {
    expect(EXPECTED_RANKING_COUNT).toBe(80)
  })
  it('DOMESTIC_RATIO = 7, OVERSEAS_RATIO = 3 (7:3 国内:海外, per user 2026-07-14 决策)', () => {
    expect(DOMESTIC_RATIO).toBe(7)
    expect(OVERSEAS_RATIO).toBe(3)
  })
  it('PRICING_DOMESTIC_TOP = 10, PRICING_OVERSEAS_TOP = 3 (10:3 pricing 国内:海外, per user 2026-07-21 v1.1.10)', () => {
    expect(PRICING_DOMESTIC_TOP).toBe(10)
    expect(PRICING_OVERSEAS_TOP).toBe(3)
  })
  it('DAILY_LLM_CALL_LIMIT = 60 (v1.1.4: 搜索次数翻倍, 30 -> 60)', () => {
    expect(DAILY_LLM_CALL_LIMIT).toBe(60)
  })
})

describe('M2c-llm-ranking Source instances', () => {
  it('3 个 Source.id 正确 + fetch 返 []', async () => {
    expect(llmRankingSource.id).toBe('llm-ranking')
    expect(llmCampaignsSource.id).toBe('llm-campaigns')
    expect(llmPricingSource.id).toBe('llm-pricing')
    expect(await llmRankingSource.fetch(new Date())).toEqual([])
    expect(await llmCampaignsSource.fetch(new Date())).toEqual([])
    expect(await llmPricingSource.fetch(new Date())).toEqual([])
  })
})

describe('getLlmRanking', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(0)
      if (key === 'lastDailyReset') return Promise.resolve(new Date().toISOString())
      if (key === 'last-known-ranking-v3') return Promise.resolve(null)
      return Promise.resolve(null)
    })
    mockSetMeta.mockResolvedValue(undefined)
  })

  it('happy path: 3 个 ark.search + dedupe + chat JSON 数组 -> 展开为 8 dim × N model 的 ModelRanking[] (v1.1.5 score 1-10, 10=最强)', async () => {
    // v1.1.4: 3 个 search query, 每个返不同结果, 验证 dedupe (URL 不重复)
    mockArkSearch
      .mockResolvedValueOnce([
        { title: 'AI news 1', url: 'https://a.com/1', snippet: 'top model is deepseek-v4' },
        { title: 'AI news 2', url: 'https://a.com/2', snippet: 'anthropic claude-4.8 strong' }
      ])
      .mockResolvedValueOnce([
        { title: 'LLM 2026', url: 'https://b.com/1', snippet: 'gpt-5.6 release' },
        { title: 'dup of #1', url: 'https://a.com/1', snippet: 'should be deduped' }  // 与 query 1 重复
      ])
      .mockResolvedValueOnce([
        { title: '中文新闻', url: 'https://c.com/1', snippet: 'qwen3 max 强' }
      ])
    // v1.1.8: M3 改 glm-5.2, 返 JSON 数组 (scores 嵌套对象)
    // 2 valid model × 8 dim = 16 entries (3rd row 全 99 -> 越界丢)
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        {
          vendor: 'deepseek',
          model: 'deepseek-v4',
          scores: { coding: 10, agent: 8, reasoning: 9, math: 10, multimodal: 7, general: 9, speed: 9, tool: 9 },
          reason: '开源旗舰, 编程强'
        },
        {
          vendor: 'anthropic',
          model: 'claude-opus-4.8',
          scores: { coding: 8, agent: 9, reasoning: 10, math: 7, multimodal: 9, general: 9, speed: 8, tool: 8 },
          reason: '推理强, 价高'
        },
        {
          vendor: 'bad',
          model: 'bad-model',
          scores: { coding: 99, agent: 99, reasoning: 99, math: 99, multimodal: 99, general: 99, speed: 99, tool: 99 },
          reason: 'score 全越界 -> 8 dim 全丢'
        }
      ])
    })

    const result = await getLlmRanking()
    // 2 valid model × 8 dim = 16 entries (3rd row 全 99 -> 越界丢)
    expect(result).toHaveLength(16)
    // v1.1.4: 验证 3 次 ark.search 都调了
    expect(mockArkSearch).toHaveBeenCalledTimes(3)
    // v1.1.5: 按 dimension + score 降序 (高分靠前)
    const coding = result.filter((r) => r.dimension === 'coding')
    expect(coding).toHaveLength(2)
    expect(coding[0]!.vendor).toBe('deepseek')  // score 10
    expect(coding[0]!.score).toBe(10)
    expect(coding[0]!.model).toBe('deepseek-v4')  // v1.1.5: 最新模型
    expect(coding[1]!.vendor).toBe('anthropic')  // score 8
    expect(coding[1]!.score).toBe(8)
    expect(coding[1]!.model).toBe('claude-opus-4.8')  // v1.1.5: 最新模型
    expect(coding[0]!.source).toBe('llm')
    // 写 cache
    expect(mockSetMeta).toHaveBeenCalledWith('last-known-ranking-v3', expect.objectContaining({ value: expect.any(Array) }))
  })

  it('quota 超限 (dailyLlmCallCount=60) -> fallback 到 stale cache', async () => {
    const cached = [{ vendor: 'qwen', model: 'qwen3-max', dimension: 'coding', score: 9, confidence: 0.8, source: 'llm', generated_at: '2026-07-12T00:00:00Z', reason: 'cache' }]
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(60)
      if (key === 'last-known-ranking-v3') return Promise.resolve({ value: cached, updatedAt: '2026-07-12T00:00:00Z' })
      return Promise.resolve(null)
    })

    const result = await getLlmRanking()
    expect(result).toEqual(cached)
    expect(mockArkSearch).not.toHaveBeenCalled()
    expect(mockChat).not.toHaveBeenCalled()
  })

  it('fetch 抛错 -> fallback 到 stale cache (无视 TTL)', async () => {
    const staleCache = [{ vendor: 'kimi', model: 'kimi-k2', dimension: 'coding', score: 8, confidence: 0.7, source: 'llm', generated_at: '2025-01-01T00:00:00Z', reason: 'stale' }]
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(0)
      if (key === 'last-known-ranking-v3') return Promise.resolve({ value: staleCache, updatedAt: '2025-01-01T00:00:00Z' })
      return Promise.resolve(null)
    })
    mockArkSearch.mockRejectedValueOnce(new Error('network down'))

    const result = await getLlmRanking()
    expect(result).toEqual(staleCache)
  })
})

describe('getLlmCampaigns', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(0)
      if (key === 'lastDailyReset') return Promise.resolve(new Date().toISOString())
      return Promise.resolve(null)
    })
    mockSetMeta.mockResolvedValue(undefined)
  })

  it('happy path: 5 个宽 query ark.search + chat JSON 数组 -> VendorCampaign[] (v1.1.5: 5 query 提升覆盖率)', async () => {
    // v1.1.20: 链接白名单 — 搜索结果必须包含 LLM 返回的所有 link
    mockArkSearch.mockResolvedValue([
      { title: 'deepseek credits', url: 'https://deepseek.com/promo', snippet: '$100 credits' },
      { title: 'qwen hackathon', url: 'https://qwen.com/hack', snippet: '在线 hackathon' },
      { title: 'claude pro', url: 'https://anthropic.com/pro', snippet: '订阅 plan' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', title: '新用户送 $100', summary: '注册即送', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-08-31', link: 'https://deepseek.com/promo', reason: '明确金额' },
        { vendor: 'anthropic', title: 'Claude Pro', summary: '订阅 plan', audience: 'user', type: 'token_plan', group: 'plan', link: 'https://anthropic.com/pro', reason: '订阅' },
        { vendor: 'qwen', title: '千问黑客松', summary: '在线 hackathon', audience: 'developer', type: 'hackathon', group: 'event', deadline: '2026-09-30', link: 'https://qwen.com/hack', reason: '活动赛事' }
      ])
    })

    const result = await getLlmCampaigns()
    expect(result).toHaveLength(3)
    expect(result[0]!.vendor).toBe('deepseek')
    expect(result[0]!.type).toBe('credits')
    expect(result[0]!.group).toBe('pricing')
    expect(result[1]!.group).toBe('plan')
    expect(result[2]!.group).toBe('event')
    // v1.1.5: 5 个 search query (vs 之前 4); v1.1.46: +1 时效 query = 6
    expect(mockArkSearch).toHaveBeenCalledTimes(6)
  })

  // v1.1.23: 白名单取消硬校验 — https 合法 + 置信分级 (搜索内 0.7 / 同域 0.6 / 其他 0.5)
  it('v1.1.23: 编造链接 (白名单外) -> 保留但 confidence 0.5 (不再整条丢弃)', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'real result', url: 'https://real.com/page', snippet: '...' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', title: 'A', summary: '', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-08-31', link: 'https://real.com/page', reason: '白名单内 -> 0.7' },
        { vendor: 'qwen', title: 'B', summary: '', audience: 'developer', type: 'plan', group: 'plan', link: 'https://fabricated.com/xxx', reason: '白名单外但 https 合法 -> 保留 0.5' }
      ])
    })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(2)
    const inList = result.find((c) => c.vendor === 'deepseek')
    expect(inList!.link).toBe('https://real.com/page')
    expect(inList!.confidence).toBe(0.7)
    const fabricated = result.find((c) => c.vendor === 'qwen')
    expect(fabricated!.link).toBe('https://fabricated.com/xxx')
    expect(fabricated!.confidence).toBe(0.5)  // 低置信, UI ⚠️ 徽章展示
  })

  // v1.1.23: 同域 (host ∈ 搜索结果 host 集合) → 0.6; URL 格式差异 (trailing slash) 容忍
  it('v1.1.23: 同域不同路径 -> confidence 0.6; trailing slash 差异按精确匹配 0.7', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'deepseek official', url: 'https://platform.deepseek.com', snippet: '...' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', title: '同域活动', summary: '', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-08-31', link: 'https://platform.deepseek.com/promo', reason: '同域不同路径' },
        { vendor: 'qwen', title: '带斜杠', summary: '', audience: 'developer', type: 'plan', group: 'plan', link: 'https://platform.deepseek.com/', reason: 'trailing slash 差异' }
      ])
    })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(2)
    const sameHost = result.find((c) => c.vendor === 'deepseek')
    expect(sameHost!.confidence).toBe(0.6)
    const trailing = result.find((c) => c.vendor === 'qwen')
    expect(trailing!.confidence).toBe(0.7)  // 规范化后与搜索结果 URL 完全一致
  })

  it('group 非法 -> 过滤掉 (降级到 other); chat 返空数组 -> 返 []', async () => {
    // v1.1.20: 白名单需含链接
    mockArkSearch.mockResolvedValue([
      { title: 'a', url: 'https://x.com/a', snippet: '...' },
      { title: 'b', url: 'https://x.com/b', snippet: '...' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', title: 'A', summary: '', audience: 'developer', type: 'credits', group: 'invalid_group', link: 'https://x.com/a', reason: '非法 group -> 降级' },
        { vendor: 'qwen', title: 'B', summary: '', audience: 'developer', type: 'plan', group: 'plan', link: 'https://x.com/b', reason: '合法' }
      ])
    })
    const result = await getLlmCampaigns()
    // v1.1.3: 非法 group 降级到 'other' 而不是过滤掉, 所以 2 条都保留
    expect(result).toHaveLength(2)
    expect(result[1]!.group).toBe('plan')
    // 验证降级
    const invalid = result.find((c) => c.vendor === 'deepseek')
    expect(invalid!.group).toBe('other')
  })

  // v1.1.4: deadline 过期过滤
  it('v1.1.4: deadline < 今天 -> 过滤掉 (不返给用户)', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    // v1.1.20: 白名单需含链接
    mockArkSearch.mockResolvedValue([
      { title: 'expired', url: 'https://x.com/expired', snippet: '...' },
      { title: 'now', url: 'https://x.com/now', snippet: '...' },
      { title: 'noend', url: 'https://x.com/noend', snippet: '...' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', title: '过期活动', summary: '', audience: 'developer', type: 'credits', group: 'pricing', deadline: yesterday, link: 'https://x.com/expired', reason: '已过期 -> 丢' },
        { vendor: 'qwen', title: '当前活动', summary: '', audience: 'developer', type: 'credits', group: 'pricing', deadline: future, link: 'https://x.com/now', reason: '未过期' },
        { vendor: 'openai', title: '没截止', summary: '', audience: 'developer', type: 'credits', group: 'pricing', link: 'https://x.com/noend', reason: '无截止 -> 保留' }
      ])
    })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(2)  // 过期那条被丢
    expect(result.find((c) => c.vendor === 'deepseek')).toBeUndefined()
    expect(result.find((c) => c.vendor === 'qwen')).toBeDefined()
    expect(result.find((c) => c.vendor === 'openai')).toBeDefined()
    // sanity: today 不应被误判为过期
    expect(today).toBeDefined()
  })

  // v1.1.20: 链接白名单硬校验 (替代 v1.1.5 放宽) — http/编造链接丢弃, 白名单内保留 confidence 0.7
  it('v1.1.20: link 不在白名单 (http/编造) -> 丢弃; 白名单内 -> 保留 confidence 0.7', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'real result', url: 'https://real.com/page', snippet: '...' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', title: 'A', summary: '', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-08-31', link: 'http://insecure.com/xxx', reason: 'http 不在白名单 -> 丢弃' },
        { vendor: 'qwen', title: 'B', summary: '', audience: 'developer', type: 'plan', group: 'plan', link: 'https://real.com/page', reason: '白名单内 -> 保留' }
      ])
    })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(1)
    expect(result[0]!.vendor).toBe('qwen')
    expect(result[0]!.link).toBe('https://real.com/page')
    expect(result[0]!.confidence).toBe(0.7)
  })

  // v1.1.5: LLM 完全没返 -> fallback 默认活动 (保证页面不空白)
  // v1.1.49: fallback 精简为 3 条确定长期有效的官方入口 (deepseek/openai/anthropic)
  it('v1.1.5: LLM 返回空数组 -> fallback 3 个默认活动', async () => {
    mockArkSearch.mockResolvedValue([])
    // v1.1.24: 宽松重试二次调用也返空 (mockResolvedValue 常驻)
    mockChat.mockResolvedValue({ content: JSON.stringify([]) })
    const result = await getLlmCampaigns()
    // fallback 默认 3 个 (deepseek / openai / anthropic)
    expect(result).toHaveLength(3)
    expect(result.map((c) => c.vendor)).toContain('deepseek')
    expect(result.map((c) => c.vendor)).toContain('openai')
    expect(result.map((c) => c.vendor)).toContain('anthropic')
    // fallback confidence 0.5
    expect(result[0]!.confidence).toBe(0.5)
  })

  // v1.1.24: 搜索全空 → 第一次严格输出空 → 宽松重试拿到基于已知知识的活动 (不再直接兜底)
  it('v1.1.24: 第一次空输出 → 宽松重试拿到数据 (不再直接兜底)', async () => {
    mockArkSearch.mockResolvedValue([])  // 搜索全空 (生产搜索链路失败场景)
    mockChat
      .mockResolvedValueOnce({ content: '[]' })  // 第一次: 严格模式 (真实性>数量) 返空
      .mockResolvedValueOnce({
        content: JSON.stringify([
          { vendor: 'deepseek', title: '宽松模式活动', summary: '基于已知公开信息', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-12-31', link: 'https://platform.deepseek.com', reason: '长期官方活动' }
        ])
      })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(1)
    expect(result[0]!.vendor).toBe('deepseek')
    expect(result[0]!.link).toBe('https://platform.deepseek.com')
    expect(result[0]!.confidence).toBe(0.5)  // 链接不在搜索结果 (搜索全空) → 低置信
  })
})

describe('getLlmPricing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(0)
      if (key === 'lastDailyReset') return Promise.resolve(new Date().toISOString())
      return Promise.resolve(null)
    })
    mockSetMeta.mockResolvedValue(undefined)
    // v1.1.8: 默认 OpenRouter 返 [] (不干扰既有 LLM-only assert)
    mockOpenRouter.mockResolvedValue([])
  })

  it('happy path: 5 个 ark.search + chat JSON 数组 -> PricingRecord[] (含 meta.source=llm-fetched-v1.1.8 + currency)', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'pricing page', url: 'https://qwen.com/pricing', snippet: 'qwen-plus 0.004 元/千tokens' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'qwen', model: 'qwen3.8-max-preview', inputPrice: 0.004, outputPrice: 0.012, currency: 'CNY', contextWindow: 128000, reason: '阿里云官方' }
      ])
    })

    const result = await getLlmPricing()
    // v1.1.35/36: deepseek EMBEDDED + official-ref 4 家 + LLM qwen (同 key 被 ref 覆盖) = 5
    //   官方参考价 (qwen 2.4/9.6) 优先于 LLM 价 (0.004/0.012)
    expect(result).toHaveLength(5)
    const qwen = result.find((r) => r.vendor === 'qwen')!
    expect(qwen.model).toBe('qwen3.8-max-preview')
    expect(qwen.inputPrice).toBe(2.4)   // official-ref 优先
    expect(qwen.outputPrice).toBe(9.6)
    expect(qwen.currency).toBe('CNY')
    expect(qwen.contextWindow).toBe(128000)
    expect(qwen.meta?.source).toBe('official-ref')
    const ds = result.find((r) => r.vendor === 'deepseek')!
    // v1.1.49: deepseek-v4-flash 是官方旗舰, 不再被非旗舰黑名单砍 → 同层最新版本选中 flash
    expect(ds.model).toBe('deepseek-v4-flash')
    expect(ds.meta?.source).toBe('official-embedded')
    // v1.1.7: 5 个 search query (vs 之前 4, 加国产 top 10 补齐 4 家)
    expect(mockArkSearch).toHaveBeenCalledTimes(5)
    // v1.1.8: OpenRouter 也被调 (Promise.all)
    expect(mockOpenRouter).toHaveBeenCalledTimes(1)
  })

  it('filter: inputPrice/outputPrice 都 = 0 或负数 -> 丢弃', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'qwen', model: 'bad', inputPrice: 0, outputPrice: 0, currency: 'CNY', reason: '两个都 0 丢' },
        { vendor: 'glm', model: 'bad2', inputPrice: -1, outputPrice: -1, currency: 'CNY', reason: '两个都负数丢' },
        { vendor: 'kimi', model: 'kimi-v1', inputPrice: 0.001, outputPrice: 0.002, currency: 'CNY', reason: '保留' }
      ])
    })

    const result = await getLlmPricing()
    // v1.1.35/36: deepseek EMBEDDED + official-ref 4 家 = 5 (bad/bad2 丢弃; kimi-v1 被
    //   official-ref kimi-k3 同 vendor 挤掉 — 参考价优先于 LLM)
    expect(result).toHaveLength(5)
    expect(result.find((r) => r.model === 'bad')).toBeUndefined()
    expect(result.find((r) => r.model === 'bad2')).toBeUndefined()
    const kimiRow = result.find((r) => r.vendor === 'kimi')!
    expect(kimiRow.model).toBe('kimi-k3')
    expect(kimiRow.meta?.source).toBe('official-ref')
  })

  // v1.1.5: 放宽 - 只有一个价格也保留 (旧版要求两者都有, 太严)
  it('v1.1.5: 只有 inputPrice 没 outputPrice -> 也保留', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'qwen', model: 'qwen3.8-max-preview', inputPrice: 0.4, currency: 'CNY', contextWindow: 128000, reason: '只返 inputPrice (LLM 经常这样)' }
      ])
    })

    const result = await getLlmPricing()
    // v1.1.35/36: deepseek EMBEDDED + official-ref 4 家 = 5 (LLM qwen 0.4 被 official-ref 2.4 覆盖)
    expect(result).toHaveLength(5)
    const qwenOnly = result.find((r) => r.vendor === 'qwen')!
    expect(qwenOnly.inputPrice).toBe(2.4)
    expect(qwenOnly.meta?.source).toBe('official-ref')
  })

  // v1.1.5: LLM 完全没返 -> fallback 默认价格
  // v1.1.10: enforcePricingRatio 截断到 13 (10 国内 + 3 海外)
  // v1.1.11: 海外 top 3 改按 OVERSEAS_PRIORITY (openai/anthropic/google 优先), 不再按价格
  // v1.1.36: 移除 iflytek/huawei 兜底 + qwen3.8-max-preview (preview 非旗舰) 丢弃 → 9
  it('v1.1.5: LLM 返回空数组 -> fallback 默认价格 (v1.1.11: 海外按厂商优先)', async () => {
    mockArkSearch.mockResolvedValue([])
    // v1.1.24: 宽松重试二次调用也返空 (mockResolvedValue 常驻)
    mockChat.mockResolvedValue({ content: JSON.stringify([]) })  // 空数组
    const result = await getLlmPricing()
    // v1.1.36: 官方/参考 5 条 (deepseek×2 选 1 + glm/kimi/doubao/qwen) + FALLBACK 剩余 8 条
    //   (minimax/baidu/tencent + 海外 5) → filterFlagship 后 13 → enforce 国内 8 + 海外 3 = 11
    expect(result).toHaveLength(11)
    expect(result.map((r) => r.vendor)).toContain('deepseek')
    expect(result.map((r) => r.model)).toContain('glm-5.2')
    // v1.1.36: iflytek/huawei 兜底已移除
    expect(result.map((r) => r.vendor)).not.toContain('iflytek')
    expect(result.map((r) => r.vendor)).not.toContain('huawei')
    expect(result.map((r) => r.vendor)).toContain('baidu')
    expect(result.map((r) => r.vendor)).toContain('tencent')
    // v1.1.11: 海外 top 3 按 OVERSEAS_PRIORITY: openai + anthropic + google (三大厂优先, 不按价格)
    expect(result.map((r) => r.vendor)).toContain('openai')
    expect(result.map((r) => r.vendor)).toContain('anthropic')
    expect(result.map((r) => r.vendor)).toContain('google')
    // v1.1.11: cohere/mistral/meta 优先级靠后, 被截断
    expect(result.map((r) => r.vendor)).not.toContain('cohere')
    expect(result.map((r) => r.vendor)).not.toContain('mistral')
    expect(result.map((r) => r.vendor)).not.toContain('meta')
    // v1.1.8: 海外模型 currency=USD, 国产 currency=CNY
    const anthropic = result.find((r) => r.vendor === 'anthropic')
    expect(anthropic!.currency).toBe('USD')
    const deepseek = result.find((r) => r.vendor === 'deepseek')
    expect(deepseek!.currency).toBe('CNY')
  })

  // v1.1.5: 老模型黑名单 filter (per user 2026-07-14 反馈 "10 个不是最新的模型")
  it('v1.1.5: 老模型 (gpt-4 / claude-3 / deepseek-v3 / stepfun) -> hard filter 丢弃', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'openai', model: 'gpt-4', inputPrice: 0.03, outputPrice: 0.06, currency: 'USD', contextWindow: 8000, reason: '老模型 -> 丢' },
        { vendor: 'anthropic', model: 'claude-3-opus', inputPrice: 0.075, outputPrice: 0.225, currency: 'USD', contextWindow: 200000, reason: '老模型 -> 丢' },
        { vendor: 'deepseek', model: 'deepseek-v3', inputPrice: 0.001, outputPrice: 0.002, currency: 'CNY', contextWindow: 64000, reason: '老模型 -> 丢' },
        { vendor: 'stepfun', model: 'step-1v', inputPrice: 0.005, outputPrice: 0.015, currency: 'CNY', contextWindow: 32000, reason: '已淘汰 -> 丢' },
        { vendor: 'qwen', model: 'qwen3.8-max-preview', inputPrice: 0.4, outputPrice: 1.2, currency: 'CNY', contextWindow: 128000, reason: '2026 最新 -> 保留' },
        { vendor: 'glm', model: 'glm-5.2', inputPrice: 1.0, outputPrice: 3.0, currency: 'CNY', contextWindow: 128000, reason: '2026 最新 -> 保留' },
        { vendor: 'openai', model: 'gpt-5.6', inputPrice: 1.11, outputPrice: 3.33, currency: 'USD', contextWindow: 256000, reason: '2026 最新 -> 保留' }
      ])
    })
    const result = await getLlmPricing()
    // v1.1.35/36: 老模型被 hard filter 丢 + 2026 最新保留 + EMBEDDED deepseek + official-ref 4 家
    //   = deepseek-v4-pro, qwen3.8-max-preview, glm-5.2, gpt-5.6, kimi-k3, doubao = 6
    expect(result).toHaveLength(6)
    expect(result.map((r) => r.model)).toEqual(expect.arrayContaining(['qwen3.8-max-preview', 'glm-5.2', 'gpt-5.6', 'deepseek-v4-flash']))
    expect(result.find((r) => r.model === 'gpt-4')).toBeUndefined()
    expect(result.find((r) => r.model === 'claude-3-opus')).toBeUndefined()
    expect(result.find((r) => r.model === 'deepseek-v3')).toBeUndefined()
    expect(result.find((r) => r.vendor === 'stepfun')).toBeUndefined()
  })

  // v1.1.23: 国产旧旗舰黑名单 (kimi-k1/k2, doubao-seed-1.x, minimax-M1/M2.x, qwen3-max, glm-5.0/5.1)
  // v1.1.37: 海外旧旗舰 (gpt-5.0~5.5, gemini-0~2.x)
  // v1.1.40: R 系列 + 空格格式 (DS 实测输出 "Gemini 2.5 Pro"/"DeepSeek R2" 带空格)
  it('v1.1.23/37/40: 旧旗舰被滤, 最新旗舰保留 (isOldModel)', () => {
    const old = ['kimi-k2', 'kimi-k1', 'doubao-seed-1.6', 'doubao-seed-1.5', 'minimax-M2.7', 'minimax-M2', 'minimax-M1', 'qwen3-max', 'glm-5.1', 'glm-5.0', 'gpt-5.5', 'gpt-5.5-pro', 'gpt-5.4', 'gemini-2.5-pro', 'gemini-2.5-flash', 'Gemini 2.5 Pro', 'gpt 5.5', 'DeepSeek R2', 'deepseek-r1', 'deepseek-r2']
    const fresh = ['kimi-k3', 'doubao-seed-2-0-pro', 'minimax-M3', 'qwen3.8-max-preview', 'glm-5.2', 'deepseek-v4-pro', 'deepseek-v4-flash', 'gpt-5.6-luna-pro', 'gpt-5.6-sol-pro', 'gemini-3.5-pro', 'Gemini 3.5 Pro', 'deepseek-v4-flash-0731', 'DeepSeek V4 Flash']
    for (const m of old) expect(__test.isOldModel(m), `${m} 应被滤`).toBe(true)
    for (const m of fresh) expect(__test.isOldModel(m), `${m} 应保留`).toBe(false)
  })

  // v1.1.8: OpenRouter + LLM 合并 - OpenRouter 为主, LLM 补缺 (按 vendor+model 去重)
  it('v1.1.8: OpenRouter + LLM merge - OpenRouter 优先, LLM 补缺 (按 vendor+model 去重)', async () => {
    // OpenRouter 返 2 条 (openai/gpt-5.6 + anthropic/claude-opus-4.8)
    mockOpenRouter.mockResolvedValueOnce([
      { vendor: 'openai', model: 'gpt-5.6', inputPrice: 1.11, outputPrice: 3.33, currency: 'USD', contextWindow: 256000, changedAt: '2026-07-21T00:00:00Z', meta: { source: 'openrouter' } },
      { vendor: 'anthropic', model: 'claude-opus-4.8', inputPrice: 2.5, outputPrice: 12.5, currency: 'USD', contextWindow: 200000, changedAt: '2026-07-21T00:00:00Z', meta: { source: 'openrouter' } }
    ])
    // LLM 返 2 条 - 1 条与 OpenRouter 重复 (openai/gpt-5.6), 1 条 OpenRouter 没覆盖 (qwen3-max)
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'openai', model: 'gpt-5.6', inputPrice: 99.9, outputPrice: 99.9, currency: 'USD', reason: '重复 (LLM 价离谱, 应被 OpenRouter 覆盖)' },
        { vendor: 'qwen', model: 'qwen3.8-max-preview', inputPrice: 0.4, outputPrice: 1.2, currency: 'CNY', contextWindow: 128000, reason: 'OpenRouter 没覆盖的国产模型' }
      ])
    })

    const result = await getLlmPricing()
    // v1.1.36: 去重后 7 条: openai/gpt-5.6 (OpenRouter) + anthropic/claude-opus-4.8 (OpenRouter)
    //   + qwen (official-ref) + deepseek (EMBEDDED) + glm/kimi/doubao (official-ref 无 OR 冲突)
    expect(result).toHaveLength(7)
    // OpenRouter 优先: openai/gpt-5.6 用 OpenRouter 的价 (1.11, 不是 LLM 的 99.9)
    const openai = result.find((r) => r.vendor === 'openai' && r.model === 'gpt-5.6')
    expect(openai!.inputPrice).toBe(1.11)
    expect(openai!.meta?.source).toBe('openrouter')
    // official-ref: qwen3.8-max-preview (人工核对参考价)
    const qwen = result.find((r) => r.vendor === 'qwen' && r.model === 'qwen3.8-max-preview')
    expect(qwen!.inputPrice).toBe(2.4)
    expect(qwen!.meta?.source).toBe('official-ref')
    expect(qwen!.currency).toBe('CNY')
  })

  // v1.1.38: DeepSeek flash 联网搜索路径 (tools web_search 一步出 JSON)
  it('v1.1.38: DS web_search 成功 → ds-search 记录进入结果 (搜索证实旗舰+价格)', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValue({ content: JSON.stringify([]) })
    // DS 搜索返回真实价格 JSON
    mockDsWebSearch.mockResolvedValue(JSON.stringify([
      { vendor: '智谱AI', model: 'GLM-5.2', inputPrice: 8, outputPrice: 28, currency: 'CNY', contextWindow: 1000000 },
      { vendor: '月之暗面', model: 'Kimi K3', inputPrice: 20, outputPrice: 100, currency: 'CNY', contextWindow: 1000000 }
    ]))

    const result = await getLlmPricing()
    const glm = result.find((r) => r.vendor === 'glm')
    expect(glm).toBeDefined()
    expect(glm!.model.toLowerCase()).toBe('glm-5.2')  // DS 返回大写 GLM-5.2
    expect(glm!.inputPrice).toBe(8)       // DS 实测价 (非 official-ref 或 LLM)
    expect(glm!.meta?.source).toBe('ds-search')
    const kimi = result.find((r) => r.vendor === 'kimi')
    expect(kimi!.outputPrice).toBe(100)
    expect(kimi!.meta?.source).toBe('ds-search')
  })

  it('v1.1.38: DS web_search 失败 → 静默降级现有链路 (不阻塞)', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValue({ content: JSON.stringify([]) })
    mockDsWebSearch.mockRejectedValue(new Error('ds down'))

    const result = await getLlmPricing()
    // 降级后仍有数据 (官方 embedded + 参考价 + FALLBACK)
    expect(result.length).toBeGreaterThan(0)
    // v1.1.46: 2 次 = 1 次旗舰名单识别 (identifyFlagshipModels) + 1 次 DS 价格; 均失败 → 降级
    expect(mockDsWebSearch).toHaveBeenCalledTimes(2)
  })

  it('v1.1.39: ranking DS web_search 合并 (DS 优先, 失败降级)', async () => {
    // DS 返回 2 条 (glm + kimi), 现有 LLM 返回 2 条 (glm 同 vendor + openai)
    mockArkSearch.mockResolvedValue([{ title: 'r', url: 'https://x.com', snippet: '2026 新模型' }])
    mockDsWebSearch.mockResolvedValue(JSON.stringify([
      { vendor: 'glm', model: 'glm-5.2', scores: { coding: 9, agent: 9, reasoning: 9, math: 8, multimodal: 7, general: 9, speed: 8, tool: 8 }, reason: 'DS 搜索证实' },
      { vendor: 'kimi', model: 'kimi-k3', scores: { coding: 8, agent: 8, reasoning: 7, math: 7, multimodal: 7, general: 8, speed: 9, tool: 7 }, reason: 'DS 搜索证实' }
    ]))
    mockChat.mockResolvedValue({
      content: JSON.stringify([
        { vendor: 'glm', model: 'glm-5.0', scores: { coding: 8, agent: 8, reasoning: 8, math: 8, multimodal: 6, general: 8, speed: 7, tool: 7 }, reason: 'LLM 旧' },
        { vendor: 'openai', model: 'gpt-5.6', scores: { coding: 9, agent: 9, reasoning: 9, math: 9, multimodal: 8, general: 9, speed: 9, tool: 8 }, reason: 'LLM' }
      ])
    })

    const result = await getLlmRanking()
    // glm 只有 DS 那条 (vendor 去重, DS 优先) — 不会有 glm-5.0
    const glmModels = result.filter((r) => r.vendor === 'glm').map((r) => r.model)
    expect(glmModels).not.toContain('glm-5.0')
    expect(result.some((r) => r.vendor === 'kimi')).toBe(true)
    expect(result.some((r) => r.vendor === 'openai')).toBe(true)
  })

  it('v1.1.39: campaigns DS web_search 合并 (DS 优先, 失败降级)', async () => {
    mockArkSearch.mockResolvedValue([{ title: 'r', url: 'https://deepseek.com', snippet: 'credits' }])
    mockDsWebSearch.mockResolvedValue(JSON.stringify([
      { vendor: 'deepseek', title: '新用户送 $100 (DS)', summary: 'DS 搜索证实', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-12-31', link: 'https://deepseek.com/promo', reason: 'DS 搜索' }
    ]))
    mockChat.mockResolvedValue({
      content: JSON.stringify([
        { vendor: 'deepseek', title: '新用户送 $100 (LLM)', summary: 'LLM 抓的', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-12-31', link: 'https://deepseek.com/promo', reason: 'LLM' }
      ])
    })

    const result = await getLlmCampaigns()
    const ds = result.filter((c) => c.vendor === 'deepseek')
    // 同 vendor+title 去重 → 只 1 条 (DS 先占)
    expect(ds).toHaveLength(1)
    expect(ds[0]!.summary).toBe('DS 搜索证实')
  })
})

// v1.1.9: 强制 7:3 国内:海外比例 (per user 2026-07-21 反馈 "7 国内 3 国外")
describe('enforceDomesticOverseasRatio (v1.1.9)', () => {
  // 辅助: 构造 LlmRankingResult (scores 简化, 用 coding 代表整体实力)
  function mkRank(vendor: string, model: string, score: number) {
    return {
      vendor, model,
      scores: { coding: score, agent: score, reasoning: score, math: score, multimodal: score, general: score, speed: score, tool: score },
      reason: `${vendor}-${model}`
    }
  }

  it('8 国内 + 5 海外 -> 7 国内 + 3 海外 (按平均分 top N)', () => {
    const input = [
      // 国内 8 个 (deepseek 8 分 ~ kimi 1 分)
      mkRank('deepseek', 'deepseek-v4', 10),
      mkRank('qwen', 'qwen3-max', 9),
      mkRank('glm', 'glm-5.2', 8),
      mkRank('doubao', 'doubao-seed', 7),
      mkRank('kimi', 'kimi-k2', 6),
      mkRank('minimax', 'minimax-M3', 5),
      mkRank('baidu', 'ernie-4.5', 4),
      mkRank('iflytek', 'spark-4.0', 3),  // 第 8 个国内 (应被砍)
      // 海外 5 个
      mkRank('openai', 'gpt-5.6', 10),
      mkRank('anthropic', 'claude-opus-4.8', 9),
      mkRank('google', 'gemini-3-pro', 8),
      mkRank('meta', 'llama-4', 7),  // 第 4 个海外 (应被砍)
      mkRank('mistral', 'mistral-large', 6)   // 第 5 个海外 (应被砍)
    ]
    const result = __test.enforceDomesticOverseasRatio(input)
    expect(result).toHaveLength(10)
    // 国内 7 个 (iflytek 3 分最低应被砍)
    const domestic = result.filter((r) => __test.isDomestic(r.vendor))
    expect(domestic).toHaveLength(7)
    expect(domestic.map((r) => r.vendor)).not.toContain('iflytek')
    // 海外 3 个 (meta/mistral 应被砍)
    const overseas = result.filter((r) => !__test.isDomestic(r.vendor))
    expect(overseas).toHaveLength(3)
    expect(overseas.map((r) => r.vendor)).toEqual(['openai', 'anthropic', 'google'])
  })

  it('国内不足 7 个 (只有 4 个) -> 保留全部国内 + 海外 3 个 (不补 NULL)', () => {
    const input = [
      mkRank('deepseek', 'd1', 10),
      mkRank('qwen', 'q1', 9),
      mkRank('glm', 'g1', 8),
      mkRank('kimi', 'k1', 7),
      // 海外 5 个
      mkRank('openai', 'o1', 10),
      mkRank('anthropic', 'a1', 9),
      mkRank('google', 'g1', 8),
      mkRank('meta', 'm1', 7),
      mkRank('mistral', 'mi1', 6)
    ]
    const result = __test.enforceDomesticOverseasRatio(input)
    // 4 国内 + 3 海外 = 7 (不补 NULL)
    expect(result).toHaveLength(7)
    const domestic = result.filter((r) => __test.isDomestic(r.vendor))
    expect(domestic).toHaveLength(4)
    const overseas = result.filter((r) => !__test.isDomestic(r.vendor))
    expect(overseas).toHaveLength(3)
  })

  it('海外不足 3 个 (只有 1 个) -> 保留全部海外 + 国内 7 个', () => {
    const input = [
      // 国内 10 个
      mkRank('deepseek', 'd1', 10),
      mkRank('qwen', 'q1', 9),
      mkRank('glm', 'g1', 8),
      mkRank('kimi', 'k1', 7),
      mkRank('minimax', 'm1', 6),
      mkRank('doubao', 'd1', 5),
      mkRank('baidu', 'b1', 4),
      mkRank('iflytek', 'i1', 3),
      mkRank('tencent', 't1', 2),
      mkRank('huawei', 'h1', 1),
      // 海外 1 个
      mkRank('openai', 'o1', 10)
    ]
    const result = __test.enforceDomesticOverseasRatio(input)
    expect(result).toHaveLength(8)  // 7 国内 + 1 海外
    const overseas = result.filter((r) => !__test.isDomestic(r.vendor))
    expect(overseas).toHaveLength(1)
    expect(overseas[0]!.vendor).toBe('openai')
  })

  it('isDomestic: deepseek/qwen/glm/doubao/kimi/minimax/baidu/iflytek/tencent/huawei/baai/01-ai/meituan -> true', () => {
    expect(__test.isDomestic('deepseek')).toBe(true)
    expect(__test.isDomestic('qwen')).toBe(true)
    expect(__test.isDomestic('glm')).toBe(true)
    expect(__test.isDomestic('doubao')).toBe(true)
    expect(__test.isDomestic('kimi')).toBe(true)
    expect(__test.isDomestic('minimax')).toBe(true)
    expect(__test.isDomestic('baidu')).toBe(true)
    expect(__test.isDomestic('iflytek')).toBe(true)
    expect(__test.isDomestic('tencent')).toBe(true)
    expect(__test.isDomestic('huawei')).toBe(true)
    expect(__test.isDomestic('baai')).toBe(true)
    expect(__test.isDomestic('01-ai')).toBe(true)
    expect(__test.isDomestic('meituan')).toBe(true)
    // 大小写不敏感
    expect(__test.isDomestic('DeepSeek')).toBe(true)
    expect(__test.isDomestic('QWEN')).toBe(true)
  })

  it('isDomestic: openai/anthropic/google/meta/mistral/cohere -> false (海外)', () => {
    expect(__test.isDomestic('openai')).toBe(false)
    expect(__test.isDomestic('anthropic')).toBe(false)
    expect(__test.isDomestic('google')).toBe(false)
    expect(__test.isDomestic('meta')).toBe(false)
    expect(__test.isDomestic('mistral')).toBe(false)
    expect(__test.isDomestic('cohere')).toBe(false)
  })
})

// v1.1.10: 每厂商只 1 旗舰 (推翻 v1.1.9 旗舰+性价比 2 个决策, per user 2026-07-21 第 3 轮反馈)
describe('filterFlagshipPerVendor (v1.1.10)', () => {
  function mkPricing(vendor: string, model: string, outputPrice: number): PricingRecord {
    return {
      vendor, model,
      inputPrice: outputPrice * 0.3,
      outputPrice,
      currency: 'USD',
      contextWindow: 128000,
      changedAt: '2026-07-21T00:00:00Z',
      meta: { source: 'openrouter' }
    }
  }

  it('vendor 有 5 模型 -> 只留 1 旗舰 (gpt-5.6-pro)', () => {
    // openai 5 个: gpt-5.6 (无 pattern, 最贵候选无), gpt-5.6-pro (pro 旗舰 pattern, 12), gpt-5.6-mini/nano/air (value pattern, 不算旗舰)
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-pro', 12),     // pro -> flagship pattern, 最贵
      mkPricing('openai', 'gpt-5.6-mini', 2),
      mkPricing('openai', 'gpt-5.6-nano', 1),
      mkPricing('openai', 'gpt-5.6-air', 3)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    // 旗舰: FLAGSHIP_PATTERNS 匹配 [gpt-5.6-pro] -> pickMostExpensive -> gpt-5.6-pro (12)
    expect(result[0].model).toBe('gpt-5.6-pro')
    expect(result[0].outputPrice).toBe(12)
  })

  it('vendor 只有 1 模型 -> 全保留 (Q3 工程决策: ≤1 不丢 vendor)', () => {
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('anthropic', 'claude-opus-4.8', 12),
      mkPricing('google', 'gemini-3-pro', 8)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(3)  // 每 vendor 1 模型, 全保留
  })

  it('vendor 有 2 模型无旗舰 pattern -> 取最新版本号 (v1.1.11: 替代最贵 fallback)', () => {
    // v1.1.10: vendor > 1 时强制 1 旗舰
    // v1.1.11: 无 flagship pattern 时走 pickLatestVersion (不是 pickMostExpensive)
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-mini', 2)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    // 过滤掉 mini -> candidates = [gpt-5.6] -> 无 flagship pattern -> pickLatestVersion -> gpt-5.6
    expect(result[0].model).toBe('gpt-5.6')
  })

  it('vendor 有 4 模型无旗舰 pattern -> 取最新版本号 (v1.1.11: pickLatestVersion 替代最贵 fallback)', () => {
    // 都不匹配 flagship pattern (无 max/pro 等), 也不匹配 NON_FLAGSHIP (无 mini/flash 等)
    // v1.1.11: 无 flagship pattern -> pickLatestVersion (按版本号降序)
    const input = [
      mkPricing('deepseek', 'deepseek-v4', 5),     // version 4
      mkPricing('deepseek', 'deepseek-r1', 4),     // version 1
      mkPricing('deepseek', 'deepseek-coder', 3),  // version 0 (无数字)
      mkPricing('deepseek', 'deepseek-math', 2)    // version 0 (无数字)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    // pickLatestVersion: deepseek-v4 (version 4) > deepseek-r1 (1) > coder (0) = math (0)
    expect(result[0].model).toBe('deepseek-v4')
  })

  it('多 vendor 各自独立过滤 (openai 3->1 + anthropic 2->1 + google 1->1 = 3)', () => {
    const input = [
      // openai 3 个 -> 1 (gpt-5.6-pro 旗舰)
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-mini', 2),
      mkPricing('openai', 'gpt-5.6-pro', 12),
      // anthropic 2 个 -> 1 (claude-opus-4.8 旗舰 pattern)
      mkPricing('anthropic', 'claude-opus-4.8', 12),
      mkPricing('anthropic', 'claude-haiku', 1),
      // google 1 个 -> 1 (≤1 全保留)
      mkPricing('google', 'gemini-3-pro', 8)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    // openai 1 + anthropic 1 + google 1 = 3
    expect(result).toHaveLength(3)
    const openai = result.filter((r) => r.vendor === 'openai')
    expect(openai).toHaveLength(1)
    expect(openai[0].model).toBe('gpt-5.6-pro')
    const anthropic = result.filter((r) => r.vendor === 'anthropic')
    expect(anthropic).toHaveLength(1)
    expect(anthropic[0].model).toBe('claude-opus-4.8')
    const google = result.filter((r) => r.vendor === 'google')
    expect(google).toHaveLength(1)
  })

  it('OpenRouter 集成: OpenRouter 返 5 个 openai 模型 -> getLlmPricing 过滤后只留 1', async () => {
    // 模拟 OpenRouter 真实返回: openai 有 5 个模型 (gpt-5.6 + gpt-5.6-mini + gpt-5.6-nano + gpt-5.6-pro + gpt-5.6-air)
    mockOpenRouter.mockResolvedValueOnce([
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-pro', 12),
      mkPricing('openai', 'gpt-5.6-mini', 2),
      mkPricing('openai', 'gpt-5.6-nano', 1),
      mkPricing('openai', 'gpt-5.6-air', 3)
    ])
    // LLM 返空 (空数组 -> fetchPricingInternal 走 FALLBACK_PRICING 16 条, 但这些是其他 vendor, 不与 OpenRouter 冲突)
    // 但 FALLBACK 里也有 openai/gpt-5.6, 会与 OpenRouter 去重 (OpenRouter 优先)
    mockArkSearch.mockResolvedValue([])
    // v1.1.24: 宽松重试二次调用也返空 (mockResolvedValue 常驻)
    mockChat.mockResolvedValue({ content: JSON.stringify([]) })

    const result = await getLlmPricing()
    // openai 应只 1 条 (旗舰 gpt-5.6-pro)
    const openaiModels = result.filter((r) => r.vendor === 'openai')
    expect(openaiModels).toHaveLength(1)
    expect(openaiModels[0].model).toBe('gpt-5.6-pro')
  })
})

// v1.1.10: pricing 10:3 强制 (国内 top 10 + 海外 top 3, per user 2026-07-21 v1.1.10)
describe('enforcePricingRatio (v1.1.10)', () => {
  function mkPricing(vendor: string, model: string, outputPrice: number): PricingRecord {
    return {
      vendor, model,
      inputPrice: outputPrice * 0.3,
      outputPrice,
      currency: 'USD',
      contextWindow: 128000,
      changedAt: '2026-07-21T00:00:00Z',
      meta: { source: 'openrouter' }
    }
  }

  it('15 国内 + 9 海外 (3 厂商) -> 10 + 3 (v1.1.11: 海外按厂商优先级选 top 3)', () => {
    // 15 国内 (deepseek 5 + qwen 5 + glm 5), 每组 5 个价格 1-5
    const domestic: PricingRecord[] = []
    for (const v of ['deepseek', 'qwen', 'glm']) {
      for (let i = 1; i <= 5; i++) {
        domestic.push(mkPricing(v, `${v}-v${i}`, i * 2))
      }
    }
    // v1.1.11: 海外 3 厂商 (openai 4 + anthropic 4 + google 1), 让 OVERSEAS_PRIORITY 能选满 top 3
    const overseas: PricingRecord[] = []
    for (const v of ['openai', 'anthropic']) {
      for (let i = 1; i <= 4; i++) {
        overseas.push(mkPricing(v, `${v}-v${i}`, i * 3))
      }
    }
    overseas.push(mkPricing('google', 'gemini-3-pro', 8))
    const input = [...domestic, ...overseas]
    const result = __test.enforcePricingRatio(input)
    expect(result).toHaveLength(13)
    const resultDomestic = result.filter((r) => __test.isDomestic(r.vendor))
    const resultOverseas = result.filter((r) => !__test.isDomestic(r.vendor))
    expect(resultDomestic).toHaveLength(10)
    expect(resultOverseas).toHaveLength(3)
    // 国内 top 10: 按价格降序 (不变)
    const domesticPrices = resultDomestic.map((r) => r.outputPrice ?? 0).sort((a, b) => b - a)
    expect(domesticPrices[0]).toBe(10)
    expect(domesticPrices[9]).toBeGreaterThanOrEqual(4)
    // v1.1.11: 海外按 OVERSEAS_PRIORITY 选 top 3 (openai > anthropic > google)
    // 每厂商取最高分: openai-v4 (12), anthropic-v4 (12), gemini-3-pro (8)
    expect(resultOverseas.map((r) => r.vendor)).toEqual(['openai', 'anthropic', 'google'])
    expect(resultOverseas[0]!.model).toBe('openai-v4')
    expect(resultOverseas[1]!.model).toBe('anthropic-v4')
    expect(resultOverseas[2]!.model).toBe('gemini-3-pro')
  })

  it('国内不足 10 (只 6) -> 6 + 3 (v1.1.11: 海外按厂商优先级 top 3, mistral 被截断)', () => {
    const domestic = [
      mkPricing('deepseek', 'deepseek-v4', 5),
      mkPricing('qwen', 'qwen-max', 4),
      mkPricing('glm', 'glm-5.2', 6),
      mkPricing('baidu', 'ernie-5', 3),
      mkPricing('doubao', 'doubao-pro', 4),
      mkPricing('kimi', 'kimi-k2', 5)
    ]
    const overseas = [
      mkPricing('openai', 'gpt-5.6-pro', 12),
      mkPricing('anthropic', 'claude-opus-4.8', 10),
      mkPricing('google', 'gemini-3-pro', 8),
      mkPricing('mistral', 'mistral-large', 7)  // 优先级第 4, 被截断
    ]
    const input = [...domestic, ...overseas]
    const result = __test.enforcePricingRatio(input)
    expect(result).toHaveLength(9)
    const resultDomestic = result.filter((r) => __test.isDomestic(r.vendor))
    const resultOverseas = result.filter((r) => !__test.isDomestic(r.vendor))
    expect(resultDomestic).toHaveLength(6)
    expect(resultOverseas).toHaveLength(3)
    // v1.1.11: 海外 top 3 = openai/anthropic/google (mistral 优先级第 4, 被截断)
    expect(resultOverseas.map((r) => r.vendor)).toEqual(['openai', 'anthropic', 'google'])
  })

  it('海外不足 3 (只 2) -> 10 + 2 (不补 NULL)', () => {
    // 12 国内 (足够 top 10)
    const domestic: PricingRecord[] = []
    for (const v of ['deepseek', 'qwen', 'glm']) {
      for (let i = 1; i <= 4; i++) {
        domestic.push(mkPricing(v, `${v}-v${i}`, i * 2))
      }
    }
    const overseas = [
      mkPricing('openai', 'gpt-5.6-pro', 12),
      mkPricing('anthropic', 'claude-opus-4.8', 10)
    ]
    const input = [...domestic, ...overseas]
    const result = __test.enforcePricingRatio(input)
    // 10 国内 + 2 海外 = 12 (不补 NULL)
    expect(result).toHaveLength(12)
    const resultDomestic = result.filter((r) => __test.isDomestic(r.vendor))
    const resultOverseas = result.filter((r) => !__test.isDomestic(r.vendor))
    expect(resultDomestic).toHaveLength(10)
    expect(resultOverseas).toHaveLength(2)
    // v1.1.11: 只有 openai + anthropic, google 缺, 补充也没有其他海外 -> 10 + 2
    expect(resultOverseas.map((r) => r.vendor)).toEqual(['openai', 'anthropic'])
  })

  it('空数组 -> []', () => {
    const result = __test.enforcePricingRatio([])
    expect(result).toEqual([])
  })
})

// v1.1.10: ranking 加 OpenRouter 候选池注入 prompt (per user 2026-07-21 "模型市场也结合下搜索")
describe('ranking OpenRouter 候选池 (v1.1.10)', () => {
  it('fetchOpenRouterPricing 返 50 模型 -> RANKING prompt 注入候选池 (含 "OpenRouter 真实模型候选池")', async () => {
    // 模拟 OpenRouter 返 21 个模型, 含国内 (deepseek) + 海外白名单 (openai)
    // 价格随版本递增 (v1=1, v2=2, ... v10=10), 让 byVendor 取最贵 -> v10
    const orRecords: PricingRecord[] = []
    for (let i = 0; i < 10; i++) {
      orRecords.push({
        vendor: 'deepseek', model: `deepseek-v${i + 1}`,
        inputPrice: i + 1, outputPrice: i + 1, currency: 'USD',
        contextWindow: 128000, changedAt: '2026-07-21T00:00:00Z',
        meta: { source: 'openrouter' }
      })
    }
    for (let i = 0; i < 10; i++) {
      orRecords.push({
        vendor: 'openai', model: `gpt-5.${i + 1}-pro`,
        inputPrice: (i + 1) * 2, outputPrice: (i + 1) * 2, currency: 'USD',
        contextWindow: 128000, changedAt: '2026-07-21T00:00:00Z',
        meta: { source: 'openrouter' }
      })
    }
    // 加老模型 (应被 isOldModel 过滤)
    orRecords.push({
      vendor: 'openai', model: 'gpt-4-turbo',
      inputPrice: 5, outputPrice: 10, currency: 'USD',
      contextWindow: 128000, changedAt: '2026-07-21T00:00:00Z',
      meta: { source: 'openrouter' }
    })

    mockOpenRouter.mockResolvedValueOnce(orRecords)
    // ark search 返空 (候选池注入测试, 不依赖搜索结果)
    mockArkSearch.mockResolvedValue([])
    // chatWithRetry 截获 prompt 文本, 验证候选池注入
    let capturedPrompt = ''
    mockChat.mockImplementationOnce((task: string, req: { messages: Array<{ content: string }> }) => {
      if (task === 'ranking') {
        capturedPrompt = req.messages.map((m) => m.content).join('\n')
      }
      return Promise.resolve({ content: JSON.stringify([]) })
    })

    await getLlmRanking()

    // 验证 OpenRouter 被调用拉候选池
    expect(mockOpenRouter).toHaveBeenCalled()
    // 验证 prompt 含 "OpenRouter 真实模型候选池" 关键词
    expect(capturedPrompt).toContain('OpenRouter 真实模型候选池')
    // 验证候选池含 OpenRouter 返回的最贵模型 (byVendor 取 outputPrice 最高, v10 / gpt-5.10-pro)
    expect(capturedPrompt).toContain('deepseek-v10')
    expect(capturedPrompt).toContain('gpt-5.10-pro')
    // 验证老模型 gpt-4-turbo 被过滤
    expect(capturedPrompt).not.toContain('gpt-4-turbo')
  })

  it('fetchOpenRouterPricing 抛错 -> 候选池空, LLM 仍能凭搜索生成 (fallback)', async () => {
    // OpenRouter 抛错 (网络/rate limit)
    mockOpenRouter.mockRejectedValueOnce(new Error('network error'))
    // ark search 返结果 (注意: 字段是 snippet 不是 content)
    mockArkSearch.mockResolvedValue([
      { title: 'GLM-5.2 发布', url: 'https://example.com/glm', snippet: '智谱发布 GLM-5.2 旗舰模型' }
    ])
    // chatWithRetry 截获 prompt, 验证候选池段为空但仍能调 LLM
    let capturedPrompt = ''
    mockChat.mockImplementationOnce((task: string, req: { messages: Array<{ content: string }> }) => {
      if (task === 'ranking') {
        capturedPrompt = req.messages.map((m) => m.content).join('\n')
      }
      return Promise.resolve({ content: JSON.stringify([]) })
    })

    await getLlmRanking()

    // 验证 OpenRouter 被调用 (即使抛错)
    expect(mockOpenRouter).toHaveBeenCalled()
    // 验证 prompt 含 "OpenRouter 真实模型候选池" 标题但候选列表为空 (0 个)
    expect(capturedPrompt).toContain('OpenRouter 真实模型候选池')
    // 验证 LLM 仍被调用 (不因 OpenRouter 抛错而中断)
    expect(mockChat).toHaveBeenCalled()
  })
})

// v1.1.11: 非旗舰黑名单 (per user 2026-07-22 反馈 "旗舰判断不对, 有的都不是旗舰")
// v1.1.12: 砍 turbo (turbo 是 Tencent hunyuan-turbo 旗舰), 加 fast/quick/instant
describe('isNonFlagship (v1.1.11)', () => {
  it('mini/flash/lite/haiku/nano/air/swift/light/edge/distill/preview/beta/fast/quick/instant -> true', () => {
    expect(__test.isNonFlagship('gpt-5.6-mini')).toBe(true)
    expect(__test.isNonFlagship('gemini-3-flash')).toBe(true)
    expect(__test.isNonFlagship('claude-haiku-lite')).toBe(true)
    expect(__test.isNonFlagship('qwen3-nano')).toBe(true)
    expect(__test.isNonFlagship('gpt-5.6-air')).toBe(true)
    expect(__test.isNonFlagship('mistral-swift')).toBe(true)
    expect(__test.isNonFlagship('llama-light')).toBe(true)
    expect(__test.isNonFlagship('glm-edge')).toBe(true)
    expect(__test.isNonFlagship('qwen-distill')).toBe(true)
    // v1.1.46: preview 不再视为非旗舰 — qwen3.8-max-preview / gpt-5.6-preview 是官方主推预览旗舰
    expect(__test.isNonFlagship('gpt-5.6-preview')).toBe(false)
    expect(__test.isNonFlagship('qwen3.8-max-preview')).toBe(false)
    expect(__test.isNonFlagship('claude-beta')).toBe(true)
    // v1.1.12: 加 fast/quick/instant (claude-opus-4.7-fast 不是旗舰)
    expect(__test.isNonFlagship('claude-opus-4.7-fast')).toBe(true)
    expect(__test.isNonFlagship('gpt-5.6-quick')).toBe(true)
    expect(__test.isNonFlagship('gemini-3-instant')).toBe(true)
  })

  it('v1.1.12: turbo -> false (turbo 是 Tencent hunyuan-turbo 旗舰, 不再算非旗舰)', () => {
    expect(__test.isNonFlagship('deepseek-turbo')).toBe(false)
    expect(__test.isNonFlagship('hunyuan-turbo')).toBe(false)
  })

  it('旗舰 model (max/pro/opus/ultra/large + 版本号如 v4/k3/5.2) -> false', () => {
    expect(__test.isNonFlagship('qwen3-max')).toBe(false)
    expect(__test.isNonFlagship('gpt-5.6-pro')).toBe(false)
    expect(__test.isNonFlagship('claude-opus-4.8')).toBe(false)
    expect(__test.isNonFlagship('gemini-ultra')).toBe(false)
    expect(__test.isNonFlagship('mistral-large-3')).toBe(false)
    expect(__test.isNonFlagship('deepseek-v4')).toBe(false)
    expect(__test.isNonFlagship('kimi-k3')).toBe(false)
    expect(__test.isNonFlagship('glm-5.2')).toBe(false)
  })

  it('大小写不敏感 (Mini/FLASH/Haiku 都匹配)', () => {
    expect(__test.isNonFlagship('GPT-5.6-Mini')).toBe(true)
    expect(__test.isNonFlagship('Claude-FLASH')).toBe(true)
    expect(__test.isNonFlagship('QWEN-HAIKU')).toBe(true)
  })
})

// v1.1.11: filterFlagshipPerVendor 加黑名单过滤 (per user 2026-07-22 "旗舰判断不对")
describe('filterFlagshipPerVendor 黑名单过滤 (v1.1.11)', () => {
  function mkPricing(vendor: string, model: string, outputPrice: number): PricingRecord {
    return {
      vendor, model,
      inputPrice: outputPrice * 0.3,
      outputPrice,
      currency: 'USD',
      contextWindow: 128000,
      changedAt: '2026-07-22T00:00:00Z',
      meta: { source: 'openrouter' }
    }
  }

  it('vendor 有 5 模型含 mini/nano/air -> 过滤后只留旗舰候选, 选 pro', () => {
    // openai 5 个: gpt-5.6(10) + gpt-5.6-pro(12) + gpt-5.6-mini(2) + gpt-5.6-nano(1) + gpt-5.6-air(3)
    // v1.1.11: 先过滤掉 mini/nano/air -> candidates = [gpt-5.6, gpt-5.6-pro]
    // flagship matches = [gpt-5.6-pro] -> picked = gpt-5.6-pro
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-pro', 12),
      mkPricing('openai', 'gpt-5.6-mini', 2),
      mkPricing('openai', 'gpt-5.6-nano', 1),
      mkPricing('openai', 'gpt-5.6-air', 3)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('gpt-5.6-pro')
    expect(result[0].outputPrice).toBe(12)
  })

  it('v1.1.36: vendor 全是非旗舰 (mini/flash) -> 丢弃该 vendor (不再 fallback 保留)', () => {
    // 旧 v1.1.11 行为: 全非旗舰 fallback 保留原组 — 导致 hunyuan-a13b-instruct 等非旗舰误选
    // v1.1.36 (用户反馈): 全非旗舰 → 丢弃 vendor
    const input = [
      mkPricing('somemodel', 'somemodel-mini-v1', 2),
      mkPricing('somemodel', 'somemodel-flash-v3', 3),
      mkPricing('somemodel', 'somemodel-nano-v2', 1)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(0)
  })

  it('v1.1.36: 非旗舰变体过滤 (instruct/vl/image 不选为旗舰)', () => {
    const input = [
      mkPricing('tencent', 'hunyuan-a13b-instruct', 0.14),
      mkPricing('baidu', 'ernie-4.5-vl-424b-a47b', 0.42),
      mkPricing('google', 'gemini-3-pro-image', 2.0),
      // v1.1.37: 用户反馈第三轮 (参数量标识 / hy3 别名)
      mkPricing('doubao', 'ui-tars-1.5-7b', 0.1),
      mkPricing('tencent', 'hy3', 0.132)
    ]
    // 全是非旗舰变体 → 全部丢弃 (每 vendor 独立判断)
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(0)
  })

  it('v1.1.36: 非旗舰 + 旗舰混合 → 选旗舰', () => {
    const input = [
      mkPricing('tencent', 'hunyuan-a13b-instruct', 0.14),
      mkPricing('tencent', 'hunyuan-turbo', 1.5)
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    expect(result[0]!.model).toBe('hunyuan-turbo')
  })

  it('vendor 有 m1 + M3 (无 flagship pattern) -> 选 M3 (最新版本, 不是最贵)', () => {
    // per user 2026-07-22 反馈 "minimax 是 m1"
    // m1 是老推理模型 (定价高), M3 是新通用旗舰 (定价低)
    const input = [
      mkPricing('minimax', 'minimax-m1', 10),   // version 1, 最贵
      mkPricing('minimax', 'minimax-M3', 5)     // version 3, 便宜
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    // 无 flagship pattern -> pickLatestVersion -> M3 (version 3 > 1)
    expect(result[0].model).toBe('minimax-M3')
  })

  it('vendor 有 k2 + k3 (无 flagship pattern) -> 选 k3 (最新版本, 不是最贵)', () => {
    // per user 2026-07-22 反馈 "kimi 是 k2"
    const input = [
      mkPricing('kimi', 'kimi-k2', 8),   // version 2, 最贵
      mkPricing('kimi', 'kimi-k3', 4)    // version 3, 便宜
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('kimi-k3')
  })

  it('vendor 有旗舰 + mini, mini 价格更高 -> 仍选旗舰 (黑名单先过滤掉 mini)', () => {
    // 关键: 没有 v1.1.11 黑名单时, mini 价格 15 > pro 12, 会被误选为旗舰
    // v1.1.11: 先过滤掉 mini -> candidates = [gpt-5.6-pro] -> picked = gpt-5.6-pro
    const input = [
      mkPricing('openai', 'gpt-5.6-pro', 12),
      mkPricing('openai', 'gpt-5.6-mini', 15)  // 比 pro 还贵, 但不是旗舰
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('gpt-5.6-pro')
    expect(result[0].outputPrice).toBe(12)
  })
})

// v1.1.11: enforceDomesticOverseasRatio 加权平均 (per user 2026-07-22 "kimi-3 排名靠后")
describe('enforceDomesticOverseasRatio 加权平均 (v1.1.11)', () => {
  it('RANKING_WEIGHTS 权重和 = 1.0 (coding/agent/reasoning 占 70%)', () => {
    const weightSum = Object.values(__test.RANKING_WEIGHTS).reduce((a, b) => a + b, 0)
    expect(weightSum).toBeCloseTo(1.0, 10)
    // coding/agent/reasoning 占 70%
    const coreSum = __test.RANKING_WEIGHTS.coding + __test.RANKING_WEIGHTS.agent + __test.RANKING_WEIGHTS.reasoning
    expect(coreSum).toBeCloseTo(0.70, 10)
  })

  it('coding/agent/reasoning 高但 speed 低 -> 加权后排前面 (简单平均会被 speed 拉低)', () => {
    // model A (kimi-k3): coding/agent/reasoning=10, math/multimodal=7, general=7, speed/tool=5
    //   简单平均 = (10+10+10+7+7+7+5+5)/8 = 61/8 = 7.625
    //   加权平均 = 10*0.25 + 10*0.25 + 10*0.20 + 7*0.10 + 7*0.10 + 7*0.05 + 5*0.025 + 5*0.025 = 9.0
    // model B (deepseek-fast): coding/agent/reasoning=7, 其他=10
    //   简单平均 = (7+7+7+7+7+7+10+10)/8 = 62/8 = 7.75 (B > A, 错误!)
    //   加权平均 = 7*0.25 + 7*0.25 + 7*0.20 + 7*0.10 + 7*0.10 + 7*0.05 + 10*0.025 + 10*0.025 = 7.15 (A > B, 正确!)
    const input = [
      {
        vendor: 'kimi', model: 'kimi-k3',
        scores: { coding: 10, agent: 10, reasoning: 10, math: 7, multimodal: 7, general: 7, speed: 5, tool: 5 },
        reason: 'kimi-k3 核心能力强但 speed 低'
      },
      {
        vendor: 'deepseek', model: 'deepseek-fast',
        scores: { coding: 7, agent: 7, reasoning: 7, math: 7, multimodal: 7, general: 7, speed: 10, tool: 10 },
        reason: 'deepseek-fast 核心一般但 speed 高'
      },
      // 6 个低分国内 model (凑够 8 国内, 让 enforce 7:3 砍掉 1 个低分)
      ...['qwen', 'glm', 'doubao', 'minimax', 'baidu', 'iflytek'].map((v, i) => ({
        vendor: v, model: `${v}-v${i}`,
        scores: { coding: 3, agent: 3, reasoning: 3, math: 3, multimodal: 3, general: 3, speed: 3, tool: 3 },
        reason: `${v}-low`
      })),
      // 3 海外 (不影响国内排序)
      { vendor: 'openai', model: 'gpt-5.6', scores: { coding: 9, agent: 9, reasoning: 9, math: 9, multimodal: 9, general: 9, speed: 9, tool: 9 }, reason: 'openai' },
      { vendor: 'anthropic', model: 'claude-opus-4.8', scores: { coding: 9, agent: 9, reasoning: 9, math: 9, multimodal: 9, general: 9, speed: 9, tool: 9 }, reason: 'anthropic' },
      { vendor: 'google', model: 'gemini-3-pro', scores: { coding: 9, agent: 9, reasoning: 9, math: 9, multimodal: 9, general: 9, speed: 9, tool: 9 }, reason: 'google' }
    ]

    const result = __test.enforceDomesticOverseasRatio(input)
    // 国内 top 7: A(9.0) + B(7.15) + 5 个低分(3.0) = 7 (砍掉 1 个低分)
    const domestic = result.filter((r) => __test.isDomestic(r.vendor))
    expect(domestic).toHaveLength(7)
    // A (kimi-k3) 加权分最高 (9.0), 应排第一
    expect(domestic[0]!.model).toBe('kimi-k3')
    // B (deepseek-fast) 加权分第二 (7.15), 应排第二
    expect(domestic[1]!.model).toBe('deepseek-fast')
  })

  it('8 维同分 -> 加权后排序不变 (权重和=1.0, 同分 model 加权后仍同分)', () => {
    // 验证: 同分 model 加权后不会改变相对顺序 (权重和=1.0 保证)
    function mkRank(vendor: string, model: string, score: number) {
      return {
        vendor, model,
        scores: { coding: score, agent: score, reasoning: score, math: score, multimodal: score, general: score, speed: score, tool: score },
        reason: `${vendor}-${model}`
      }
    }
    const input = [
      mkRank('deepseek', 'd1', 10),
      mkRank('qwen', 'q1', 9),
      mkRank('glm', 'g1', 8),
      mkRank('kimi', 'k1', 7),
      mkRank('openai', 'o1', 10),
      mkRank('anthropic', 'a1', 9),
      mkRank('google', 'g2', 8)
    ]
    const result = __test.enforceDomesticOverseasRatio(input)
    // 4 国内 + 3 海外 = 7
    expect(result).toHaveLength(7)
    // 国内按分降序: deepseek(10) > qwen(9) > glm(8) > kimi(7)
    const domestic = result.filter((r) => __test.isDomestic(r.vendor))
    expect(domestic[0]!.vendor).toBe('deepseek')
    expect(domestic[1]!.vendor).toBe('qwen')
    expect(domestic[2]!.vendor).toBe('glm')
    expect(domestic[3]!.vendor).toBe('kimi')
  })
})

// v1.1.11: 版本号提取 + 最新版本选择 (per user 2026-07-22 "minimax 是 m1, kimi 是 k2")
describe('extractVersionNumber + pickLatestVersion (v1.1.11)', () => {
  it('extractVersionNumber: 从 model 名提取最大版本号', () => {
    expect(__test.extractVersionNumber('deepseek-v4')).toBe(4)
    expect(__test.extractVersionNumber('kimi-k3')).toBe(3)
    expect(__test.extractVersionNumber('glm-5.2')).toBe(5.2)
    expect(__test.extractVersionNumber('minimax-M3')).toBe(3)
    expect(__test.extractVersionNumber('gpt-5.6-pro')).toBe(5.6)
    expect(__test.extractVersionNumber('qwen3-max')).toBe(3)
    expect(__test.extractVersionNumber('command-r-plus')).toBe(0)  // 无数字
  })

  it('pickLatestVersion: minimax-m1 vs M3 -> M3 (新旗舰, 不选最贵)', () => {
    const records: PricingRecord[] = [
      { vendor: 'minimax', model: 'minimax-m1', inputPrice: 1, outputPrice: 10, currency: 'CNY', contextWindow: 128000, changedAt: '2026-07-22T00:00:00Z', meta: { source: 'openrouter' } },
      { vendor: 'minimax', model: 'minimax-M3', inputPrice: 1, outputPrice: 5, currency: 'CNY', contextWindow: 128000, changedAt: '2026-07-22T00:00:00Z', meta: { source: 'openrouter' } }
    ]
    // m1 (version 1) vs M3 (version 3) -> M3
    const result = __test.pickLatestVersion(records)
    expect(result!.model).toBe('minimax-M3')
    // M3 价格 5 比 m1 的 10 低, 但版本更新, 选 M3 (不选最贵)
  })

  it('pickLatestVersion: kimi-k2 vs k3 -> k3 (新旗舰, 不选最贵)', () => {
    const records: PricingRecord[] = [
      { vendor: 'kimi', model: 'kimi-k2', inputPrice: 1, outputPrice: 8, currency: 'CNY', contextWindow: 128000, changedAt: '2026-07-22T00:00:00Z', meta: { source: 'openrouter' } },
      { vendor: 'kimi', model: 'kimi-k3', inputPrice: 1, outputPrice: 4, currency: 'CNY', contextWindow: 128000, changedAt: '2026-07-22T00:00:00Z', meta: { source: 'openrouter' } }
    ]
    const result = __test.pickLatestVersion(records)
    expect(result!.model).toBe('kimi-k3')
  })

  it('pickLatestVersion: 空数组 -> undefined', () => {
    expect(__test.pickLatestVersion([])).toBeUndefined()
  })
})

// v1.1.12: isOldModel 加 o1 系列 (per user 2026-07-22 "OpenAI 居然是 o1-pro")
describe('isOldModel o1 系列 (v1.1.12)', () => {
  it('o1/o1-pro/o1-mini -> true (2024 老 reasoning 模型, 价格极高但非当前旗舰)', () => {
    expect(__test.isOldModel('o1')).toBe(true)
    expect(__test.isOldModel('o1-pro')).toBe(true)
    expect(__test.isOldModel('o1-mini')).toBe(true)
    expect(__test.isOldModel('O1-Pro')).toBe(true)  // 大小写不敏感
  })

  it('o3 不被过滤 (o3 是 2025+ 模型, 不在 o1 pattern 里)', () => {
    // 注意: MODEL_NAME_PATTERN 也排除了 o1/o3, 但 isOldModel 只过滤 o1
    expect(__test.isOldModel('o3')).toBe(false)
    expect(__test.isOldModel('o3-pro')).toBe(false)
  })
})

// v1.1.12: 从搜索结果提取当年新发布模型名 (per user "结合搜索判断最新模型打分")
describe('extractLatestModelsFromSearch (v1.1.12)', () => {
  it('snippet 含当年年份 + 模型名 -> 提取', () => {
    const results = [
      { title: 'Kimi K3 发布', url: 'https://k.com', snippet: '2026 年 kimi-k3 旗舰模型发布, 编程能力强' },
      { title: 'GLM 5.2', url: 'https://g.com', snippet: '智谱 glm-5.2 2026 新发布' },
      { title: 'DeepSeek V4', url: 'https://d.com', snippet: 'deepseek-v4 2026 年最新发布' }
    ]
    const latest = __test.extractLatestModelsFromSearch(results, '2026')
    expect(latest.has('kimi-k3')).toBe(true)
    expect(latest.has('glm-5.2')).toBe(true)
    expect(latest.has('deepseek-v4')).toBe(true)
    expect(latest.size).toBe(3)
  })

  it('snippet 不含年份/最新/新发布 -> 不提取', () => {
    const results = [
      { title: 'Old news', url: 'https://o.com', snippet: 'kimi-k2 is a good model for coding' },
      { title: 'Random', url: 'https://r.com', snippet: 'deepseek-v3 was released last year' }
    ]
    const latest = __test.extractLatestModelsFromSearch(results, '2026')
    expect(latest.size).toBe(0)
  })

  it('snippet 含 "最新" 或 "新发布" -> 提取 (不需要年份)', () => {
    const results = [
      { title: '最新模型', url: 'https://n.com', snippet: '最新发布的 kimi-k3 模型很强' },
      { title: 'New release', url: 'https://e.com', snippet: 'new release: glm-5.2 is available now' }
    ]
    const latest = __test.extractLatestModelsFromSearch(results, '2026')
    expect(latest.has('kimi-k3')).toBe(true)
    expect(latest.has('glm-5.2')).toBe(true)
  })

  it('不匹配的 vendor 前缀 -> 不提取', () => {
    const results = [
      { title: 'Unknown', url: 'https://u.com', snippet: '2026 年 xyz-123 模型发布' }
    ]
    const latest = __test.extractLatestModelsFromSearch(results, '2026')
    expect(latest.size).toBe(0)
  })
})

// v1.1.12: filterFlagshipPerVendor 加 latestModels 参数优先选搜索证实的最新模型
describe('filterFlagshipPerVendor + latestModels (v1.1.12)', () => {
  function mkPricing(vendor: string, model: string, outputPrice: number): PricingRecord {
    return {
      vendor, model,
      inputPrice: outputPrice * 0.3,
      outputPrice,
      currency: 'CNY',
      contextWindow: 128000,
      changedAt: '2026-07-22T00:00:00Z',
      meta: { source: 'openrouter' }
    }
  }

  it('latestModels 含 kimi-k3 -> 优先选 k3 (即使 k2 版本号也匹配, k3 是搜索证实的最新)', () => {
    const input = [
      mkPricing('kimi', 'kimi-k2', 8),
      mkPricing('kimi', 'kimi-k3', 4)
    ]
    const latestModels = new Set(['kimi-k3'])
    const result = __test.filterFlagshipPerVendor(input, latestModels)
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('kimi-k3')
  })

  it('latestModels 含 gpt-5.6 (非 pro) -> 优先选 gpt-5.6 而非 gpt-5.6-pro', () => {
    // 搜索证实 gpt-5.6 是最新, 但 FLAGSHIP_PATTERNS 会匹配 pro
    // v1.1.12: latestModels 优先级 > FLAGSHIP_PATTERNS
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-pro', 12)
    ]
    const latestModels = new Set(['gpt-5.6'])
    const result = __test.filterFlagshipPerVendor(input, latestModels)
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('gpt-5.6')
  })

  it('latestModels 空 -> 走原逻辑 pickLatestVersion (fallback)', () => {
    const input = [
      mkPricing('kimi', 'kimi-k2', 8),
      mkPricing('kimi', 'kimi-k3', 4)
    ]
    const result = __test.filterFlagshipPerVendor(input, new Set())
    expect(result).toHaveLength(1)
    // 无 latestModels -> pickLatestVersion -> k3 (version 3 > 2)
    expect(result[0].model).toBe('kimi-k3')
  })

  it('latestModels 含模型不在 vendor 组里 -> 不影响该 vendor 选择', () => {
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-pro', 12)
    ]
    // latestModels 只有 kimi-k3, 不影响 openai
    const latestModels = new Set(['kimi-k3'])
    const result = __test.filterFlagshipPerVendor(input, latestModels)
    expect(result).toHaveLength(1)
    // openai 组无 latestModels 匹配 -> flagship pattern [gpt-5.6-pro] -> pickLatestVersion -> pro
    expect(result[0].model).toBe('gpt-5.6-pro')
  })
})

// v1.1.12: getLlmPricing 集成 - 搜索信号传到 filterFlagshipPerVendor
describe('getLlmPricing 搜索信号集成 (v1.1.12)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(0)
      if (key === 'lastDailyReset') return Promise.resolve(new Date().toISOString())
      return Promise.resolve(null)
    })
    mockSetMeta.mockResolvedValue(undefined)
    mockOpenRouter.mockResolvedValue([])
  })

  it('搜索结果含 "2026 kimi-k3" -> latestModels 注入 -> pricing 选 kimi-k3 (非 k2)', async () => {
    // 搜索结果提到 kimi-k3 是 2026 最新
    mockArkSearch.mockResolvedValue([
      { title: 'Kimi K3', url: 'https://k.com', snippet: '2026 年 kimi-k3 发布, 月之暗面最新旗舰' }
    ])
    // LLM 返 2 个 kimi 模型: k2 (旧) + k3 (新)
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'kimi', model: 'kimi-k2', inputPrice: 1.0, outputPrice: 3.0, currency: 'CNY', contextWindow: 128000, reason: '旧旗舰' },
        { vendor: 'kimi', model: 'kimi-k3', inputPrice: 1.2, outputPrice: 4.0, currency: 'CNY', contextWindow: 256000, reason: '2026 新旗舰' }
      ])
    })

    const result = await getLlmPricing()
    // kimi 应只 1 条, 且是 k3 (搜索证实的最新, 不是 k2)
    const kimi = result.filter((r) => r.vendor === 'kimi')
    expect(kimi).toHaveLength(1)
    expect(kimi[0].model).toBe('kimi-k3')
  })
})

// === v1.1.31: 选型优先级 官方 > OpenRouter > LLM + LLM USD 交叉校验 ===
describe('filterFlagshipPerVendor source 优先级 (v1.1.31)', () => {
  function mkPricing(vendor: string, model: string, outputPrice: number, source: string): PricingRecord {
    return {
      vendor, model,
      inputPrice: outputPrice * 0.3,
      outputPrice,
      currency: source === 'openrouter' ? 'USD' : 'CNY',
      contextWindow: 128000,
      changedAt: '2026-08-01T00:00:00Z',
      meta: { source }
    }
  }

  it('同 vendor 官方/OpenRouter/LLM 三条 -> 选官方 (压掉 LLM 编造模型)', () => {
    // 修复: 旧版 latestModels 优先可能选中 LLM 编造模型 (deepseek-v4 幻觉价), 官方真实价被挤掉
    const input = [
      mkPricing('deepseek', 'deepseek-v4-pro', 6, 'official-embedded'),   // 官方 3/6 元
      mkPricing('deepseek', 'deepseek-v4-pro', 0.87, 'openrouter'),        // OR $0.87/百万
      mkPricing('deepseek', 'deepseek-v4', 870, 'llm-fetched-v1.1.8')      // LLM 编造 deepseek-v4 $870 幻觉
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('deepseek-v4-pro')
    expect(result[0].meta?.source).toBe('official-embedded')  // 官方优先, 不是 LLM
  })

  it('无官方 -> 选 OpenRouter (优先于 LLM)', () => {
    const input = [
      mkPricing('openai', 'gpt-5.6', 3.33, 'openrouter'),
      mkPricing('openai', 'gpt-5.7', 999, 'llm-fetched-v1.1.8')  // LLM 编造 gpt-5.7 高价
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('gpt-5.6')
    expect(result[0].meta?.source).toBe('openrouter')
  })

  it('LLM 编造最新模型 (latestModels 命中) 不敌官方/OR 优先级', () => {
    // 搜索证实 "qwen3.7-max 2026 发布" (latestModels 注入), 但 OR 有 qwen3-max 真实模型
    const input = [
      mkPricing('qwen', 'qwen3-max', 2.4, 'openrouter'),
      mkPricing('qwen', 'qwen3.7-max', 6000, 'llm-fetched-v1.1.8')
    ]
    const result = __test.filterFlagshipPerVendor(input, new Set(['qwen3.7-max']))
    expect(result).toHaveLength(1)
    // 即使 latestModels 命中 LLM 编造名, 也选 OR 真实模型
    expect(result[0].model).toBe('qwen3-max')
    expect(result[0].meta?.source).toBe('openrouter')
  })

  it('v1.1.32: OpenRouter 网站真实数据优先于内置估值 (official-ref)', () => {
    // 用户质疑 "数据哪来的, 让网站借鉴" — OR 有 qwen3.7-plus 真实价, 估值 qwen3.8-max-preview 不应抢占
    const input = [
      mkPricing('qwen', 'qwen3.7-plus', 2.4, 'openrouter'),
      mkPricing('qwen', 'qwen3.8-max-preview', 1200, 'official-ref')
    ]
    const result = __test.filterFlagshipPerVendor(input, new Set(['qwen3.8-max-preview']))
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('qwen3.7-plus')   // 网站真实数据优先
    expect(result[0].meta?.source).toBe('openrouter')
  })

  it('v1.1.32: 内置估值仅兜底 OR 未覆盖的 vendor (压 LLM 幻觉)', () => {
    // glm OR 无覆盖 (2026-08: OR 无 glm 真实条目) → 估值兜底, 仍压掉 LLM 幻觉
    const input = [
      mkPricing('glm', 'glm-5.2', 3000, 'official-ref'),
      mkPricing('glm', 'glm-5.9', 99999, 'llm-fetched-v1.1.8')
    ]
    const result = __test.filterFlagshipPerVendor(input, new Set(['glm-5.9']))
    expect(result).toHaveLength(1)
    expect(result[0].model).toBe('glm-5.2')
    expect(result[0].meta?.source).toBe('official-ref')
  })

  it('v1.1.38: DS 优先级高于 OpenRouter (先 DS 搜索, OR 补充)', () => {
    // 同 vendor 同模型: ds-search (1) < openrouter (2) → 选 DS
    const input = [
      mkPricing('glm', 'glm-5.2', 28, 'ds-search'),
      mkPricing('glm', 'glm-5.2', 30, 'openrouter')
    ]
    const result = __test.filterFlagshipPerVendor(input)
    expect(result).toHaveLength(1)
    expect(result[0]!.meta?.source).toBe('ds-search')
    expect(result[0]!.outputPrice).toBe(28)
  })

  it('v1.1.35: LLM vendor 归一化 (zhipu→glm) → 与 official-ref 同 key 不再重复', async () => {
    // 本 describe 无 beforeEach 的 getMeta/OpenRouter 默认, 补 setup (与 getLlmPricing describe 对齐)
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(0)
      if (key === 'lastDailyReset') return Promise.resolve(new Date().toISOString())
      return Promise.resolve(null)
    })
    mockOpenRouter.mockResolvedValue([])
    // LLM 输出 vendor 'zhipu' glm-5.2, official-ref 是 'glm' glm-5.2 — 归一化后同 key 去重
    mockArkSearch.mockResolvedValue([
      { title: 'GLM 价格', url: 'https://zhipu.com', snippet: 'glm-5.2 2026 价格' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'zhipu', model: 'glm-5.2', inputPrice: 1400, outputPrice: 3200, currency: 'CNY', contextWindow: 200000, reason: 'LLM 抓的' }
      ])
    })
    // 注入官方参考价 (同 key glm|glm-5.2)
    vi.mocked(mockOpenRouter).mockResolvedValueOnce([
      { vendor: 'glm', model: 'glm-5.2', inputPrice: 1000, outputPrice: 3000, currency: 'CNY', contextWindow: 1000000, changedAt: new Date().toISOString(), meta: { source: 'official-ref' } }
    ])

    const result = await getLlmPricing()
    const glmRows = result.filter((r) => r.vendor === 'glm' || r.vendor === 'zhipu')
    // 归一化后 zhipu→glm, 同 key glm|glm-5.2 官方参考先占 → LLM 被去重 → 只 1 条
    expect(glmRows).toHaveLength(1)
    expect(glmRows[0]!.meta?.source).toBe('official-ref')
  })

  it('v1.1.35: 官方直连静默返回空 → EMBEDDED 兜底 (LLM deepseek 幻觉价被压)', async () => {
    // 本 describe 无 beforeEach 的 getMeta/OpenRouter 默认, 补 setup
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(0)
      if (key === 'lastDailyReset') return Promise.resolve(new Date().toISOString())
      return Promise.resolve(null)
    })
    mockOpenRouter.mockResolvedValue([])
    mockArkSearch.mockResolvedValue([
      { title: 'DeepSeek 价格', url: 'https://deepseek.com', snippet: 'deepseek-v4-pro 价格' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', model: 'deepseek-v4-pro', inputPrice: 435, outputPrice: 870, currency: 'CNY', contextWindow: 1000000, reason: 'LLM 幻觉价' }
      ])
    })
    // 官方直连 resolve([]) 静默失败 (解析不到模型行, 不抛错)
    mockOfficialFetch.mockResolvedValueOnce([])

    const result = await getLlmPricing()
    // v1.1.49: deepseek 旗舰 = flash (同层最新版本选中), EMBEDDED 兜底价 (1/2 元) 压掉 LLM 幻觉 435
    const ds = result.filter((r) => r.vendor === 'deepseek' && r.model === 'deepseek-v4-flash')
    expect(ds).toHaveLength(1)
    // EMBEDDED 兜底 (1/2 元) 压掉 LLM 幻觉 435
    expect(ds[0]!.meta?.source).toBe('official-embedded')
    expect(ds[0]!.outputPrice).toBe(2)
  })
})
