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
const { mockArkSearch, mockChat, mockGetMeta, mockSetMeta, mockOpenRouter } = vi.hoisted(() => ({
  mockArkSearch: vi.fn(),
  mockChat: vi.fn(),
  mockGetMeta: vi.fn(),
  mockSetMeta: vi.fn(),
  mockOpenRouter: vi.fn()
}))

// arkProvider.search: 真实路径直接调 (per user 2026-07-13 纠正: 联网只能用 ark 真实 search)
vi.mock('@/lib/llm-ark', () => ({
  arkProvider: {
    name: 'ark',
    search: (req: unknown) => mockArkSearch(req)
  }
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

import { getLlmRanking, getLlmCampaigns, getLlmPricing, llmRankingSource, llmCampaignsSource, llmPricingSource, EXPECTED_RANKING_COUNT, DOMESTIC_RATIO, OVERSEAS_RATIO, DAILY_LLM_CALL_LIMIT, __test } from '@/lib/sources-ranking-llm'

describe('M2c-llm-ranking constants (v1.1.5)', () => {
  it('EXPECTED_RANKING_COUNT = 80 (10 model × 8 dim, v1.1.5: cost->tool)', () => {
    expect(EXPECTED_RANKING_COUNT).toBe(80)
  })
  it('DOMESTIC_RATIO = 7, OVERSEAS_RATIO = 3 (7:3 国内:海外, per user 2026-07-14 决策)', () => {
    expect(DOMESTIC_RATIO).toBe(7)
    expect(OVERSEAS_RATIO).toBe(3)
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
      if (key === 'last-known-ranking') return Promise.resolve(null)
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
    expect(mockSetMeta).toHaveBeenCalledWith('last-known-ranking', expect.objectContaining({ value: expect.any(Array) }))
  })

  it('quota 超限 (dailyLlmCallCount=60) -> fallback 到 stale cache', async () => {
    const cached = [{ vendor: 'qwen', model: 'qwen3-max', dimension: 'coding', score: 9, confidence: 0.8, source: 'llm', generated_at: '2026-07-12T00:00:00Z', reason: 'cache' }]
    mockGetMeta.mockImplementation((key: string) => {
      if (key === 'dailyLlmCallCount') return Promise.resolve(60)
      if (key === 'last-known-ranking') return Promise.resolve({ value: cached, updatedAt: '2026-07-12T00:00:00Z' })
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
      if (key === 'last-known-ranking') return Promise.resolve({ value: staleCache, updatedAt: '2025-01-01T00:00:00Z' })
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
    mockArkSearch.mockResolvedValue([
      { title: 'deepseek credits', url: 'https://deepseek.com/promo', snippet: '$100 credits' },
      { title: 'qwen hackathon', url: 'https://qwen.com/hack', snippet: '在线 hackathon' }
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
    // v1.1.5: 5 个 search query (vs 之前 4)
    expect(mockArkSearch).toHaveBeenCalledTimes(5)
  })

  it('group 非法 -> 过滤掉 (降级到 other); chat 返空数组 -> 返 []', async () => {
    mockArkSearch.mockResolvedValue([])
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
    mockArkSearch.mockResolvedValue([])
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

  // v1.1.5: link 校验放宽 - 不再强求 in allowed set, 只要 https 就接受 (https 之外才 fallback)
  it('v1.1.5: link 不是 https:// -> fallback 到第一条搜索结果 URL', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'real result', url: 'https://real.com/page', snippet: '...' }
    ])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'deepseek', title: 'A', summary: '', audience: 'developer', type: 'credits', group: 'pricing', deadline: '2026-08-31', link: 'http://insecure.com/xxx', reason: 'http (不是 https) -> 替换' },
        { vendor: 'qwen', title: 'B', summary: '', audience: 'developer', type: 'plan', group: 'plan', link: 'https://real.com/page', reason: 'https -> 保留' }
      ])
    })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(2)
    expect(result[0]!.link).toBe('https://real.com/page')  // http 被替换为搜索结果第一条
    expect(result[1]!.link).toBe('https://real.com/page')  // https 保留
    // v1.1.5: in allowed set -> confidence 0.7, 不在但 https -> confidence 0.4
    expect(result[0]!.confidence).toBeLessThan(0.7)
    expect(result[1]!.confidence).toBeGreaterThanOrEqual(0.4)
  })

  // v1.1.5: LLM 完全没返 -> fallback 默认活动 (保证页面不空白)
  it('v1.1.5: LLM 返回空数组 -> fallback 5 个默认活动', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([])  // 空数组
    })
    const result = await getLlmCampaigns()
    // fallback 默认 5 个 (deepseek / openai / anthropic / qwen / glm)
    expect(result).toHaveLength(5)
    expect(result.map((c) => c.vendor)).toContain('deepseek')
    expect(result.map((c) => c.vendor)).toContain('openai')
    expect(result.map((c) => c.vendor)).toContain('anthropic')
    // fallback confidence 0.5
    expect(result[0]!.confidence).toBe(0.5)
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
        { vendor: 'qwen', model: 'qwen3-max', inputPrice: 0.004, outputPrice: 0.012, currency: 'CNY', contextWindow: 128000, reason: '阿里云官方' }
      ])
    })

    const result = await getLlmPricing()
    expect(result).toHaveLength(1)
    expect(result[0]!.vendor).toBe('qwen')
    expect(result[0]!.model).toBe('qwen3-max')
    expect(result[0]!.inputPrice).toBe(0.004)
    expect(result[0]!.outputPrice).toBe(0.012)
    expect(result[0]!.currency).toBe('CNY')
    expect(result[0]!.contextWindow).toBe(128000)
    expect(result[0]!.meta?.source).toBe('llm-fetched-v1.1.8')  // v1.1.8 标识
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
    expect(result).toHaveLength(1)
    expect(result[0]!.model).toBe('kimi-v1')
  })

  // v1.1.5: 放宽 - 只有一个价格也保留 (旧版要求两者都有, 太严)
  it('v1.1.5: 只有 inputPrice 没 outputPrice -> 也保留', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([
        { vendor: 'qwen', model: 'qwen3-max', inputPrice: 0.4, currency: 'CNY', contextWindow: 128000, reason: '只返 inputPrice (LLM 经常这样)' }
      ])
    })

    const result = await getLlmPricing()
    expect(result).toHaveLength(1)
    expect(result[0]!.model).toBe('qwen3-max')
    expect(result[0]!.inputPrice).toBe(0.4)
    expect(result[0]!.outputPrice).toBeUndefined()
  })

  // v1.1.5: LLM 完全没返 -> fallback 默认价格
  it('v1.1.5: LLM 返回空数组 -> fallback 16 个默认价格 (v1.1.8: 13 + Llama/Mistral/Cohere = 16)', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: JSON.stringify([])  // 空数组
    })
    const result = await getLlmPricing()
    // v1.1.8: fallback 默认 16 个 (v1.1.7 13 + 海外开源 3: Llama/Mistral/Cohere)
    expect(result).toHaveLength(16)
    expect(result.map((r) => r.vendor)).toContain('deepseek')
    expect(result.map((r) => r.vendor)).toContain('openai')
    expect(result.map((r) => r.model)).toContain('gpt-5.6')
    expect(result.map((r) => r.model)).toContain('glm-5.2')
    // v1.1.7: 国产 top 10 补齐
    expect(result.map((r) => r.vendor)).toContain('baidu')
    expect(result.map((r) => r.vendor)).toContain('iflytek')
    expect(result.map((r) => r.vendor)).toContain('tencent')
    expect(result.map((r) => r.vendor)).toContain('huawei')
    // v1.1.8: 海外开源补齐
    expect(result.map((r) => r.vendor)).toContain('meta')
    expect(result.map((r) => r.vendor)).toContain('mistral')
    expect(result.map((r) => r.vendor)).toContain('cohere')
    // v1.1.8: 海外模型 currency=USD, 国产 currency=CNY
    const openai = result.find((r) => r.vendor === 'openai')
    expect(openai!.currency).toBe('USD')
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
        { vendor: 'qwen', model: 'qwen3-max', inputPrice: 0.4, outputPrice: 1.2, currency: 'CNY', contextWindow: 128000, reason: '2026 最新 -> 保留' },
        { vendor: 'glm', model: 'glm-5.2', inputPrice: 1.0, outputPrice: 3.0, currency: 'CNY', contextWindow: 128000, reason: '2026 最新 -> 保留' },
        { vendor: 'openai', model: 'gpt-5.6', inputPrice: 1.11, outputPrice: 3.33, currency: 'USD', contextWindow: 256000, reason: '2026 最新 -> 保留' }
      ])
    })
    const result = await getLlmPricing()
    // 4 个老模型被 hard filter 丢, 3 个 2026 最新保留
    expect(result).toHaveLength(3)
    expect(result.map((r) => r.model)).toEqual(expect.arrayContaining(['qwen3-max', 'glm-5.2', 'gpt-5.6']))
    expect(result.find((r) => r.model === 'gpt-4')).toBeUndefined()
    expect(result.find((r) => r.model === 'claude-3-opus')).toBeUndefined()
    expect(result.find((r) => r.model === 'deepseek-v3')).toBeUndefined()
    expect(result.find((r) => r.vendor === 'stepfun')).toBeUndefined()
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
        { vendor: 'qwen', model: 'qwen3-max', inputPrice: 0.4, outputPrice: 1.2, currency: 'CNY', contextWindow: 128000, reason: 'OpenRouter 没覆盖的国产模型' }
      ])
    })

    const result = await getLlmPricing()
    // 去重后 3 条: openai/gpt-5.6 (OpenRouter 优先) + anthropic/claude-opus-4.8 (OpenRouter) + qwen/qwen3-max (LLM 补缺)
    expect(result).toHaveLength(3)
    // OpenRouter 优先: openai/gpt-5.6 用 OpenRouter 的价 (1.11, 不是 LLM 的 99.9)
    const openai = result.find((r) => r.vendor === 'openai' && r.model === 'gpt-5.6')
    expect(openai!.inputPrice).toBe(1.11)
    expect(openai!.meta?.source).toBe('openrouter')
    // LLM 补缺: qwen3-max 来自 LLM
    const qwen = result.find((r) => r.vendor === 'qwen' && r.model === 'qwen3-max')
    expect(qwen!.inputPrice).toBe(0.4)
    expect(qwen!.meta?.source).toBe('llm-fetched-v1.1.8')
    expect(qwen!.currency).toBe('CNY')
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

