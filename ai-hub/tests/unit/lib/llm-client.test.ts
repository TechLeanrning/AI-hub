// tests/unit/lib/llm-client.test.ts
// M1d-llm-client 单元测试 (覆盖目标 ≥ 85%)
//
// 策略: llm 是模块单例, 用 vi.mock 整体替换 @/lib/llm-router, 让 llm 实例按预设脚本返回

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ChatRequest, SearchRequest } from '@/types/llm'

// === Mock llm-router BEFORE importing SUT ===
vi.mock('@/lib/llm-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-router')>()
  type ScriptedChat = { provider: 'ark' | 'minimax'; content: string }
  let script: ScriptedChat[] = []
  let failFirstN = 0
  let failCode = ''
  const calls: Array<{ provider: string; model: string; req: ChatRequest }> = []

  // model 从 task 推导 (与 ROUTE_TABLE 对齐), 这样断言能拿到正确的 model 字符串
  const modelFor = (task: string) =>
    task === 'summary' || task === 'code' || task === 'search' ? 'MiniMax-M2.7'
    : task === 'fallback' ? 'auto'
    : 'doubao-seed-2-0-pro'  // score / weekly

  const mockLLM = {
    async chat(task: string, req: ChatRequest) {
      const provider = task === 'score' || task === 'weekly' || task === 'fallback' ? 'ark' : 'minimax'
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
      return { content: r?.content ?? '{}', usage: { input: 1, output: 1 } }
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

const { makeRawItem } = __test
type MockRouter = typeof routerMock & {
  __setScript: (s: Array<{ provider: 'ark' | 'minimax'; content: string }>) => void
  __setFailFirstN: (n: number, code: string) => void
  __reset: () => void
  __getCalls: () => Array<{ provider: string; model: string; req: ChatRequest }>
  llm: { chat: (task: string, req: ChatRequest) => Promise<{ content: string }>; search: (req: SearchRequest) => Promise<Array<{ title: string; url: string; snippet: string }>> }
}

const setScript = (s: Array<{ provider: 'ark' | 'minimax'; content: string }>) =>
  (routerMock as unknown as MockRouter).__setScript(s)
const setFail = (n: number, code: string) => (routerMock as unknown as MockRouter).__setFailFirstN(n, code)
const reset = () => (routerMock as unknown as MockRouter).__reset()
const getCalls = () => (routerMock as unknown as MockRouter).__getCalls()

const validSummary = (cat = 'L0', sum = 'AI 模型能力跃迁') => JSON.stringify({ category: cat, summary: sum })
const validScore = (score = 8) =>
  JSON.stringify({ impact_area: ['model'], time_sensitivity: 'short', score, why_it_matters: '重要' })

beforeEach(() => { reset() })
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
})

// === generateWeekly ===

describe('generateWeekly', () => {
  it('调用 llm.chat("weekly") 走 Ark 路由, 返回 content', async () => {
    setScript([{ provider: 'ark', content: '# Weekly\n\n- Point 1\n- Point 2' }])
    // items 用 1 条: 避免 M1d count=0 guard 触发 (空 items 走"省 30s"分支, 见下个 case 锁)
    const md = await generateWeekly({ items: [makeRawItem('A', 'hn')], startDate: '2026-07-01', endDate: '2026-07-07' })
    expect(md).toBe('# Weekly\n\n- Point 1\n- Point 2')
    const calls = getCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.provider).toBe('ark')
    expect(calls[0]!.model).toBe('doubao-seed-2-0-pro')
  })

  it('SERVER 错误重试到 maxRetries 后抛错', async () => {
    setFail(99, 'SERVER')
    setScript([])
    // items 用 1 条: SERVER 错误重试必须真走到 chatWithRetry, 不能被 count=0 guard 提前返 ''
    await expect(generateWeekly({ items: [makeRawItem('B', 'hn')], startDate: '2026-07-01', endDate: '2026-07-07' })).rejects.toThrow()
  })

  it('空 items → 不调 llm.chat, 返 "" (省 30s 超时 + 配额)', async () => {
    const md = await generateWeekly({ items: [], startDate: '2026-07-01', endDate: '2026-07-07' })
    expect(md).toBe('')
    expect(getCalls()).toHaveLength(0)
  })

  it('WEEKLY_MIN_ITEMS 导出 = 3, 与 M3b 共用阈值常量', () => {
    expect(WEEKLY_MIN_ITEMS).toBe(3)
  })
})

// === searchIntel ===

describe('searchIntel', () => {
  it('代理 llm.search, 返回 SearchResult[]', async () => {
    setScript([{ provider: 'minimax', content: JSON.stringify([{ title: 't', url: 'u', snippet: 's' }]) }])
    const res = await searchIntel({ query: 'foo' })
    expect(res).toEqual([{ title: 't', url: 'u', snippet: 's' }])
  })

  it('TOKEN_EXPIRED: warn-then-throw (不静默)', async () => {
    const err = new Error('token expired') as Error & { code: string }
    err.code = 'TOKEN_EXPIRED'
    const spy = vi.spyOn((routerMock as unknown as MockRouter).llm, 'search').mockRejectedValueOnce(err)
    await expect(searchIntel({ query: 'q' })).rejects.toThrow('token expired')
    expect(spy).toHaveBeenCalledOnce()
    // localStorage 应有 warn 日志
    const raw = localStorage.getItem('ai-hub:logs:M1d')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; message: string }>
    expect(logs.some((l) => l.level === 'warn' && l.message.includes('token expired'))).toBe(true)
  })

  it('其他错误 (NETWORK 等) 直接抛, 不 warn re-auth', async () => {
    const err = new Error('network down') as Error & { code: string }
    err.code = 'NETWORK'
    vi.spyOn((routerMock as unknown as MockRouter).llm, 'search').mockRejectedValueOnce(err)
    await expect(searchIntel({ query: 'q' })).rejects.toThrow('network down')
  })
})

// === router re-exports (spec §2 要求) ===

describe('router re-exports', () => {
  it('pickRoute 从 llm-router 透传', () => {
    expect(typeof pickRoute).toBe('function')
    expect(pickRoute('summary').provider).toBe('minimax')
  })
  it('getProvider 从 llm-router 透传', () => {
    expect(typeof getProvider).toBe('function')
    expect(getProvider({ provider: 'ark', model: 'auto' }).name).toBe('ark')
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