// src/lib/debug-flags.ts
// 全局 DebugFlags 单例 (避免 logger ↔ debug.store 循环依赖)
// M0-bootstrap §4.1.1: logger 不直接依赖 Pinia store, 通过此模块中转

import { parseDebugFlags, type DebugFlags } from './debug-url'

let currentFlags: DebugFlags = parseDebugFlags(
  typeof window !== 'undefined' ? window.location.search : ''
)

/** 由 debug.store 在 URL 变化时调用,同步最新 flags */
export function setDebugFlags(flags: DebugFlags): void {
  currentFlags = flags
}

/** 读取当前 flags */
export function getDebugFlags(): DebugFlags {
  return currentFlags
}

/** 判断模块是否应输出 debug/info 级日志 (warn/error 始终输出,不经过此函数) */
export function shouldLogModule(module: string): boolean {
  if (currentFlags.modules.includes('*')) return true
  return currentFlags.modules.includes(module)
}
