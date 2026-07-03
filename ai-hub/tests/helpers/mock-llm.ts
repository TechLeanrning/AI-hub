// tests/helpers/mock-llm.ts
// Mock LLM Provider 模板 (M1+ 阶段单测用, PRD v1.4 §10.7.3)

import type { LLMProvider, ChatResponse, SearchResult } from '@/types/llm'

/**
 * 创建 mock LLM provider, 按顺序返回预设响应
 * @param responses - 预设的 ChatResponse 数组, 第 N 次 chat 返回第 N 个
 * @example
 * const mock = createMockLLMProvider([
 *   { content: '{"category":"L0"}' },  // 第 1 次调用
 *   { content: '{"score":8.5}' }       // 第 2 次调用
 * ])
 */
export function createMockLLMProvider(responses: ChatResponse[]): LLMProvider {
  let i = 0
  return {
    name: 'mock' as unknown as LLMProvider['name'],
    async chat(): Promise<ChatResponse> {
      if (i >= responses.length) {
        throw new Error(`No more mock responses (consumed ${responses.length})`)
      }
      return responses[i++]!
    },
    async search(): Promise<SearchResult[]> {
      return []
    }
  }
}

/** 生成一个简单的成功响应 */
export function okResponse(content: string, usage?: { input: number; output: number }): ChatResponse {
  return { content, usage }
}

/** 生成一个 JSON 模式响应 */
export function jsonResponse(obj: unknown): ChatResponse {
  return { content: JSON.stringify(obj) }
}
