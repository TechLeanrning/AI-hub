// tests/unit/lib/llm-router.test.ts
// M1c-llm-router 单元测试 (覆盖目标 ≥ 90%)
//
// v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md): 路由全切 DeepSeek V4-Flash
//   - 所有 chat task (summary/score/weekly/code/search/fallback/ranking/campaigns/pricing/entity_extract/event_rank) -> deepseek
//   - search 走 deepseekProvider.search() (Responses API 内置 web_search)
//   - embedding entry 删除 (DeepSeek 无 embedding API, 事件聚类降级 signature)
//   - minimax 一并弃用 (用户拍板): Provider union 仅 deepseek
//
// 覆盖矩阵:
//   - pickRoute: 6 tasks 默认 + forceProvider+forceModel + force-only 各 1 = 9 case
//   - getProvider: deepseek 单例 = 1 case
//   - UnifiedLLM.chat: 6 tasks 路由 + 字段透传 + 错误传播 + traceId = 9 case
//   - UnifiedLLM.search: 走 deepseek + 无 search() 抛错 = 2 case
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
      expect(d.provider).toBe('deepseek')
      expect(typeof d.model).toBe('string')
      expect(d.model.length).toBeGreaterThan(0)
    }
  })

  it('路由策略符合 v1.1.25: 全切 DeepSeek V4-Flash', () => {
    expect(ROUTE_TABLE_PUBLIC.summary.provider).toBe('deepseek')
    expect(ROUTE_TABLE_PUBLIC.score.provider).toBe('deepseek')
    expect(ROUTE_TABLE_PUBLIC.weekly.provider).toBe('deepseek')
    expect(ROUTE_TABLE_PUBLIC.code.provider).toBe('deepseek')
    expect(ROUTE_TABLE_PUBLIC.search.provider).toBe('deepseek')
    expect(ROUTE_TABLE_PUBLIC.fallback.provider).toBe('deepseek')
    expect(ROUTE_TABLE_PUBLIC.fallback.model).toBe('deepseek-v4-flash-0731')
    // chat 类 task 都用 deepseek-v4-flash-0731
    expect(ROUTE_TABLE_PUBLIC.summary.model).toBe('deepseek-v4-flash-0731')
    expect(ROUTE_TABLE_PUBLIC.weekly.model).toBe('deepseek-v4-flash-0731')
    expect(ROUTE_TABLE_PUBLIC.code.model).toBe('deepseek-v4-flash-0731')
    expect(ROUTE_TABLE_PUBLIC.search.model).toBe('deepseek-v4-flash-0731')
    // v1.1.25: embedding entry 删除 (DeepSeek 无 embedding)
    expect(ROUTE_TABLE_PUBLIC).not.toHaveProperty('embedding')
  })
})

