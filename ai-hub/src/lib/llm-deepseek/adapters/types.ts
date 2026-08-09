// src/lib/llm-deepseek/adapters/types.ts
// v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md): DeepSeek Responses API provider
// 火山方舟 → DeepSeek 全量迁移 (R2): chat 走 POST /v1/responses, 搜索走显式 web_search_call input item

import type { LLMProvider } from '@/types/llm'

/** DeepSeek 错误码 (与 ArkError 同构, 上层 llm-client isRetryable 按 code 判断) */
export type DeepSeekErrorCode =
  | 'AUTH'        // 401 API key 无效/缺失
  | 'RATE_LIMIT'  // 429 并发/配额超限
  | 'BAD_REQUEST' // 400 参数/模型错误
  | 'SERVER'      // 5xx
  | 'NETWORK'     // 网络层 (DNS/连接/Abort)
  | 'PARSE'       // 响应解析失败

/** DeepSeek 统一错误 (与 ArkError 同构, 保证 llm-client.ts:28-35 isRetryable 兼容) */
export class DeepSeekError extends Error {
  constructor(
    public readonly code: DeepSeekErrorCode,
    message: string,
    public readonly status?: number,
    public readonly retryAfter?: number,
    public readonly traceId?: string
  ) {
    super(message)
    this.name = 'DeepSeekError'
  }
}

/** DeepSeek provider 构造选项 */
export interface DeepSeekOptions {
  apiKey?: string
  /**
   * v1.1.45: 默认改为中转站 https://tokenrhythm.studio/v1 (用户拍板, 官方 api.deepseek.com 仍可用)
   * 可用 VITE_DEEPSEEK_BASE_URL 环境变量覆盖
   */
  baseUrl?: string
  /** v1.1.45: 默认 deepseek-v4-flash-0731 (用户拍板) */
  defaultModel?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

/** DeepSeek 默认值 */
export const DEEPSEEK_DEFAULTS = {
  /** v1.1.45: 中转站 (用户拍板, 支持 VITE_DEEPSEEK_BASE_URL 覆盖) */
  baseUrl: 'https://tokenrhythm.studio/v1',
  /** v1.1.45: 0731 版模型 (用户拍板) */
  defaultModel: 'deepseek-v4-flash-0731',
  timeoutMs: 30000,
  /** Responses API 路径 */
  responsesPath: '/v1/responses'
} as const

export type { LLMProvider }
