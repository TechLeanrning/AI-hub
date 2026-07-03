import { describe, it, expect, vi, beforeEach } from 'vitest'
import { safeCall } from '@/lib/debug-error-boundary'
import { getLogs, clearAllLogs } from '@/lib/debug-logger'

describe('debug-error-boundary', () => {
  beforeEach(() => {
    localStorage.clear()
    clearAllLogs()
  })

  it('成功路径返回 fn 结果', async () => {
    const result = await safeCall(
      'M0',
      'test',
      async () => 42,
      0
    )
    expect(result).toBe(42)
  })

  it('失败路径返回 fallback', async () => {
    const result = await safeCall(
      'M0',
      'test',
      async () => {
        throw new Error('boom')
      },
      'fallback'
    )
    expect(result).toBe('fallback')
  })

  it('失败时记录 error 日志', async () => {
    await safeCall(
      'M0',
      'test',
      async () => {
        throw new Error('boom')
      },
      null
    )

    const logs = getLogs('M0')
    expect(logs).toHaveLength(1)
    expect(logs[0].level).toBe('error')
    expect(logs[0].message).toContain('test failed')
    expect(logs[0].fn).toBe('test')
    expect(String(logs[0].meta?.error)).toContain('boom')
  })

  it('不静默吞错误 (console.error 输出)', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await safeCall(
      'M0',
      'test',
      async () => {
        throw new Error('critical')
      },
      null
    )
    expect(consoleSpy).toHaveBeenCalled()
    consoleSpy.mockRestore()
  })

  it('非 Error 对象也能处理', async () => {
    const result = await safeCall(
      'M0',
      'test',
      async () => {
        throw 'string error'
      },
      'fallback'
    )
    expect(result).toBe('fallback')
    const logs = getLogs('M0')
    expect(String(logs[0].meta?.error)).toContain('string error')
  })

  it('保留 stack 信息 (Error 对象)', async () => {
    await safeCall(
      'M0',
      'test',
      async () => {
        throw new Error('with stack')
      },
      null
    )
    const logs = getLogs('M0')
    expect(logs[0].meta?.stack).toBeDefined()
  })
})
