// fake-indexeddb 必须在所有其他 import 之前 auto 注入 (polyfill indexedDB 全局)
import 'fake-indexeddb/auto'

import { afterEach, vi } from 'vitest'

// 每个测试后清理全局状态,避免互相污染
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  // 清理 traceId 全局
  globalThis.__ai_hub_trace_id__ = undefined
})
