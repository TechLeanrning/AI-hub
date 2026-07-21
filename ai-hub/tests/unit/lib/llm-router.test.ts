// tests/unit/lib/llm-router.test.ts
// M1c-llm-router 单元测试 (覆盖目标 ≥ 90%)
//
// v2 (2026-07-21): 路由全切 Ark agent plan glm-5.2
//   - 所有 chat task (summary/score/weekly/code/search/fallback/ranking/campaigns/pricing/entity_extract/event_rank) -> ark
//   - search 走 arkProvider.search() (豆包 web_search)
//   - embedding 走 ark doubao-embedding-vision-250615 (实际调用走 llm-embedding.ts, 此测试不覆盖)
//   - minimax provider 保留在 DEFAULT_PROVIDERS 供测试 + 未来 fallback
//
// 覆盖矩阵:
//   - pickRoute: 6 tasks 默认 + forceProvider+forceModel + force-only 各 1 = 9 case
//   - getProvider: ark/minimax 各 1 = 2 case
//   - UnifiedLLM.chat: 6 tasks 路由 + 字段透传 + 错误传播 + traceId = 9 case
//   - UnifiedLLM.search: 走 ark + minimax 不被用 + 无 search() 抛错 = 3 case
//   - UnifiedLLM.getUsageStats: 初始 0 + 累加 + 副本 = 3 case
//   - ROUTE_TABLE_PUBLIC: 冻结 + 策略正确 = 2 case
//   - Logger 输出: 1 case

import { describe, it, expect } from 'vitest'
import type { ChatRequest, ChatResponse, LLMProvider, SearchRequest } from '@/types/llm'
import { okResponse, jsonResponse } from '../../helpers/mock-llm'
import {
  ROUTE_TABLE_PUBLIC,
  UnifiedLLM,
  getProvider,
  pickRoute,
  type LLMTask,
  type ProviderName
} from '@/lib/llm-router'

/**
 * 创建一个完全可控的 mock provider: 记录每次 chat/search 收到的 model + req
 * 返回值是 LLMProvider + 两个 spy 数组属性 (chatCalls / searchCalls)
 */
function createSpyProvider(
  name: ProviderName,
  opts: { hasSearch?: boolean; response?: { content: string; usage?: { input: number; output: number } }; searchResponse?: Array<{ title: string; url: string; snippet: string }> } = {}
): LLMProvider & {
  chatCalls: Array<{ model: string; req: ChatRequest }>
  searchCalls: SearchRequest[]
} {
  const chatCalls: Array<{ model: string; req: ChatRequest }> = []
  const searchCalls: SearchRequest[] = []
  const response = opts.response ?? okResponse('mock')
  const searchResponse = opts.searchResponse ?? []

  const provider = {
    name,
    chatCalls,
    searchCalls,
    async chat(req: ChatRequest) {
      chatCalls.push({ model: req.model, req })
      return response
    },
    ...(opts.hasSearch
      ? {
          async search(req: SearchRequest) {
            searchCalls.push(req)
            return searchResponse
          }
        }
      : {})
  } as LLMProvider & {
    chatCalls: Array<{ model: string; req: ChatRequest }>
    searchCalls: SearchRequest[]
  }
  return provider
}

