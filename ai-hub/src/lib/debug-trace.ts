// src/lib/debug-trace.ts
// 请求级 Trace ID (PRD v1.4 §10.5.2 + M0-bootstrap §4.2)
// 让一次"抓取→分类→入库"链路的所有日志共享同一 traceId

/**
 * 生成新 traceId
 * @returns 形如 'tr-1783044000000-x4f2k9'
 */
export function newTraceId(): string {
  return `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/** 读取当前 traceId (浏览器用 globalThis, 链路内任意位置可读) */
export function getCurrentTraceId(): string | undefined {
  return globalThis.__ai_hub_trace_id__
}

/** 设置当前 traceId (通常由 withTrace 调用, 不建议手动设) */
export function setCurrentTraceId(id: string | undefined): void {
  globalThis.__ai_hub_trace_id__ = id
}

/**
 * 在 traceId 作用域内执行 fn, 结束后自动恢复 previous
 * 支持 async fn + 嵌套 + 异常时也恢复
 * @example
 * const traceId = newTraceId()
 * await withTrace(traceId, async () => {
 *   log.info('start')  // 自动带 traceId (从 getCurrentTraceId 取)
 *   await doWork()
 * })
 */
export async function withTrace<T>(
  traceId: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const previous = getCurrentTraceId()
  setCurrentTraceId(traceId)
  try {
    return await fn()
  } finally {
    setCurrentTraceId(previous)
  }
}