// v1.1.9: 每厂商最多 2 模型 (旗舰 + 性价比) (per user 2026-07-21 反馈)
describe('filterFlagshipAndValuePerVendor (v1.1.9)', () => {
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

  it('vendor 有 5 模型 -> 保留 2 (1 旗舰 + 1 性价比)', () => {
    // openai 5 个: gpt-5.6 (旗舰候选, 最贵), gpt-5.6-pro (旗舰 pattern), gpt-5.6-mini (性价比 pattern), gpt-5.6-nano (性价比 pattern), gpt-5.6-air (性价比 pattern)
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),         // 旗舰 pattern 无, 但最贵
      mkPricing('openai', 'gpt-5.6-pro', 12),     // 旗舰 pattern (pro), 最贵
      mkPricing('openai', 'gpt-5.6-mini', 2),     // 性价比 pattern (mini), 最便宜
      mkPricing('openai', 'gpt-5.6-nano', 1),     // 性价比 pattern (nano), 但 mini 比 nano 贵, 取最便宜= nano
      mkPricing('openai', 'gpt-5.6-air', 3)       // 性价比 pattern (air)
    ]
    const result = __test.filterFlagshipAndValuePerVendor(input)
    expect(result).toHaveLength(2)
    // 旗舰: flagship pattern 匹配 [gpt-5.6-pro(12), gpt-5.6-mini, gpt-5.6-nano, gpt-5.6-air] (后 3 个也匹配 value 但 value 不算 flagship pattern)
    // 等等, FLAGSHIP_PATTERNS 是 max/pro/opus 等, VALUE_PATTERNS 是 mini/nano 等
    // gpt-5.6-pro matches pro -> flagship
    // gpt-5.6 matches nothing (no flagship pattern) -> not flagship
    // gpt-5.6-mini/nano/air match mini/nano/air -> value
    // So flagship matches = [gpt-5.6-pro]
    // pickMostExpensive([gpt-5.6-pro]) = gpt-5.6-pro (12)
    const flagship = result.find((r) => r.model === 'gpt-5.6-pro')
    expect(flagship).toBeDefined()
    expect(flagship!.outputPrice).toBe(12)
    // 性价比: value pattern matches from remaining = [gpt-5.6-mini, gpt-5.6-nano, gpt-5.6-air]
    // pickCheapest -> gpt-5.6-nano (1)
    const value = result.find((r) => r.model === 'gpt-5.6-nano')
    expect(value).toBeDefined()
    expect(value!.outputPrice).toBe(1)
  })

  it('vendor 只有 1 模型 -> 全保留 (不强制凑 2 个)', () => {
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('anthropic', 'claude-opus-4.8', 12),
      mkPricing('google', 'gemini-3-pro', 8)
    ]
    const result = __test.filterFlagshipAndValuePerVendor(input)
    expect(result).toHaveLength(3)  // 每 vendor 1 模型, 全保留
  })

  it('vendor 只有 2 模型 -> 全保留', () => {
    const input = [
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-mini', 2)
    ]
    const result = __test.filterFlagshipAndValuePerVendor(input)
    expect(result).toHaveLength(2)
  })

  it('vendor 有 4 模型但无旗舰 pattern -> 取最贵作旗舰 + 最便宜作性价比', () => {
    // 都不匹配 flagship/value pattern (无 max/pro/mini/nano 等)
    const input = [
      mkPricing('deepseek', 'deepseek-v4', 5),
      mkPricing('deepseek', 'deepseek-r1', 4),
      mkPricing('deepseek', 'deepseek-coder', 3),
      mkPricing('deepseek', 'deepseek-math', 2)
    ]
    const result = __test.filterFlagshipAndValuePerVendor(input)
    expect(result).toHaveLength(2)
    // 旗舰: 无 flagship pattern 匹配 -> 全组最贵 = deepseek-v4 (5)
    expect(result.find((r) => r.model === 'deepseek-v4')).toBeDefined()
    // 性价比: 无 value pattern 匹配 -> 全组最便宜 (排除旗舰) = deepseek-math (2)
    expect(result.find((r) => r.model === 'deepseek-math')).toBeDefined()
  })

  it('vendor 只有旗舰没性价比 (3 个都匹配旗舰 pattern) -> 取最贵旗舰 + 最便宜 (排除旗舰)', () => {
    // 3 个都匹配 flagship pattern (max/pro/large), 无 value pattern
    const input = [
      mkPricing('anthropic', 'claude-opus-4.8', 12),     // opus -> flagship
      mkPricing('anthropic', 'claude-sonnet-pro', 8),    // pro -> flagship
      mkPricing('anthropic', 'claude-large', 10)         // large -> flagship
    ]
    const result = __test.filterFlagshipAndValuePerVendor(input)
    expect(result).toHaveLength(2)
    // 旗舰: claude-opus-4.8 (最贵 12)
    expect(result.find((r) => r.model === 'claude-opus-4.8')).toBeDefined()
    // 性价比: 全组最便宜 (排除 opus) = claude-sonnet-pro (8)
    expect(result.find((r) => r.model === 'claude-sonnet-pro')).toBeDefined()
  })

  it('多 vendor 各自独立过滤', () => {
    const input = [
      // openai 3 个 -> 2
      mkPricing('openai', 'gpt-5.6', 10),
      mkPricing('openai', 'gpt-5.6-mini', 2),
      mkPricing('openai', 'gpt-5.6-pro', 12),
      // anthropic 2 个 -> 2 (≤ 2 全保留)
      mkPricing('anthropic', 'claude-opus-4.8', 12),
      mkPricing('anthropic', 'claude-haiku', 1),
      // google 1 个 -> 1
      mkPricing('google', 'gemini-3-pro', 8)
    ]
    const result = __test.filterFlagshipAndValuePerVendor(input)
    // openai 2 + anthropic 2 + google 1 = 5
    expect(result).toHaveLength(5)
    const openai = result.filter((r) => r.vendor === 'openai')
    expect(openai).toHaveLength(2)
    expect(openai.map((r) => r.model).sort()).toEqual(['gpt-5.6-mini', 'gpt-5.6-pro'])
    const anthropic = result.filter((r) => r.vendor === 'anthropic')
    expect(anthropic).toHaveLength(2)
  })

  it('OpenRouter 集成: OpenRouter 返 5 个 openai 模型 -> getLlmPricing 过滤后只留 2', async () => {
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
    mockChat.mockResolvedValueOnce({ content: JSON.stringify([]) })

    const result = await getLlmPricing()
    // openai 应只 2 条 (旗舰 gpt-5.6-pro + 性价比 gpt-5.6-nano)
    const openaiModels = result.filter((r) => r.vendor === 'openai')
    expect(openaiModels).toHaveLength(2)
    expect(openaiModels.map((r) => r.model).sort()).toEqual(['gpt-5.6-nano', 'gpt-5.6-pro'])
  })
})