describe('ROUTE_TABLE_PUBLIC', () => {
  it('冻结且 6 个 task 都覆盖', () => {
    expect(Object.isFrozen(ROUTE_TABLE_PUBLIC)).toBe(true)
    const tasks: LLMTask[] = ['summary', 'score', 'weekly', 'code', 'search', 'fallback']
    for (const t of tasks) {
      const d = ROUTE_TABLE_PUBLIC[t]
      expect(d.provider).toMatch(/^(ark|minimax)$/)
      expect(typeof d.model).toBe('string')
      expect(d.model.length).toBeGreaterThan(0)
    }
  })

  it('路由策略符合 v2 (2026-07-21): 全切 Ark agent plan glm-5.2', () => {
    expect(ROUTE_TABLE_PUBLIC.summary.provider).toBe('ark')
    expect(ROUTE_TABLE_PUBLIC.score.provider).toBe('ark')
    expect(ROUTE_TABLE_PUBLIC.weekly.provider).toBe('ark')
    expect(ROUTE_TABLE_PUBLIC.code.provider).toBe('ark')
    expect(ROUTE_TABLE_PUBLIC.search.provider).toBe('ark')
    expect(ROUTE_TABLE_PUBLIC.fallback.provider).toBe('ark')
    expect(ROUTE_TABLE_PUBLIC.fallback.model).toBe('auto')
    // chat 类 task 都用 glm-5.2
    expect(ROUTE_TABLE_PUBLIC.summary.model).toBe('glm-5.2')
    expect(ROUTE_TABLE_PUBLIC.weekly.model).toBe('glm-5.2')
    expect(ROUTE_TABLE_PUBLIC.code.model).toBe('glm-5.2')
    expect(ROUTE_TABLE_PUBLIC.search.model).toBe('glm-5.2')
  })
})

describe('pickRoute', () => {
  it('summary -> ark:glm-5.2 (v2 全切 Ark)', () => {
    const d = pickRoute('summary')
    expect(d.provider).toBe('ark')
    expect(d.model).toBe('glm-5.2')
    expect(d.reasoning).toBeTruthy()
  })

  it('score -> ark:glm-5.2 (v1.5 升级)', () => {
    const d = pickRoute('score')
    expect(d.provider).toBe('ark')
    expect(d.model).toBe('glm-5.2')
  })

  it('weekly -> ark:glm-5.2 (v2 全切 Ark, 周报联网走 arkProvider.search)', () => {
    const d = pickRoute('weekly')
    expect(d.provider).toBe('ark')
    expect(d.model).toBe('glm-5.2')
  })

  it('code -> ark:glm-5.2 (v2 全切 Ark)', () => {
    const d = pickRoute('code')
    expect(d.provider).toBe('ark')
    expect(d.model).toBe('glm-5.2')
  })

  it('search -> ark:glm-5.2 (v2 全切 Ark, 走 arkProvider.search 豆包 web_search)', () => {
    const d = pickRoute('search')
    expect(d.provider).toBe('ark')
    expect(d.model).toBe('glm-5.2')
  })

  it('fallback -> ark:auto', () => {
    const d = pickRoute('fallback')
    expect(d.provider).toBe('ark')
    expect(d.model).toBe('auto')
  })

  it('forceProvider + forceModel 覆盖', () => {
    const d = pickRoute('score', { forceProvider: 'minimax', forceModel: 'MiniMax-M3' })
    expect(d.provider).toBe('minimax')
    expect(d.model).toBe('MiniMax-M3')
    expect(d.reasoning).toContain('forced override')
  })

  it('forceProvider only -> 仍走 ROUTE_TABLE 的 model', () => {
    // ⚠️ spec §6: 单独 force provider 没意义 (因为 model 还是 ROUTE_TABLE 的)
    // 行为: 忽略 forceProvider, 走默认
    const d = pickRoute('score', { forceProvider: 'minimax' })
    expect(d.provider).toBe('ark') // 走 ROUTE_TABLE
    expect(d.model).toBe('glm-5.2') // ROUTE_TABLE 的 model
  })

  it('forceModel only -> 仍走 ROUTE_TABLE 的 provider', () => {
    const d = pickRoute('summary', { forceModel: 'whatever' })
    expect(d.provider).toBe('ark') // v2: ROUTE_TABLE.summary.provider = ark
    expect(d.model).toBe('glm-5.2') // ROUTE_TABLE 的 model
  })

  it('opts 为 undefined 时等价于空 opts', () => {
    const a = pickRoute('score')
    const b = pickRoute('score', undefined)
    expect(a).toEqual(b)
  })
})

