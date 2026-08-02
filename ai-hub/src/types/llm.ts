// src/types/llm.ts
// LLM 调用类型 (PRD v1.4 §12.3)

// v1.1.2 �? ranking (LLM 推断 Top 8) / campaigns (LLM 联网抓活�? / pricing (LLM 联网抓价�?
//   - v2 路由全切 ark glm-5.2 (�?v1.1.2 �?minimax, 2026-07-21 废弃)
//   - �?§10.11 L3 扩展, 不破�?ROUTE_TABLE 6 �?entry
//
// v2 (2026-07-21, proposal 2026-07-21-intelligence-pipeline-v2.md) �?
//   - entity_extract: LLM �?entity (model/vendor/action/date), �?ark glm-5.2
//   - event_rank: 事件价值评�?(类似 score, 但输入是 EventCandidate), �?ark glm-5.2
//     (�?Minimax 因配�?7.75x 担忧已废�? agent plan 配额宽裕)
//   - embedding: Ark doubao-embedding-vision-250615 (多模�? 纯文本也支持), 用于 event-cluster cosine 聚类兜底
//   - �?§10.11 L3 扩展, 不破�?ROUTE_TABLE 9 �?entry
//
// v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md): DeepSeek 全量迁移 (R2)
//   - Provider: 'ark' → 'deepseek' (Responses API, deepseek-v4-flash); minimax 一并弃用 (用户拍板)
//   - LLMTask 删 'embedding' (DeepSeek 无 embedding API, 事件聚类降级 signature)
//   - 搜索走 Responses API 内置 web_search 工具 (替代豆包搜索)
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
export type Provider = 'deepseek'

export interface ChatRequest {
  model: string
  system: string
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  maxTokens?: number
  temperature?: number
  jsonMode?: boolean
  /**
   * v1.1.30: thinking 模式控制 (方案 C 任务分级)
   * - { effort: 'none' } → 关闭 thinking (JSON 结构化任务: 实测 7.7s→1.3s, 输出更规范)
   * - 不传 → 保留 DeepSeek 默认 thinking (weekly 长文本生成)
   */
  reasoning?: { effort: 'none' | 'low' | 'medium' | 'high' }
  /**
   * v1.1.1 新增: 单次请求超时覆盖 (毫秒)
   * - 不传 → 用 provider 默认 (Ark/Minimax 都是 30000)
   * - weekly 大 prompt 走 90000 (Ark 默认 30s 对 14 items + 4k 输出太紧)
   * - 链路: chatWithRetry → UnifiedLLM.chat → provider.chat(req.timeoutMs ?? provider default)
   */
  timeoutMs?: number
  /**
   * v1.1.43: 流式输出回调 — 传入后 provider 走 SSE 边生成边回调增量文本 (周报用)
   * - DeepSeek chat 支持; 不传 → 保持非流式 (行为与旧版完全一致)
   * - 流式不可重试 (SSE 流已消费), 上层 generateWeekly 流式路径直接跳过 chatWithRetry
   */
  onDelta?: (text: string) => void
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
