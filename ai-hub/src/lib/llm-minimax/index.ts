// src/lib/llm-minimax/index.ts
// M1b: Minimax Plus LLM provider 对外接口 (PRD §7.1, module-specs/M1b §2 + §4.5)
// 模块宪法: 本文件 export 的符号即为模块对外接口
//
// 关键差异 (vs M1a/Ark):
// - name = 'minimax'
// - 必须实现 search() 方法

import type { LLMProvider } from '@/types/llm'
import { MINIMAX_DEFAULTS, type MinimaxOptions } from './adapters/types'
import { createMinimaxClient } from './client'

/** re-export 公开类型 + 错误 */
export { MinimaxError } from './adapters/types'
export type { MinimaxOptions, MinimaxErrorCode } from './adapters/types'

/**
 * 创建 Minimax LLM provider
 *
 * @param opts - 可选配置 (缺省从环境变量读取)
 * @returns LLMProvider (name='minimax', 含 chat + search)
 *
 * @example
 * const provider = createMinimaxProvider({ timeoutMs: 60000 })
 * const res = await provider.chat({ model: 'MiniMax-M2.7', system: '...', messages: [...] })
 * const searchResults = await provider.search?.({ query: 'OpenAI 最新模型' })
 */
export function createMinimaxProvider(opts?: MinimaxOptions): LLMProvider {
  const envKey = import.meta.env.VITE_MINIMAX_API_KEY as string | undefined
  const baseUrl =
    opts?.baseUrl ??
    ((import.meta.env.VITE_MINIMAX_BASE_URL as string | undefined) ?? MINIMAX_DEFAULTS.baseUrl)

  const { chat, search } = createMinimaxClient({ ...opts, baseUrl }, envKey)

  return {
    name: 'minimax',
    chat,
    search
  }
}

/**
 * 模块默认 provider (便于上层 M1d/client.ts 直接导入)
 * 不主动抛错: 真调用 chat() / search() 时再检查 API key
 */
export const minimaxProvider: LLMProvider = createMinimaxProvider()
