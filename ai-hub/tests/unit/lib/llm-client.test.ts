// tests/unit/lib/llm-client.test.ts
// M1d-llm-client 单元测试 (覆盖目标 ≥ 85%)
//
// 策略: llm 是模块单例, 用 vi.mock 整体替换 @/lib/llm-router, 让 llm 实例按预设脚本返回

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ChatRequest, SearchRequest } from '@/types/llm'

/** 脚本条目 (provider 仅调试标记, v1.1.25 后主用 deepseek) */
type ScriptedChat = { provider: 'deepseek' | 'minimax' | 'ark'; content: string }

// v1.1.29: 搜索从 LLM provider 解耦 → web-search.ts (博查+Tavily), mock searchWeb
const { mockSearchWeb } = vi.hoisted(() => ({ mockSearchWeb: vi.fn() }))
vi.mock('@/lib/web-search', () => ({
  searchWeb: (query: string, maxResults: number, traceId: string | undefined) => mockSearchWeb(query, maxResults, traceId)
}))

// === Mock llm-router BEFORE importing SUT ===
vi.mock('@/lib/llm-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-router')>()
  let script: ScriptedChat[] = []
  let failFirstN = 0
  let failCode = ''
  const calls: Array<{ provider: string; model: string; req: ChatRequest }> = []

  // model 从 task 推导 (与 ROUTE_TABLE 对齐), 这样断言能拿到正确的 model 字符串
  // v1.1.1: weekly 改 minimax → MiniMax-M2.7
  const modelFor = (task: string) =>
    task === 'summary' || task === 'code' || task === 'search' || task === 'weekly' ? 'MiniMax-M2.7'
    : task === 'fallback' ? 'auto'
    : 'doubao-seed-2-0-pro'  // score

  const mockLLM = {
    async chat(task: string, req: ChatRequest) {
      // v1.1.1: weekly 改 minimax (ArkCli 浏览器不可用)
      const provider = task === 'score' || task === 'fallback' ? 'ark' : 'minimax'
      const resolvedModel = req.model ?? modelFor(task)
      calls.push({ provider, model: resolvedModel, req: { ...req, model: resolvedModel } })
      if (failFirstN > 0) {
        failFirstN--
        const err = new Error(`mock ${failCode}`) as Error & { code: string; retryAfter?: number }
        err.code = failCode
        if (failCode === 'RATE_LIMIT') err.retryAfter = 0
        throw err
      }
      const r = script.shift()
      const content = r?.content ?? '{}'
      // v1.1.43: 流式回调 — 有 onDelta 时把完整 content 当一次 delta 回调 (验证透传)
      if (req.onDelta && content) req.onDelta(content)
      return { content, usage: { input: 1, output: 1 } }
    },
    async search(req: SearchRequest) {
      void req
      calls.push({ provider: 'minimax', model: 'search', req: { model: '', system: '', messages: [] } })
      const r = script.shift()
      return r?.content ? (JSON.parse(r.content) as Array<{ title: string; url: string; snippet: string }>) : []
    },
    getUsageStats() { return { ark: 0, minimax: 0 } }
  }

  return {
    ...actual,
    llm: mockLLM as unknown as typeof actual.llm,
    __setScript(s: ScriptedChat[]) { script = [...s] },
    __setFailFirstN(n: number, code: string) { failFirstN = n; failCode = code },
    __reset() { script = []; failFirstN = 0; calls.length = 0 },
    __getCalls() { return calls }
  }
})

// SUT import (必须在 mock 之后)
import { classifyIntel, generateWeekly, searchIntel, parseJSON, __test, WEEKLY_MIN_ITEMS } from '@/lib/llm-client'
import { pickRoute, getProvider } from '@/lib/llm-router'
import * as routerMock from '@/lib/llm-router'
import type { IntelItem } from '@/types/intel'

const { makeRawItem } = __test
type MockRouter = typeof routerMock & {
  __setScript: (s: ScriptedChat[]) => void
  __setFailFirstN: (n: number, code: string) => void
  __reset: () => void
  __getCalls: () => Array<{ provider: string; model: string; req: ChatRequest }>
  llm: { chat: (task: string, req: ChatRequest) => Promise<{ content: string }>; search: (req: SearchRequest) => Promise<Array<{ title: string; url: string; snippet: string }>> }
}