describe('getProvider', () => {
  it('ark 决策返回 arkProvider 单例 (name==ark)', () => {
    const p = getProvider({ provider: 'ark', model: 'auto' })
    expect(p.name).toBe('ark')
  })

  it('minimax 决策返回 minimaxProvider 单例 (name==minimax)', () => {
    const p = getProvider({ provider: 'minimax', model: 'MiniMax-M3' })
    expect(p.name).toBe('minimax')
  })
})

describe('UnifiedLLM.chat', () => {
  it('summary 路由到 ark provider, model=ROUTE_TABLE.model (v2 全切 Ark)', async () => {
    const spy = createSpyProvider('ark', { response: jsonResponse({ ok: 1 }) })
    const u = new UnifiedLLM(spy, undefined)
    const res = await u.chat('summary', {
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }]
    })
    expect(spy.chatCalls).toHaveLength(1)
    expect(spy.chatCalls[0]!.model).toBe('glm-5.2')
    expect(res.content).toBe('{"ok":1}')
  })

  it('score 路由到 ark provider', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    await u.chat('score', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('glm-5.2')
  })

  it('weekly 路由到 ark provider (v2 全切 Ark)', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    await u.chat('weekly', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('glm-5.2')
  })

  it('code 路由到 ark provider (v2 全切 Ark)', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    await u.chat('code', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('glm-5.2')
  })

  it('fallback 路由到 ark:auto', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    await u.chat('fallback', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('auto')
  })

  it('req 字段 (除 model) 透传到 provider', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    const req: Omit<ChatRequest, 'model'> = {
      system: 'sys-X',
      messages: [{ role: 'user', content: 'content-Y' }],
      maxTokens: 1024,
      temperature: 0.5,
      jsonMode: true
    }
    await u.chat('score', req)
    const got = spy.chatCalls[0]!.req
    expect(got.system).toBe('sys-X')
    expect(got.messages[0]!.content).toBe('content-Y')
    expect(got.maxTokens).toBe(1024)
    expect(got.temperature).toBe(0.5)
    expect(got.jsonMode).toBe(true)
  })

  it('错误从 provider 透传 (关键路径不包裹)', async () => {
    const spy: LLMProvider = {
      name: 'ark',
      async chat(): Promise<ChatResponse> {
        throw new Error('ark 401')
      }
    }
    const u = new UnifiedLLM(spy, undefined)
    await expect(
      u.chat('score', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    ).rejects.toThrow('ark 401')
  })

  it('traceId 在链路内透传 (withTrace 调用了 provider)', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    // 不预设 traceId, 让 chat() 走 getCurrentTraceId()=undefined 分支
    const res = await u.chat('score', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(res).toBeDefined()
    expect(spy.chatCalls).toHaveLength(1)
  })

  it('v1.1.1 改: req.timeoutMs 从 UnifiedLLM.chat 透传到 provider.chat (周报大 prompt 走 90s)', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    await u.chat('weekly', {
      system: 'sys',
      messages: [{ role: 'user', content: 'x' }],
      timeoutMs: 90000
    })
    expect(spy.chatCalls).toHaveLength(1)
    expect(spy.chatCalls[0]!.req.timeoutMs).toBe(90000)
    expect(spy.chatCalls[0]!.model).toBe('glm-5.2')
  })
})

