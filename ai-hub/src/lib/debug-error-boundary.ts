// src/lib/debug-error-boundary.ts
// 错误兜底 (PRD v1.4 §10.5.3 + M0-bootstrap §4.3)
// 单模块崩溃不影响其他模块; 吞掉的错误必须记录日志, 不静默

import { createLogger } from './debug-logger'

/**
 * 包裹异步调用, 失败时返回 fallback 并记录 error 日志
 * @param module - 模块名 (用于日志归属)
 * @param fnName - 函数名 (用于日志定位)
 * @param fn - 要执行的异步函数
 * @param fallback - 失败时返回的兜底值
 * @example
 * const data = await safeCall('M2a', 'fetchHackerNews',
 *   () => fetchHackerNews(since),
 *   []  // 失败返回空数组, 不影响其他源
 * )
 */
export async function safeCall<T>(
  module: string,
  fnName: string,
  fn: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    const log = createLogger(module)
    log.error(`${fnName} failed`, {
      fn: fnName,
      meta: {
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined
      }
    })
    return fallback
  }
}