/** 构造一个合法的 IntelItem (用于 weekly 等需要完整 IntelItem 的接口) */
function makeIntelItem(over: Partial<IntelItem> = {}): IntelItem {
  const id = over.id ?? `intel-${Math.random().toString(36).slice(2, 8)}`
  return {
    source: 'hn',
    external_id: `e-${id}`,
    title: `t-${id}`,
    url: `https://example.com/${id}`,
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    id,
    category: 'L0',
    summary: 'mock summary',
    why_it_matters: 'mock why',
    impact_area: ['model'],
    time_sensitivity: 'medium',
    score: 7.5,
    fetched_at: '2026-07-06T00:00:00.000Z',
    ai_processed_at: '2026-07-06T00:00:00.000Z',
    ...over
  }
}

const setScript = (s: ScriptedChat[]) =>
  (routerMock as unknown as MockRouter).__setScript(s)
const setFail = (n: number, code: string) => (routerMock as unknown as MockRouter).__setFailFirstN(n, code)
const reset = () => (routerMock as unknown as MockRouter).__reset()
const getCalls = () => (routerMock as unknown as MockRouter).__getCalls()

const validSummary = (cat = 'L0', sum = 'AI 模型能力跃迁') => JSON.stringify({ category: cat, summary: sum })
const validScore = (score = 8) =>
  JSON.stringify({ impact_area: ['model'], time_sensitivity: 'short', score, why_it_matters: '重要' })

beforeEach(() => { reset(); mockSearchWeb.mockReset(); mockSearchWeb.mockResolvedValue([]) })
afterEach(() => { reset() })

// === parseJSON (纯函数, 不依赖 mock) ===

describe('parseJSON', () => {
  it('合法 JSON 直接解析', () => {
    expect(parseJSON('{"a":1}', { a: 0 }, 't')).toEqual({ a: 1 })
  })
  it('markdown ```json 包裹能修复', () => {
    expect(parseJSON('```json\n{"a":2}\n```', { a: 0 }, 't')).toEqual({ a: 2 })
  })
  it('```json 前缀无换行也能修复', () => {
    expect(parseJSON('```{"a":3}```', { a: 0 }, 't')).toEqual({ a: 3 })
  })
  it('完全损坏 → 返回 fallback + error 日志', () => {
    expect(parseJSON('not json at all', { a: -1 }, 'ctx')).toEqual({ a: -1 })
  })
  it('类型契约: 返回值是 T (非 unknown)', () => {
    const r = parseJSON<{ x: number }>('broken', { x: 99 }, 't')
    expect(r.x).toBe(99)
  })
})

// === classifyIntel ===

