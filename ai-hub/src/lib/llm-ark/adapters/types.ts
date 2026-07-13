// src/lib/llm-ark/adapters/types.ts
// M1a: 火山方舟 LLM provider 公开类型 (PRD v1.4 §7.3 + module-specs/M1a §2)
// 模块宪法: export 签名不在本模块以外被改动

/** 火山方舟特定错误码 (PRD v1.5 + module-specs/M1a §4.3) */
export type ArkErrorCode =
  | 'AUTH' // 401 / invalid_api_key
  | 'RATE_LIMIT' // 429 / 配额超限
  | 'BAD_REQUEST' // 400 / invalid_request_error
  | 'SERVER' // 500-504 / InternalServerError
  | 'NETWORK' // 网络层错误 (无响应)
  | 'PARSE' // 200 但 JSON 异常 / choices 缺失

/**
 * 火山方舟专用错误类 (与原生 Error 兼容, 但携带 status + retryAfter)
 * @example
 * throw new ArkError('RATE_LIMIT', 'rate limit exceeded', 429, 30)
 */
export class ArkError extends Error {
  public readonly status?: number
  public readonly retryAfter?: number
  public readonly traceId?: string

  constructor(
    public readonly code: ArkErrorCode,
    message: string,
    status?: number,
    retryAfter?: number,
    traceId?: string
  ) {
    super(message)
    this.name = 'ArkError'
    this.status = status
    this.retryAfter = retryAfter
    this.traceId = traceId
  }
}

/** createArkProvider 配置 (module-specs/M1a §2) */
export interface ArkOptions {
  /** API key; 缺省从 import.meta.env.VITE_ARK_API_KEY 读 (与 chat 同一个 key) */
  apiKey?: string
  /** 网关 base URL; 缺省为 Ark 公网 */
  baseUrl?: string
  /** chat() 缺省 model; 缺省 'auto' (智能调度) */
  defaultModel?: string
  /** 自定义 fetch (用于测试 mock 注入); 缺省为全局 fetch */
  fetchImpl?: typeof fetch
  /** 单次请求超时 (毫秒); 缺省 30000 */
  timeoutMs?: number
}

/** 模块默认常量 (集中在此, AI 主要改 adapters/ 下其他文件) */
export const ARK_DEFAULTS = {
  // dev 走 vite proxy (/api/ark/* → ark.cn-beijing.volces.com/*), 绕开 CORS
  // prod 走真实 URL, 需 Vercel/Netlify 配等价转发 (见 docs/proposals/20260708-ark-cors-vite-proxy.md)
  baseUrl: import.meta.env.DEV ? '/api/ark/api/plan/v3' : 'https://ark.cn-beijing.volces.com/api/plan/v3',
  defaultModel: 'auto',
  timeoutMs: 30000,
  chatPath: '/chat/completions',
  // v1.1.1 加: 豆包 web search 端点 (FeedCoop 通用搜索 API, 与 ark 共用 API key)
  // 注: 走独立域名 open.feedcoopapi.com, dev 走 vite proxy /api/ark/search → 该域名
  searchPath: '/search_api/web_search',
  searchHost: 'https://open.feedcoopapi.com'
} as const