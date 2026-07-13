// src/lib/llm-ark/index.ts
// M1a: 火山方舟 LLM provider 对外接口 (PRD §7.3, module-specs/M1a §2/§4.5)
// 模块宪法: 本文件 export 的符号即为模块对外接口
// v1.1.1: search 总是暴露, 走豆包 web search 端点 (与 chat 共用 API key)

import type { LLMProvider } from '@/types/llm'
import { ARK_DEFAULTS, type ArkOptions } from './adapters/types'
import { createArkChatImpl, createArkSearchImpl } from './client'

/** re-export 公开类型 + 错误 */
export { ArkError } from './adapters/types'
export type { ArkOptions, ArkErrorCode } from './adapters/types'

/**
 * 创建火山方舟 LLM provider
 *
 * @param opts - 可选配置 (缺省从环境变量读取)
 * @returns 实现 LLMProvider 接口的对象
 *   - name='ark'
 *   - chat: 始终可用
 *   - search: 始终可用, 走豆包 web search 端点真实联网 (与 chat 共用 apiKey)
 *
 * @example
 * const provider = createArkProvider({ timeoutMs: 60000 })
 * const res = await provider.chat({...})
 * const web = await provider.search({ query: 'GPT-5 news', maxResults: 5 })
 */
export function createArkProvider(opts?: ArkOptions): LLMProvider {
  const envKey = import.meta.env.VITE_ARK_API_KEY as string | undefined
  const baseUrl =
    opts?.baseUrl ?? ((import.meta.env.VITE_ARK_BASE_URL as string | undefined) ?? ARK_DEFAULTS.baseUrl)

  const chat = createArkChatImpl({ ...opts, baseUrl }, envKey)
  const search = createArkSearchImpl({ ...opts, baseUrl }, envKey)

  return {
    name: 'ark',
    chat,
    search
  }
}

/**
 * 模块级默认 provider (方便上层 M1d/client.ts 直接导入)
 * 不主动抛错: 真调用 chat() 时再检查 API key
 */
export const arkProvider: LLMProvider = createArkProvider()