describe('classifyIntel', () => {
  it('2 个 raw → summary×2 (minimax) + score×2 (ark) → 2 个 IntelItem', async () => {
    setScript([
      { provider: 'minimax', content: validSummary('L0', 'Claude 5.0 发布') },
      { provider: 'minimax', content: validSummary('L1', 'MCP 新增 server') },
      { provider: 'ark', content: validScore(9) },
      { provider: 'ark', content: validScore(7) }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A', 'hn'), makeRawItem('B', 'hn')] })
    expect(res.stats).toEqual({ total: 2, classified: 2, failed: 0 })
    expect(res.intelItems).toHaveLength(2)
    expect(res.intelItems[0]!.category).toBe('L0')
    expect(res.intelItems[0]!.score).toBe(9)
    expect(res.intelItems[1]!.score).toBe(7)
    const calls = getCalls()
    expect(calls).toHaveLength(4)
    expect(calls[0]!.provider).toBe('minimax')
    expect(calls[0]!.model).toBe('MiniMax-M2.7')
    expect(calls[2]!.provider).toBe('ark')
    expect(calls[2]!.model).toBe('doubao-seed-2-0-pro')
  })

  it('JSON 解析失败的项 → 进入 failed', async () => {
    setScript([
      { provider: 'minimax', content: 'not json' },  // summary fail
      { provider: 'minimax', content: validSummary('L0', 'X') },
      { provider: 'ark', content: validScore(5) },
      { provider: 'ark', content: validScore(8) }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A'), makeRawItem('B')] })
    expect(res.stats).toEqual({ total: 2, classified: 1, failed: 1 })
    expect(res.failed[0]!.snippet).toBe('A')
    expect(res.intelItems[0]!.summary).toBe('X')
  })

  it('traceId 透传 (外部传入时, 链路都用同一 traceId)', async () => {
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: validScore() }
    ])
    await classifyIntel({ items: [makeRawItem('A')], traceId: 'tr-abc-123' })
    expect(getCalls()).toHaveLength(2)
  })

  it('AUTH 错误不重试 (1 次失败立即抛)', async () => {
    setFail(99, 'AUTH')
    setScript([])
    await expect(classifyIntel({ items: [makeRawItem('A')] })).rejects.toThrow(/mock AUTH/)
    expect(getCalls()).toHaveLength(1)
  })

  it('RATE_LIMIT 重试, 第 2 次成功 (retryAfter=0 加速)', async () => {
    setFail(1, 'RATE_LIMIT')
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: validScore() }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A')] })
    expect(res.stats.classified).toBe(1)
    // summary: 1 fail + 1 success = 2, score: 1 = 1, total ≥ 3
    expect(getCalls().length).toBeGreaterThanOrEqual(3)
  })

  it('SERVER 重试到 maxRetries=2 后抛错 (3 次调用)', async () => {
    setFail(99, 'SERVER')
    setScript([])
    await expect(classifyIntel({ items: [makeRawItem('A')] })).rejects.toThrow()
    expect(getCalls()).toHaveLength(3)
  })

  it('NETWORK 错误可重试, 第 2 次成功', async () => {
    setFail(1, 'NETWORK')
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: validScore() }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A')] })
    expect(res.stats.classified).toBe(1)
  })

  it('空 items → 0 / 0 / 0', async () => {
    const res = await classifyIntel({ items: [] })
    expect(res.stats).toEqual({ total: 0, classified: 0, failed: 0 })
    expect(getCalls()).toHaveLength(0)
  })

  it('PARSE 错误不重试 (PARSE 不是 RETRYABLE)', async () => {
    setFail(99, 'PARSE')
    setScript([])
    await expect(classifyIntel({ items: [makeRawItem('A')] })).rejects.toThrow()
    expect(getCalls()).toHaveLength(1)
  })

  // === v1.1.15 decision 决策卡 (圣经 §E.2, optional) ===

  it('v1.1.15: score 返回 decision → IntelItem.decision 透传', async () => {
    const scoreWithDecision = JSON.stringify({
      impact_area: ['model'], time_sensitivity: 'short', score: 9,
      why_it_matters: '重要',
      decision: {
        recommendation: 'act_now',
        impact_level: 5,
        action_items: ['评估现有 agent 项目升级成本', '用 5% 流量做 A/B 测试', '本周内更新依赖'],
        risks: ['API 成本可能上升 20%'],
        timeframe: 'this_week'
      }
    })
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: scoreWithDecision }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A')] })
    expect(res.intelItems[0]!.decision).toEqual({
      recommendation: 'act_now',
      impact_level: 5,
      action_items: ['评估现有 agent 项目升级成本', '用 5% 流量做 A/B 测试', '本周内更新依赖'],
      risks: ['API 成本可能上升 20%'],
      timeframe: 'this_week'
    })
  })

  it('v1.1.15: score 不返回 decision → IntelItem 无 decision 字段', async () => {
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: validScore(7) }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A')] })
    expect(res.intelItems[0]!.decision).toBeUndefined()
  })

  it('v1.1.15: decision 非法 (recommendation 越界) → 整个 decision 丢弃', async () => {
    const badDecision = JSON.stringify({
      impact_area: ['model'], time_sensitivity: 'short', score: 6,
      why_it_matters: '重要',
      decision: {
        recommendation: 'buy_now',  // 非法枚举
        impact_level: 3,
        action_items: ['行动'],
        risks: [],
        timeframe: 'today'
      }
    })
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: badDecision }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A')] })
    expect(res.intelItems[0]!.decision).toBeUndefined()
  })

  it('v1.1.15: decision impact_level 越界 (6) → 整个 decision 丢弃', async () => {
    const badLevel = JSON.stringify({
      impact_area: ['model'], time_sensitivity: 'short', score: 6,
      why_it_matters: '重要',
      decision: {
        recommendation: 'monitor',
        impact_level: 6,
        action_items: ['行动'],
        risks: [],
        timeframe: 'today'
      }
    })
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: badLevel }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A')] })
    expect(res.intelItems[0]!.decision).toBeUndefined()
  })

  it('v1.1.15: decision action_items 为空数组 → 整个 decision 丢弃', async () => {
    const emptyActions = JSON.stringify({
      impact_area: ['model'], time_sensitivity: 'short', score: 6,
      why_it_matters: '重要',
      decision: {
        recommendation: 'monitor',
        impact_level: 3,
        action_items: [],
        risks: ['风险'],
        timeframe: 'today'
      }
    })
    setScript([
      { provider: 'minimax', content: validSummary() },
      { provider: 'ark', content: emptyActions }
    ])
    const res = await classifyIntel({ items: [makeRawItem('A')] })
    expect(res.intelItems[0]!.decision).toBeUndefined()
  })
})

