// src/types/llm.ts
// LLM 调用类型 (PRD v1.4 §12.3)

export type LLMTask = 'summary' | 'score' | 'weekly' | 'code' | 'search' | 'fallback'
export type Provider = 'ark' | 'minimax'

export interface ChatRequest {
  model: string
  system: string
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  maxTokens?: number
  temperature?: number
  jsonMode?: boolean
  /**
   * v1.1.1 新增: 单次请求超时覆盖 (毫秒)
   * - 不传 → 用 provider 默认 (Ark/Minimax 都是 30000)
   * - weekly 大 prompt 走 90000 (Ark 默认 30s 对 14 items + 4k 输出太紧)
   * - 链路: chatWithRetry → UnifiedLLM.chat → provider.chat(req.timeoutMs ?? provider default)
   */
  timeoutMs?: number
}

export interface ChatResponse {
  content: string
  usage?: { input: number; output: number }
  raw?: unknown
}

export interface SearchRequest {
  query: string
  maxResults?: number
}

export interface SearchResult {
  title: string
  url: string
  snippet: string
  publishedAt?: string
}

/** LLM 供应商统一接口 (M1a/M1b 实现) */
export interface LLMProvider {
  name: Provider
  chat(req: ChatRequest): Promise<ChatResponse>
  search?(req: SearchRequest): Promise<SearchResult[]>
}
