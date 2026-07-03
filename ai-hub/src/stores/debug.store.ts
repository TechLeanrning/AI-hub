// src/stores/debug.store.ts
// 调试状态: 从 URL 解析 flags, 监听 SPA 导航同步
// PRD v1.4 §10.6 + M0-bootstrap §4.5

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { parseDebugFlags, shouldLog, type DebugFlags } from '@/lib/debug-url'
import { setDebugFlags } from '@/lib/debug-flags'

export const useDebugStore = defineStore('debug', () => {
  const flags = ref<DebugFlags>(
    parseDebugFlags(typeof window !== 'undefined' ? window.location.search : '')
  )

  // 同步给 logger 用 (logger 不直接依赖 store, 通过 debug-flags 中转)
  setDebugFlags(flags.value)

  function syncFromUrl() {
    flags.value = parseDebugFlags(window.location.search)
    setDebugFlags(flags.value)
  }

  // 监听浏览器后退/前进
  window.addEventListener('popstate', syncFromUrl)

  // 劫持 history.pushState (vue-router 内部用, SPA 导航不触发 popstate)
  const originalPushState = history.pushState.bind(history)
  history.pushState = function (...args: Parameters<typeof originalPushState>) {
    originalPushState(...args)
    syncFromUrl()
  }

  const originalReplaceState = history.replaceState.bind(history)
  history.replaceState = function (...args: Parameters<typeof originalReplaceState>) {
    originalReplaceState(...args)
    syncFromUrl()
  }

  /** 判断模块是否应输出日志 (供组件用) */
  function shouldLogModule(module: string): boolean {
    return shouldLog(module, flags.value)
  }

  return { flags, shouldLog: shouldLogModule }
})