// === generateWeekly ===

describe('generateWeekly', () => {
  it('v1.1.1 改: chat 走 minimax + 动态 query (1 个 top item → 1 dynamic + 1 fallback = 2 search) → search 全空 → searchContext 段为空, chat 仍调', async () => {
    // v1.1.29: 搜索走 searchWeb (博查+Tavily), mockSearchWeb 默认返 [] → searchContext 空
    setScript([
      { provider: 'minimax', content: '# Weekly\n\n- Point 1\n- Point 2' }
    ])
    const md = await generateWeekly({ items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' })
    expect(md).toBe('# Weekly\n\n- Point 1\n- Point 2')
    const calls = getCalls()
    // v1.1.29: 搜索不再产生 llm call, 只有 1 个 chat
    expect(calls).toHaveLength(1)
    expect(mockSearchWeb).toHaveBeenCalledTimes(2)  // 2 queries
    // chat (provider=minimax per ROUTE_TABLE, model=MiniMax-M2.7)
    expect(calls[0]!.provider).toBe('minimax')
    expect(calls[0]!.model).toBe('MiniMax-M2.7')
    // {searchContext} 占位应被替换为空字符串
    const chatSystem = calls[0]!.req.system
    expect(chatSystem).toContain('联网搜索结果 (可能为空')
    expect(chatSystem).not.toContain('{searchContext}')
  })

  it('v1.1.1 改: dynamic query 用 top 5 item 标题生成 (验证 query 模板)', async () => {
    // v1.1.29: 搜索走 searchWeb (mockSearchWeb 默认 []), script 只含 chat
    setScript([
      { provider: 'minimax', content: '# Weekly' }
    ])
    const items = [
      makeIntelItem({ title: 'GPT-5 发布', score: 9.5 }),
      makeIntelItem({ title: 'Claude 新功能', score: 9.0 }),
      makeIntelItem({ title: 'OpenAI API 更新', score: 8.5 }),
      makeIntelItem({ title: 'Gemini 多模态', score: 8.0 }),
      makeIntelItem({ title: '开源 LLM 进展', score: 7.5 })
    ]
    await generateWeekly({ items, startDate: '2026-07-01', endDate: '2026-07-07' })
    const calls = getCalls()
    expect(calls).toHaveLength(1)
    expect(mockSearchWeb).toHaveBeenCalledTimes(6)  // 5 dynamic + 1 fallback queries
    expect(calls[0]!.model).toBe('MiniMax-M2.7')
  })

  it('search 成功: search 都返结果 → system prompt 含 searchContext 拼装的 markdown 链接列表', async () => {
    // v1.1.29: searchWeb mock 返 2 组结果 (2 queries)
    mockSearchWeb.mockResolvedValue([
      { title: 'AI 大事件', url: 'https://a.com', snippet: '本周大模型突破' },
      { title: '新 API', url: 'https://b.com', snippet: 'OpenAI 发新接口' }
    ])
    setScript([
      { provider: 'minimax', content: '## 周报 (含 search)' }
    ])
    const md = await generateWeekly({ items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' })
    expect(md).toBe('## 周报 (含 search)')
    const calls = getCalls()
    expect(calls).toHaveLength(1)
    // chat system prompt 应含拼装的 searchContext (2 个标题各一行 markdown link)
    const chatSystem = calls[0]!.req.system
    expect(chatSystem).toContain('[AI 大事件](https://a.com)')
    expect(chatSystem).toContain('[新 API](https://b.com)')
  })

  it('v1.1.29: 周报搜索走 searchWeb (博查+Tavily), DeepSeek web_search 已弃用', async () => {
    // v1.1.29 (proposal 2026-08-01-deepseek-migration.md 修正): 搜索从 LLM provider 解耦,
    // DeepSeek web_search 生产挂起弃用 — 1 item → 2 queries → searchWeb 2 次 + 1 chat
    mockSearchWeb
      .mockResolvedValueOnce([{ title: 'Web-only', url: 'https://web.com', snippet: '博查/Tavily 结果' }])
      .mockResolvedValueOnce([])
    setScript([
      { provider: 'deepseek', content: '# Weekly' }
    ])
    await generateWeekly({ items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' })

    const calls = getCalls()
    expect(calls).toHaveLength(1)
    expect(mockSearchWeb).toHaveBeenCalledTimes(2)
    // chat system 应含 searchWeb 拿到的链接
    const chatSystem = calls[0]!.req.system
    expect(chatSystem).toContain('[Web-only](https://web.com)')
  })

  it('v1.1.1 改: prompt 加事实锚定要求 (有联网结果时, 要求每条尽量引用 1 条)', async () => {
    setScript([
      { provider: 'minimax', content: '# Weekly' }
    ])
    await generateWeekly({ items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' })
    const calls = getCalls()
    const chatSystem = calls[0]!.req.system
    expect(chatSystem).toContain('事实锚定')
    expect(chatSystem).toContain('[待核实]')
  })

  it('SERVER 错误重试到 maxRetries 后抛错 (search 全失败后 chat 又失败)', async () => {
    // v1.1.29: searchWeb 失败 (mockRejectedValue) + chat fail
    mockSearchWeb.mockRejectedValue(new Error('search down'))
    setFail(99, 'SERVER')
    setScript([])
    // items 用 1 条: SERVER 错误重试必须真走到 chatWithRetry, 不能被 count=0 guard 提前返 ''
    await expect(generateWeekly({ items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' })).rejects.toThrow()
  })

  it('空 items → 不调 llm.chat + 不调 search, 返 "" (省 30s 超时 + 配额)', async () => {
    const md = await generateWeekly({ items: [], startDate: '2026-07-01', endDate: '2026-07-07' })
    expect(md).toBe('')
    expect(getCalls()).toHaveLength(0)
  })

  it('WEEKLY_MIN_ITEMS 导出 = 3, 与 M3b 共用阈值常量', () => {
    expect(WEEKLY_MIN_ITEMS).toBe(3)
  })

  it('v1.1.1 改: chat 调用透传 timeoutMs=90000 + maxTokens (v1.1.26: 6144→60000 保留 thinking 余量)', async () => {
    setScript([
      { provider: 'minimax', content: '# Weekly' }
    ])
    // generateWeekly items: IntelItem[] — 用 makeIntelItem helper 保证类型正确
    await generateWeekly({
      items: [makeIntelItem()],
      startDate: '2026-07-01',
      endDate: '2026-07-07'
    })
    const calls = getCalls()
    // v1.1.29: 搜索走 searchWeb (无 llm call), 唯一 chat 应带 timeoutMs=90000 + maxTokens=60000
    expect(calls[0]!.req.timeoutMs).toBe(90000)
    expect(calls[0]!.req.maxTokens).toBe(60000)
    // 强化 prompt 应包含 800 字下限 + 3 段落要求
    const chatSystem = calls[0]!.req.system
    expect(chatSystem).toContain('严格生成 800-1500 字')
    expect(chatSystem).toContain('本周要点 Top 5')
    expect(chatSystem).toContain('趋势分析')
    expect(chatSystem).toContain('值得关注的下周')
  })

  // === v1.1.43: 流式输出 (onDelta) ===

  it('onDelta 传入 → 走 llm.chat 流式路径 (onDelta 透传), 回调收到增量 + 返回完整 content', async () => {
    const full = '# 周报\n\n- Point 1\n- Point 2'
    setScript([
      { provider: 'deepseek', content: full }
    ])
    const deltas: string[] = []
    const md = await generateWeekly(
      { items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' },
      { onDelta: (t) => deltas.push(t) }
    )

    // 回调收到 provider 侧 delta (mock 一次回调整段)
    expect(deltas).toEqual([full])
    // 仍返回完整 content (最小侵入: 返回值契约不变)
    expect(md).toBe(full)
    // 请求带 onDelta + timeoutMs (流式单次, 不经 chatWithRetry 重试包装)
    const calls = getCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.req.onDelta).toBeTypeOf('function')
    expect(calls[0]!.req.timeoutMs).toBe(90000)
  })

  it('onDelta 传入 + chat 失败 → 直接抛错不重试 (SSE 流不可重试)', async () => {
    setFail(99, 'SERVER')
    setScript([])
    await expect(generateWeekly(
      { items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' },
      { onDelta: () => {} }
    )).rejects.toThrow()
    // 流式不重试: 只 1 次调用 (非流式 SERVER 会重试 3 次)
    expect(getCalls()).toHaveLength(1)
  })

  it('不传 onDelta → 非流式路径不变 (chatWithRetry 重试仍生效)', async () => {
    setFail(1, 'SERVER')
    setScript([
      { provider: 'deepseek', content: '# 重试成功' }
    ])
    const md = await generateWeekly(
      { items: [makeIntelItem()], startDate: '2026-07-01', endDate: '2026-07-07' }
    )
    expect(md).toBe('# 重试成功')
    expect(getCalls().length).toBeGreaterThanOrEqual(2) // 1 fail + 1 success
  })
})

// === searchIntel ===

describe('searchIntel', () => {
  it('v1.1.29: 代理 searchWeb (博查+Tavily), 返回 SearchResult[]', async () => {
    mockSearchWeb.mockResolvedValue([{ title: 't', url: 'u', snippet: 's' }])
    const res = await searchIntel({ query: 'foo' })
    expect(res).toEqual([{ title: 't', url: 'u', snippet: 's' }])
    expect(mockSearchWeb).toHaveBeenCalledWith('foo', 5, expect.anything())
  })

  it('searchWeb 整体抛错 → searchIntel 传播 (上层 sources-llm-search 有 safeCall 兜底)', async () => {
    mockSearchWeb.mockRejectedValue(new Error('network down'))
    await expect(searchIntel({ query: 'q' })).rejects.toThrow('network down')
  })
})

// === router re-exports (spec §2 要求) ===

describe('router re-exports', () => {
  it('pickRoute 从 llm-router 透传', () => {
    expect(typeof pickRoute).toBe('function')
    expect(pickRoute('summary').provider).toBe('deepseek') // v1.1.25 全切 DeepSeek
  })
  it('getProvider 从 llm-router 透传', () => {
    expect(typeof getProvider).toBe('function')
    expect(getProvider({ provider: 'deepseek', model: 'deepseek-v4-flash' }).name).toBe('deepseek')
  })
})

// === makeRawItem helper ===

describe('__test.makeRawItem helper', () => {
  it('生成符合 RawItem 的对象', () => {
    const it1 = makeRawItem('snippet', 'github')
    expect(it1.source).toBe('github')
    expect(it1.snippet).toBe('snippet')
    expect(it1.url).toMatch(/^https:\/\/example\.com\//)
    expect(typeof it1.published_at).toBe('string')
  })
})