describe('pickRoute', () => {
  it('summary -> deepseek:deepseek-v4-flash-0731 (v1.1.25 全切 DeepSeek)', () => {
    const d = pickRoute('summary')
    expect(d.provider).toBe('deepseek')
    expect(d.model).toBe('deepseek-v4-flash-0731')
    expect(d.reasoning).toBeTruthy()
  })

  it('score -> deepseek:deepseek-v4-flash-0731', () => {
    const d = pickRoute('score')
    expect(d.provider).toBe('deepseek')
    expect(d.model).toBe('deepseek-v4-flash-0731')
  })

  it('weekly -> deepseek:deepseek-v4-flash-0731 (周报联网走 deepseek web_search)', () => {
    const d = pickRoute('weekly')
    expect(d.provider).toBe('deepseek')
    expect(d.model).toBe('deepseek-v4-flash-0731')
  })

  it('code -> deepseek:deepseek-v4-flash-0731', () => {
    const d = pickRoute('code')
    expect(d.provider).toBe('deepseek')
    expect(d.model).toBe('deepseek-v4-flash-0731')
  })

  it('search -> deepseek:deepseek-v4-flash-0731 (Responses API web_search)', () => {
    const d = pickRoute('search')
    expect(d.provider).toBe('deepseek')
    expect(d.model).toBe('deepseek-v4-flash-0731')
  })

  it('fallback -> deepseek:deepseek-v4-flash-0731', () => {
    const d = pickRoute('fallback')
    expect(d.provider).toBe('deepseek')
    expect(d.model).toBe('deepseek-v4-flash-0731')
  })

  it('forceProvider + forceModel 覆盖 (v1.1.25: Provider 仅 deepseek, force 改模型)', () => {
    const d = pickRoute('score', { forceProvider: 'deepseek', forceModel: 'deepseek-v4-pro' })
    expect(d.provider).toBe('deepseek')
    expect(d.model).toBe('deepseek-v4-pro')
    expect(d.reasoning).toContain('forced override')
  })

  it('forceProvider only -> 仍走 ROUTE_TABLE 的 model', () => {
    // ⚠️ spec §6: 单独 force provider 没意义 (因为 model 还是 ROUTE_TABLE 的)
    // 行为: 忽略 forceProvider, 走默认
    const d = pickRoute('score', { forceProvider: 'deepseek' })
    expect(d.provider).toBe('deepseek') // 走 ROUTE_TABLE
    expect(d.model).toBe('deepseek-v4-flash-0731') // ROUTE_TABLE 的 model
  })

  it('forceModel only -> 仍走 ROUTE_TABLE 的 provider', () => {
    const d = pickRoute('summary', { forceModel: 'whatever' })
    expect(d.provider).toBe('deepseek') // ROUTE_TABLE.summary.provider = deepseek
    expect(d.model).toBe('deepseek-v4-flash-0731') // ROUTE_TABLE 的 model
  })

  it('opts 为 undefined 时等价于空 opts', () => {
    const a = pickRoute('score')
    const b = pickRoute('score', undefined)
    expect(a).toEqual(b)
  })
})

describe('getProvider', () => {
  it('deepseek 决策返回 deepseekProvider 单例 (name==deepseek)', () => {
    const p = getProvider({ provider: 'deepseek', model: 'deepseek-v4-flash-0731' })
    expect(p.name).toBe('deepseek')
  })
})

describe('UnifiedLLM.chat', () => {
  it('summary 路由到 deepseek provider, model=ROUTE_TABLE.model (v1.1.25 全切 DeepSeek)', async () => {
    const spy = createSpyProvider('deepseek', { response: jsonResponse({ ok: 1 }) })
    const u = new UnifiedLLM(spy)
    const res = await u.chat('summary', {
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }]
    })
    expect(spy.chatCalls).toHaveLength(1)
    expect(spy.chatCalls[0]!.model).toBe('deepseek-v4-flash-0731')
    expect(res.content).toBe('{"ok":1}')
  })

  it('score 路由到 deepseek provider', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
    await u.chat('score', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('deepseek-v4-flash-0731')
  })

  it('weekly 路由到 deepseek provider (v1.1.25 全切 DeepSeek)', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
    await u.chat('weekly', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('deepseek-v4-flash-0731')
  })

  it('code 路由到 deepseek provider (v1.1.25 全切 DeepSeek)', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
    await u.chat('code', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('deepseek-v4-flash-0731')
  })

  it('fallback 路由到 deepseek:deepseek-v4-flash-0731', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
    await u.chat('fallback', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(spy.chatCalls[0]!.model).toBe('deepseek-v4-flash-0731')
  })

  it('req 字段 (除 model) 透传到 provider', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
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
      name: 'deepseek',
      async chat(): Promise<ChatResponse> {
        throw new Error('deepseek 401')
      }
    }
    const u = new UnifiedLLM(spy)
    await expect(
      u.chat('score', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    ).rejects.toThrow('deepseek 401')
  })

  it('traceId 在链路内透传 (withTrace 调用了 provider)', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
    // 不预设 traceId, 让 chat() 走 getCurrentTraceId()=undefined 分支
    const res = await u.chat('score', { system: 'sys', messages: [{ role: 'user', content: 'x' }] })
    expect(res).toBeDefined()
    expect(spy.chatCalls).toHaveLength(1)
  })

  it('v1.1.1 改: req.timeoutMs 从 UnifiedLLM.chat 透传到 provider.chat (周报大 prompt 走 90s)', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
    await u.chat('weekly', {
      system: 'sys',
      messages: [{ role: 'user', content: 'x' }],
      timeoutMs: 90000
    })
    expect(spy.chatCalls).toHaveLength(1)
    expect(spy.chatCalls[0]!.req.timeoutMs).toBe(90000)
    expect(spy.chatCalls[0]!.model).toBe('deepseek-v4-flash-0731')
  })
})

