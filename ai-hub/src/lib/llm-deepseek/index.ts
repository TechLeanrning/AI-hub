// src/lib/llm-deepseek/index.ts
// M1e (v1.1.25, proposal 2026-08-01-deepseek-migration.md): DeepSeek Responses API provider
// 模块宪法: 本文件 export 的符号即为模块对外接口
// - chat: POST /v1/responses (deepseek-v4-flash, 2026-07-31 正式版)
// - search: 显式 web_search_call input item (Responses API 内置, 服务端执行) — 替代豆包搜索
// - 浏览器直连 api.deepseek.com (CORS 实测反射 Origin + 允许 Authorization, 无需 proxy)

import type { LLMProvider } from '@/types/llm'
import { DEEPSEEK_DEFAULTS, type DeepSeekOptions } from './adapters/types'
import { createDeepSeekChatImpl, createDeepSeekSearchImpl, createDeepSeekWebSearchImpl } from './client'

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
 *   - search: v1.1.29 弃用 (生产挂起) — 搜索统一走 web-search.ts (博查+Tavily), 本方法无调用方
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
 */
export const deepseekWebSearch = createDeepSeekWebSearchImpl({}, import.meta.env.VITE_DEEPSEEK_API_KEY as string | undefined)

/**
 * 模块级默认 provider (方便上层 llm-router / client.ts 直接导入)
 * 不主动抛错: 真调用 chat() 时再检查 API key
 */
export const deepseekProvider: LLMProvider = createDeepSeekProvider()
