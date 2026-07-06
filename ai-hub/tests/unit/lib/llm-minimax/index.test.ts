import { describe, it, expect } from 'vitest'
import { createMinimaxProvider, minimaxProvider, MinimaxError } from '@/lib/llm-minimax'
import type { LLMProvider } from '@/types/llm'

describe('llm-minimax/index 模块形态', () => {
  it('minimaxProvider 是合法 LLMProvider (name=minimax, 含 chat + search)', () => {
    expect(minimaxProvider).toBeDefined()
    expect(minimaxProvider.name).toBe('minimax')
    expect(typeof minimaxProvider.chat).toBe('function')
    expect(typeof minimaxProvider.search).toBe('function')
  })

  it('createMinimaxProvider 无参 → 仍返回 LLMProvider', () => {
    const p: LLMProvider = createMinimaxProvider()
    expect(p.name).toBe('minimax')
  })

  it('自定义 baseUrl / defaultModel', () => {
    const p = createMinimaxProvider({
      baseUrl: 'https://example.com',
      defaultModel: 'custom-model',
      apiKey: 'k'
    })
    expect(p.name).toBe('minimax')
  })

  it('MinimaxError 公开可导入', () => {
    expect(MinimaxError).toBeDefined()
    const e = new MinimaxError('TOKEN_EXPIRED', 'expired', 401, undefined, 'tr-x')
    expect(e.code).toBe('TOKEN_EXPIRED')
    expect(e.status).toBe(401)
    expect(e.traceId).toBe('tr-x')
    expect(e).toBeInstanceOf(Error)
  })

  it('与 M1a Ark 共存不冲突 (provider 都通过 LLMProvider 接口对外)', () => {
    // 这里只校验导入不冲突; 类型赋值留 typecheck
    const p: LLMProvider = createMinimaxProvider({ apiKey: 'k' })
    expect(p.name).toBe('minimax')
  })

  it('LLMProvider.search 在 minimax 上是必填', () => {
    const p = createMinimaxProvider({ apiKey: 'k' })
    // TypeScript 已保证 search 非空 (类型断言)
    expect(p.search).toBeDefined()
  })
})