describe('UnifiedLLM.search', () => {
  it('v1.1.25: search 走 deepseek provider (Responses API web_search)', async () => {
    const spy = createSpyProvider('deepseek', {
      hasSearch: true,
      searchResponse: [{ title: 't', url: 'u', snippet: 's' }]
    })
    const u = new UnifiedLLM(spy)
    const results = await u.search({ query: 'foo' })
    expect(spy.searchCalls).toHaveLength(1)
    expect(spy.searchCalls[0]!.query).toBe('foo')
    expect(results).toHaveLength(1)
  })

  it('provider 不支持 search() 时抛错', async () => {
    const spy = createSpyProvider('deepseek', { hasSearch: false })
    const u = new UnifiedLLM(spy)
    await expect(u.search({ query: 'q' })).rejects.toThrow(/does not support search/)
  })
})

describe('UnifiedLLM.getUsageStats', () => {
  it('初始为 0', () => {
    const u = new UnifiedLLM()
    expect(u.getUsageStats()).toEqual({ deepseek: 0 })
  })

  it('chat() 累加 deepseek 计数 (v1.1.25: 全切 DeepSeek, 所有 chat task 走 deepseek)', async () => {
    const deepseekSpy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(deepseekSpy)
    await u.chat('score', { system: 's', messages: [{ role: 'user', content: 'x' }] })
    await u.chat('weekly', { system: 's', messages: [{ role: 'user', content: 'x' }] })
    await u.chat('summary', { system: 's', messages: [{ role: 'user', content: 'x' }] })
    expect(u.getUsageStats()).toEqual({ deepseek: 3 })
  })

  it('search() 累加 deepseek 计数 (v1.1.25 全切 DeepSeek)', async () => {
    const deepseekSpy = createSpyProvider('deepseek', { hasSearch: true })
    const u = new UnifiedLLM(deepseekSpy)
    await u.search({ query: 'q' })
    await u.search({ query: 'q2' })
    expect(u.getUsageStats()).toEqual({ deepseek: 2 })
  })

  it('getUsageStats 返回副本 (外部修改不影响内部)', () => {
    const u = new UnifiedLLM()
    const s = u.getUsageStats()
    s.deepseek = 999
    expect(u.getUsageStats().deepseek).toBe(0)
  })
})

describe('Logger 输出 (回归 smoke)', () => {
  it('chat 触发 info 日志 (含 task + provider + reasoning), 日志入 localStorage', async () => {
    const spy = createSpyProvider('deepseek')
    const u = new UnifiedLLM(spy)
    await u.chat('summary', { system: 's', messages: [{ role: 'user', content: 'x' }] })

    // logger 内部 pushLog 无条件执行, 不受 ?debug=* 开关影响 -> 直接读 localStorage
    const raw = localStorage.getItem('ai-hub:logs:M1c')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; module: string; message: string }>
    const chatLog = logs.find((l) => l.message.includes('chat via deepseek'))
    expect(chatLog).toBeDefined()
    expect(chatLog!.level).toBe('info')
    expect(chatLog!.module).toBe('M1c')
  })

  it('search 触发 info 日志 (含 query + provider), 日志入 localStorage', async () => {
    const spy = createSpyProvider('deepseek', { hasSearch: true })
    const u = new UnifiedLLM(spy)
    await u.search({ query: 'q' })

    const raw = localStorage.getItem('ai-hub:logs:M1c')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; module: string; message: string }>
    const searchLog = logs.find((l) => l.message.includes('search via deepseek'))
    expect(searchLog).toBeDefined()
    expect(searchLog!.level).toBe('info')
  })
})
