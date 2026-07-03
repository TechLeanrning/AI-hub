import { afterEach, vi } from 'vitest'

// 每个测试后清理全局状态,避免互相污染
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  // 清理 traceId 全局
  globalThis.__ai_hub_trace_id__ = undefined
})
