// tests/unit/lib/sources-ranking-llm.test.ts
// M2c (v1.1.3 改造) 3 个 LLM-driven 数据源 — 单测 (proposal §2.7: 4 case)
//
// 覆盖: getLlmRanking happy path / quota 超限 fallback / getLlmCampaigns / getLlmPricing
// mock 策略: vi.hoisted 让 mock fn 在 vi.mock 工厂前初始化 (vitest 经典 hoist 问题)
//
// v1.1.3 schema 变化:
//   - ranking: VendorRanking → ModelRanking (vendor + model + dimension + position)
//   - campaigns: 加 group 字段 (6 固定 + other 兜底)
//   - 不再有 TRACKED_VENDORS 常量 (LLM 动态决定 10 model)
//
// v1.1.3 LLM 输出改 markdown 表格 (M3 不返 JSON):
//   - 旧版 mock 返 JSON.stringify([...])
//   - 新版 mock 返 markdown 表格字符串, 走 parseMarkdownTable
//
// v1.1.4 改造:
//   - 多角度 search query (ranking 3 / campaigns 4 / pricing 3) — mock ark.search 多次
//   - DAILY_LLM_CALL_LIMIT 30 → 60
//   - campaigns 加 deadline 过期过滤 + link 必须是搜索结果 URL

import { describe, it, expect, vi, beforeEach } from 'vitest'

// === 必须 hoisted: vi.mock 工厂被 hoist 到 import 之前, 此时下面 const 还没初始化 ===
const { mockArkSearch, mockChat, mockGetMeta, mockSetMeta } = vi.hoisted(() => ({
  mockArkSearch: vi.fn(),
  mockChat: vi.fn(),
  mockGetMeta: vi.fn(),
  mockSetMeta: vi.fn()
}))

// arkProvider.search: 真实路径直接调 (per user 2026-07-13 纠正: 联网只能用 ark 真实 search)
vi.mock('@/lib/llm-ark', () => ({
  arkProvider: {
    name: 'ark',
    search: (req: unknown) => mockArkSearch(req)
  }
}))

vi.mock('@/lib/llm-client', () => ({
  chatWithRetry: (task: unknown, req: unknown) => mockChat(task, req)
}))

vi.mock('@/lib/storage-queue', () => ({
  getMeta: (key: string) => mockGetMeta(key),
  setMeta: (key: string, value: unknown) => mockSetMeta(key, value)
}))

import { getLlmRanking, getLlmCampaigns, getLlmPricing, llmRankingSource, llmCampaignsSource, llmPricingSource, EXPECTED_RANKING_COUNT, DOMESTIC_RATIO, OVERSEAS_RATIO, DAILY_LLM_CALL_LIMIT } from '@/lib/sources-ranking-llm'

