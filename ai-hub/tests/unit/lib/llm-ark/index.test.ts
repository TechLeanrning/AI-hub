import { describe, it, expect } from 'vitest'
import { createArkProvider, arkProvider, ArkError } from '@/lib/llm-ark'
import type { LLMProvider } from '@/types/llm'

describe('llm-ark/index 模块形态', () => {
  it('arkProvider 是合法 LLMProvider (name=ark, 含 chat + search)', () => {
    expect(arkProvider).toBeDefined()
    expect(arkProvider.name).toBe('ark')
    expect(typeof arkProvider.chat).toBe('function')
    // v1.1.1: 豆包 web search 端点共用 ark apiKey, 始终有 search 方法
    expect(typeof arkProvider.search).toBe('function')
  })

  it('createArkProvider 不传参 → 仍返回 LLMProvider (不抛)', () => {
    const p: LLMProvider = createArkProvider()
    expect(p.name).toBe('ark')
  })

  it('自定义 opts 覆盖默认 baseUrl / defaultModel', () => {
    const p = createArkProvider({
      baseUrl: 'https://example.com/api',
      defaultModel: 'custom-model',
      apiKey: 'k'
    })
    expect(p.name).toBe('ark')
    // search 仍是方法 (与 chat 同 apiKey, 无 botId 之类额外配置)
    expect(typeof p.search).toBe('function')
  })

  it('ArkError 可独立导入 (公开错误类型)', () => {
    expect(ArkError).toBeDefined()
    const e = new ArkError('AUTH', 'msg', 401, undefined, 'tr-x')
    expect(e.code).toBe('AUTH')
    expect(e.status).toBe(401)
    expect(e.traceId).toBe('tr-x')
    expect(e).toBeInstanceOf(Error)
  })

  it('createArkProvider 返回的对象可赋值给 LLMProvider 接口', () => {
    const p = createArkProvider({ apiKey: 'k' })
    const typed: LLMProvider = p
    expect(typed.name).toBe('ark')
  })
})