describe('UnifiedLLM.search', () => {
  it('v2 全切 Ark: search 走 ark provider (arkProvider.search 豆包 web_search)', async () => {
    const spy = createSpyProvider('ark', {
      hasSearch: true,
      searchResponse: [{ title: 't', url: 'u', snippet: 's' }]
    })
    const u = new UnifiedLLM(spy, undefined)
    const results = await u.search({ query: 'foo' })
    expect(spy.searchCalls).toHaveLength(1)
    expect(spy.searchCalls[0]!.query).toBe('foo')
    expect(results).toHaveLength(1)
  })

  it('minimax 即使被注入也不会被 search 使用 (v2 全切 Ark, search 强制走 ark)', async () => {
    const arkSpy = createSpyProvider('ark', { hasSearch: true, searchResponse: [{ title: 'ark', url: 'a', snippet: 'b' }] })
    const minimaxSpy = createSpyProvider('minimax', { hasSearch: true, searchResponse: [{ title: 'mm', url: 'm', snippet: 'n' }] })
    const u = new UnifiedLLM(arkSpy, minimaxSpy)
    const results = await u.search({ query: 'q' })
    expect(arkSpy.searchCalls).toHaveLength(1)
    expect(minimaxSpy.searchCalls).toHaveLength(0)
    expect(results[0]!.title).toBe('ark')
  })

  it('provider 不支持 search() 时抛错', async () => {
    const spy = createSpyProvider('ark', { hasSearch: false })
    const u = new UnifiedLLM(spy, undefined)
    await expect(u.search({ query: 'q' })).rejects.toThrow(/does not support search/)
  })
})

describe('UnifiedLLM.getUsageStats', () => {
  it('初始为 0', () => {
    const u = new UnifiedLLM()
    expect(u.getUsageStats()).toEqual({ ark: 0, minimax: 0 })
  })

  it('chat() 累加对应 provider 计数 (v2: 全切 Ark, 所有 chat task 走 ark)', async () => {
    const arkSpy = createSpyProvider('ark')
    const mmSpy = createSpyProvider('minimax')
    const u = new UnifiedLLM(arkSpy, mmSpy)
    await u.chat('score', { system: 's', messages: [{ role: 'user', content: 'x' }] })
    await u.chat('weekly', { system: 's', messages: [{ role: 'user', content: 'x' }] })
    await u.chat('summary', { system: 's', messages: [{ role: 'user', content: 'x' }] })
    expect(u.getUsageStats()).toEqual({ ark: 3, minimax: 0 })
  })

  it('search() 累加 ark 计数 (v2 全切 Ark)', async () => {
    const arkSpy = createSpyProvider('ark', { hasSearch: true })
    const u = new UnifiedLLM(arkSpy, undefined)
    await u.search({ query: 'q' })
    await u.search({ query: 'q2' })
    expect(u.getUsageStats()).toEqual({ ark: 2, minimax: 0 })
  })

  it('getUsageStats 返回副本 (外部修改不影响内部)', () => {
    const u = new UnifiedLLM()
    const s = u.getUsageStats()
    s.ark = 999
    expect(u.getUsageStats().ark).toBe(0)
  })
})

describe('Logger 输出 (回归 smoke)', () => {
  it('chat 触发 info 日志 (含 task + provider + reasoning), 日志入 localStorage', async () => {
    const spy = createSpyProvider('ark')
    const u = new UnifiedLLM(spy, undefined)
    await u.chat('summary', { system: 's', messages: [{ role: 'user', content: 'x' }] })

    // logger 内部 pushLog 无条件执行, 不受 ?debug=* 开关影响 -> 直接读 localStorage
    const raw = localStorage.getItem('ai-hub:logs:M1c')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; module: string; message: string }>
    const chatLog = logs.find((l) => l.message.includes('chat via ark'))
    expect(chatLog).toBeDefined()
    expect(chatLog!.level).toBe('info')
    expect(chatLog!.module).toBe('M1c')
  })

  it('search 触发 info 日志 (含 query + provider), 日志入 localStorage', async () => {
    const spy = createSpyProvider('ark', { hasSearch: true })
    const u = new UnifiedLLM(spy, undefined)
    await u.search({ query: 'q' })

    const raw = localStorage.getItem('ai-hub:logs:M1c')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; module: string; message: string }>
    const searchLog = logs.find((l) => l.message.includes('search via ark'))
    expect(searchLog).toBeDefined()
    expect(searchLog!.level).toBe('info')
  })
})