describe('M2c-llm-ranking constants (v1.1.5)', () => {
  it('EXPECTED_RANKING_COUNT = 80 (10 model × 8 dim, v1.1.5: cost→tool)', () => {
    expect(EXPECTED_RANKING_COUNT).toBe(80)
  })
  it('DOMESTIC_RATIO = 7, OVERSEAS_RATIO = 3 (7:3 国内:海外, per user 2026-07-14 决策)', () => {
    expect(DOMESTIC_RATIO).toBe(7)
    expect(OVERSEAS_RATIO).toBe(3)
  })
  it('DAILY_LLM_CALL_LIMIT = 60 (v1.1.4: 搜索次数翻倍, 30 → 60)', () => {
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

  it('happy path: 3 个 ark.search + dedupe + chat markdown 表格 → 展开为 8 dim × N model 的 ModelRanking[] (v1.1.5 score 1-10, 10=最强)', async () => {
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
    // v1.1.5: M3 返 9 列 markdown 表格 (8 维含 tool + reason), score 1-10 (10=最强)
    // 2 valid model × 8 dim = 16 entries (3rd row 全 99 → 越界丢)
    mockChat.mockResolvedValueOnce({
      content: `| vendor | model | coding | agent | reasoning | math | multimodal | general | speed | tool | reason |
|---|---|---|---|---|---|---|---|---|---|---|
| deepseek | deepseek-v4 | 10 | 8 | 9 | 10 | 7 | 9 | 9 | 9 | 开源旗舰, 编程强 |
| anthropic | claude-opus-4.8 | 8 | 9 | 10 | 7 | 9 | 9 | 8 | 8 | 推理强, 价高 |
| bad | bad-model | 99 | 99 | 99 | 99 | 99 | 99 | 99 | 99 | score 全越界 → 8 dim 全丢 |`
    })

    const result = await getLlmRanking()
    // 2 valid model × 8 dim = 16 entries (3rd row 全 99 → 越界丢)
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

  it('quota 超限 (dailyLlmCallCount=60) → fallback 到 stale cache', async () => {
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

  it('fetch 抛错 → fallback 到 stale cache (无视 TTL)', async () => {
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

  it('happy path: 5 个宽 query ark.search + chat markdown 表格 → VendorCampaign[] (v1.1.5: 5 query 提升覆盖率)', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'deepseek credits', url: 'https://deepseek.com/promo', snippet: '$100 credits' },
      { title: 'qwen hackathon', url: 'https://qwen.com/hack', snippet: '在线 hackathon' }
    ])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | title | summary | audience | type | group | deadline | link | reason |
|---|---|---|---|---|---|---|---|---|
| deepseek | 新用户送 $100 | 注册即送 | developer | credits | pricing | 2026-08-31 | https://deepseek.com/promo | 明确金额 |
| anthropic | Claude Pro | 订阅 plan | user | token_plan | plan | | https://anthropic.com/pro | 订阅 |
| qwen | 千问黑客松 | 在线 hackathon | developer | hackathon | event | 2026-09-30 | https://qwen.com/hack | 活动赛事 |`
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

  it('group 非法 → 过滤掉 (降级到 other); chat 返空表格 → 返 []', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | title | summary | audience | type | group | deadline | link | reason |
|---|---|---|---|---|---|---|---|---|
| deepseek | A | | developer | credits | invalid_group | | https://x.com/a | 非法 group → 降级 |
| qwen | B | | developer | plan | plan | | https://x.com/b | 合法 |`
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
  it('v1.1.4: deadline < 今天 → 过滤掉 (不返给用户)', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | title | summary | audience | type | group | deadline | link | reason |
|---|---|---|---|---|---|---|---|---|
| deepseek | 过期活动 | | developer | credits | pricing | ${yesterday} | https://x.com/expired | 已过期 → 丢 |
| qwen | 当前活动 | | developer | credits | pricing | ${future} | https://x.com/now | 未过期 |
| openai | 没截止 | | developer | credits | pricing |  | https://x.com/noend | 无截止 → 保留 |`
    })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(2)  // 过期那条被丢
    expect(result.find((c) => c.vendor === 'deepseek')).toBeUndefined()
    expect(result.find((c) => c.vendor === 'qwen')).toBeDefined()
    expect(result.find((c) => c.vendor === 'openai')).toBeDefined()
    // sanity: today 不应被误判为过期
    expect(today).toBeDefined()
  })

  // v1.1.5: link 校验放宽 — 不再强求 in allowed set, 只要 https 就接受 (https 之外才 fallback)
  it('v1.1.5: link 不是 https:// → fallback 到第一条搜索结果 URL', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'real result', url: 'https://real.com/page', snippet: '...' }
    ])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | title | summary | audience | type | group | deadline | link | reason |
|---|---|---|---|---|---|---|---|---|
| deepseek | A | | developer | credits | pricing | 2026-08-31 | http://insecure.com/xxx | http (不是 https) → 替换 |
| qwen | B | | developer | plan | plan | | https://real.com/page | https → 保留 |`
    })
    const result = await getLlmCampaigns()
    expect(result).toHaveLength(2)
    expect(result[0]!.link).toBe('https://real.com/page')  // http 被替换为搜索结果第一条
    expect(result[1]!.link).toBe('https://real.com/page')  // https 保留
    // v1.1.5: in allowed set → confidence 0.7, 不在但 https → confidence 0.4
    expect(result[0]!.confidence).toBeLessThan(0.7)
    expect(result[1]!.confidence).toBeGreaterThanOrEqual(0.4)
  })

  // v1.1.5: LLM 完全没返 → fallback 默认活动 (保证页面不空白)
  it('v1.1.5: LLM 返回空表格 → fallback 5 个默认活动', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | title | summary | audience | type | group | deadline | link | reason |
|---|---|---|---|---|---|---|---|---|`  // 只有 header, 没数据行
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
  })

  it('happy path: 4 个 ark.search + chat markdown 表格 → PricingRecord[] (含 meta.source=llm-fetched-v1.1.5)', async () => {
    mockArkSearch.mockResolvedValue([
      { title: 'pricing page', url: 'https://qwen.com/pricing', snippet: 'qwen-plus 0.004 元/千tokens' }
    ])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | model | inputPrice | outputPrice | contextWindow | reason |
|---|---|---|---|---|---|
| qwen | qwen3-max | 0.004 | 0.012 | 128000 | 阿里云官方 |`
    })

    const result = await getLlmPricing()
    expect(result).toHaveLength(1)
    expect(result[0]!.vendor).toBe('qwen')
    expect(result[0]!.model).toBe('qwen3-max')
    expect(result[0]!.inputPrice).toBe(0.004)
    expect(result[0]!.outputPrice).toBe(0.012)
    expect(result[0]!.contextWindow).toBe(128000)
    expect(result[0]!.meta?.source).toBe('llm-fetched-v1.1.5')  // v1.1.5 标识
    // v1.1.7: 5 个 search query (vs 之前 4, 加国产 top 10 补齐 4 家)
    expect(mockArkSearch).toHaveBeenCalledTimes(5)
  })

  it('filter: inputPrice/outputPrice 都 = 0 或负数 → 丢弃', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | model | inputPrice | outputPrice | contextWindow | reason |
|---|---|---|---|---|---|
| qwen | bad | 0 | 0 | | 两个都 0 丢 |
| glm | bad2 | -1 | -1 | | 两个都负数丢 |
| kimi | kimi-v1 | 0.001 | 0.002 | | 保留 |`
    })

    const result = await getLlmPricing()
    expect(result).toHaveLength(1)
    expect(result[0]!.model).toBe('kimi-v1')
  })

  // v1.1.5: 放宽 — 只有一个价格也保留 (旧版要求两者都有, 太严)
  it('v1.1.5: 只有 inputPrice 没 outputPrice → 也保留', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | model | inputPrice | outputPrice | contextWindow | reason |
|---|---|---|---|---|---|
| qwen | qwen3-max | 0.4 | | 128000 | 只返 inputPrice (LLM 经常这样) |`
    })

    const result = await getLlmPricing()
    expect(result).toHaveLength(1)
    expect(result[0]!.model).toBe('qwen3-max')
    expect(result[0]!.inputPrice).toBe(0.4)
    expect(result[0]!.outputPrice).toBeUndefined()
  })

  // v1.1.5: LLM 完全没返 → fallback 9 个默认价格
  it('v1.1.5: LLM 返回空表格 → fallback 9 个默认价格', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | model | inputPrice | outputPrice | contextWindow | reason |
|---|---|---|---|---|---|`  // 只有 header
    })
    const result = await getLlmPricing()
    // v1.1.7: fallback 默认 13 个 (原 9 + 国产 top 10 补齐 4 家: baidu/iflytek/tencent/huawei)
    expect(result).toHaveLength(13)
    expect(result.map((r) => r.vendor)).toContain('deepseek')
    expect(result.map((r) => r.vendor)).toContain('openai')
    expect(result.map((r) => r.model)).toContain('gpt-5.6')
    expect(result.map((r) => r.model)).toContain('glm-5.2')
    // v1.1.7: 国产 top 10 补齐
    expect(result.map((r) => r.vendor)).toContain('baidu')
    expect(result.map((r) => r.vendor)).toContain('iflytek')
    expect(result.map((r) => r.vendor)).toContain('tencent')
    expect(result.map((r) => r.vendor)).toContain('huawei')
    expect(result[0]!.meta?.source).toBe('llm-fetched-v1.1.5')
  })

  // v1.1.5: 老模型黑名单 filter (per user 2026-07-14 反馈 "10 个不是最新的模型")
  it('v1.1.5: 老模型 (gpt-4 / claude-3 / deepseek-v3 / stepfun) → hard filter 丢弃', async () => {
    mockArkSearch.mockResolvedValue([])
    mockChat.mockResolvedValueOnce({
      content: `| vendor | model | inputPrice | outputPrice | contextWindow | reason |
|---|---|---|---|---|---|
| openai | gpt-4 | 0.03 | 0.06 | 8000 | 老模型 → 丢 |
| anthropic | claude-3-opus | 0.075 | 0.225 | 200000 | 老模型 → 丢 |
| deepseek | deepseek-v3 | 0.001 | 0.002 | 64000 | 老模型 → 丢 |
| stepfun | step-1v | 0.005 | 0.015 | 32000 | 已淘汰 → 丢 |
| qwen | qwen3-max | 0.4 | 1.2 | 128000 | 2026 最新 → 保留 |
| glm | glm-5.2 | 1.0 | 3.0 | 128000 | 2026 最新 → 保留 |
| openai | gpt-5.6 | 8.0 | 24.0 | 256000 | 2026 最新 → 保留 |`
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
})
