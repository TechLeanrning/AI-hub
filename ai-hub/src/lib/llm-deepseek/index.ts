// src/lib/llm-deepseek/index.ts
// M1e (v1.1.25, proposal 2026-08-01-deepseek-migration.md): DeepSeek Responses API provider
// 模块宪法: 本文件 export 的符号即为模块对外接口
// - chat: POST /v1/responses (deepseek-v4-flash-0731, v1.1.47 用户拍板模型)
// - search: 显式 web_search_call input item (Responses API 内置, 服务端执行) — 替代豆包搜索
// - 默认中转站 https://tokenrhythm.studio/v1 (v1.1.45, VITE_DEEPSEEK_BASE_URL 可覆盖)

import type { LLMProvider } from '@/types/llm'
import { DEEPSEEK_DEFAULTS, type DeepSeekOptions } from './adapters/types'
import {
  createDeepSeekChatImpl,
  createDeepSeekSearchImpl,
  createDeepSeekSearchResultsImpl,
  createDeepSeekWebSearchImpl
} from './client'

/** re-export 公开类型 + 错误 */
export { DeepSeekError } from './adapters/types'
export type { DeepSeekOptions, DeepSeekErrorCode } from './adapters/types'

/**
 * 创建 DeepSeek LLM provider
 *
 * @param opts - 可选配置 (缺省从环境变量读取)
 * @returns 实现 LLMProvider 接口的对象
 *   - name='deepseek'
 *   - chat: 始终可用 (Responses API)
 *   - search: v1.1.29 弃用 (生产挂起) — 搜索统一走 web-search.ts (DeepSeek 原生优先 + 博查/Tavily fallback)
 *
 * @example
 * const provider = createDeepSeekProvider({ timeoutMs: 60000 })
 * const res = await provider.chat({...})
 */
export function createDeepSeekProvider(opts?: DeepSeekOptions): LLMProvider {
  const envKey = import.meta.env.VITE_DEEPSEEK_API_KEY as string | undefined
  const baseUrl =
    opts?.baseUrl ?? ((import.meta.env.VITE_DEEPSEEK_BASE_URL as string | undefined) ?? DEEPSEEK_DEFAULTS.baseUrl)

  const chat = createDeepSeekChatImpl({ ...opts, baseUrl }, envKey)
  const search = createDeepSeekSearchImpl({ ...opts, baseUrl }, envKey)

  return {
    name: 'deepseek',
    chat,
    search
  }
}

/**
 * v1.1.38: DeepSeek flash 联网搜索 (tools web_search, 非 thinking + json_object)
 * - 供价格市场等 "搜索+抽取一步出 JSON" 场景 (sources-ranking-llm fetchPricingInternal)
 * - 单例复用 env key/baseUrl (与 provider 同配置)
 *
 * v1.1.45 修复: 旧版未传 baseUrl → 永远走默认 api.deepseek.com,
 * 换中转站后 webSearch 不生效 (chat 生效但搜索仍打官方)。现与 provider 同读 env。
 */
const dsEnvKey = import.meta.env.VITE_DEEPSEEK_API_KEY as string | undefined
const dsBaseUrl =
  (import.meta.env.VITE_DEEPSEEK_BASE_URL as string | undefined) ?? DEEPSEEK_DEFAULTS.baseUrl

export const deepseekWebSearch = createDeepSeekWebSearchImpl({ baseUrl: dsBaseUrl }, dsEnvKey)

/**
 * v1.1.45: DeepSeek 原生结构化搜索 (tools web_search + 时间点指令 → SearchResult[])
 * - 供 web-search.ts searchWeb 作主搜索 (博查/Tavily fallback)
 * - 单例复用 env key/baseUrl
 */
export const deepseekSearchResults = createDeepSeekSearchResultsImpl({ baseUrl: dsBaseUrl }, dsEnvKey)

/**
 * 模块级默认 provider (方便上层 llm-router / client.ts 直接导入)
 * 不主动抛错: 真调用 chat() 时再检查 API key
 */
export const deepseekProvider: LLMProvider = createDeepSeekProvider()
