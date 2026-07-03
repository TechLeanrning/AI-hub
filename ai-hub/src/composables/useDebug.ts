// src/composables/useDebug.ts
// 调试面板用的 composable (薄封装 debug.store)

import { useDebugStore } from '@/stores/debug.store'

export function useDebug() {
  const debug = useDebugStore()
  return {
    flags: debug.flags,
    shouldLog: debug.shouldLog,
    isDebugging: () => debug.flags.modules.length > 0
  }
}
