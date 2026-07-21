// src/types/llm.ts
// LLM 调用类型 (PRD v1.4 §12.3)

// v1.1.2 扩: ranking (LLM 推断 Top 8) / campaigns (LLM 联网抓活动) / pricing (LLM 联网抓价格)
//   - 路由都走 minimax (类似 weekly: 长输出 + 需联网)
//   - 走 §10.11 L3 扩展, 不破旧 ROUTE_TABLE 6 个 entry
//
// v2 (2026-07-21, proposal 2026-07-21-intelligence-pipeline-v2.md) 扩:
//   - entity_extract: LLM 抽 entity (model/vendor/action/date), 走 minimax (量大)
//   - event_rank: 事件价值评估 (类似 score, 但输入是 EventCandidate), 走 minimax (Ark 配额会超 7.75x)
//   - embedding: Minimax embe-1 (768-dim), 用于 event-cluster cosine 聚类兜底
//   - 走 §10.11 L3 扩展, 不破旧 ROUTE_TABLE 9 个 entry
export type LLMTask =
  | 'summary'
  | 'score'
  | 'weekly'
  | 'code'
  | 'search'
  | 'fallback'
  | 'ranking'
  | 'campaigns'
  | 'pricing'
  | 'entity_extract'
  | 'event_rank'
  | 'embedding'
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
