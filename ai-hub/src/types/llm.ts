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
