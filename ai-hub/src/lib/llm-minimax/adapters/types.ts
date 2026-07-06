// src/lib/llm-minimax/adapters/types.ts
// M1b: Minimax Plus LLM provider 公开类型 (PRD §7.1 + module-specs/M1b §2)
// 模块宪法: export 签名不在本模块以外被改动

/** Minimax 错误码 (比 Ark 多一个 TOKEN_EXPIRED — 24h OAuth 过期) */
export type MinimaxErrorCode =
  | 'AUTH'
  | 'TOKEN_EXPIRED'
  | 'RATE_LIMIT'
  | 'BAD_REQUEST'
  | 'SERVER'
  | 'NETWORK'
  | 'PARSE'

/**
 * Minimax 专用错误类 (与原生 Error 兼容, 但携带 status + retryAfter + traceId)
 * @example
 * throw new MinimaxError('TOKEN_EXPIRED', 'access token expired', 401, undefined, 'tr-x')
 */
export class MinimaxError extends Error {
  public readonly status?: number
  public readonly retryAfter?: number
  public readonly traceId?: string

  constructor(
    public readonly code: MinimaxErrorCode,
    message: string,
    status?: number,
    retryAfter?: number,
    traceId?: string
  ) {
    super(message)
    this.name = 'MinimaxError'
    this.status = status
    this.retryAfter = retryAfter
    this.traceId = traceId
  }
}

/** createMinimaxProvider 配置 (module-specs/M1b §2) */
export interface MinimaxOptions {
  /** API key / OAuth access token; 缺省从 import.meta.env.VITE_MINIMAX_API_KEY 读 */
  apiKey?: string
  /** 网关 base URL; 缺省为 Minimax 公网 */
  baseUrl?: string
  /** chat() 缺省 model; 缺省 'MiniMax-M2.7' */
  defaultModel?: string
  /** 自定义 fetch (用于测试 mock 注入); 缺省为全局 fetch */
  fetchImpl?: typeof fetch
  /** 单次请求超时 (毫秒); 缺省 30000 */
  timeoutMs?: number
  /** 缺省 max_tokens; 缺省 4096 (Minimax 比 Ark 更支持长上下文) */
  maxTokensDefault?: number
}

/** 默认常量 (集中在此, AI 主要改 adapters/ 下其他文件) */
export const MINIMAX_DEFAULTS = {
  baseUrl: 'https://api.minimaxi.com',
  defaultModel: 'MiniMax-M2.7',
  timeoutMs: 30000,
  maxTokensDefault: 4096,
  chatPath: '/v1/text/chatcompletion_v2',
  /** OAuth 默认 24h 寿命; 在 client.ts 提前 5 分钟 refresh */
  tokenLifetimeMs: 24 * 60 * 60 * 1000,
  /** 提前 refresh 阈值 (5 分钟) */
  tokenRefreshSkewMs: 5 * 60 * 1000
} as const
