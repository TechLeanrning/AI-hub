import { describe, it, expect, beforeEach } from 'vitest'
import {
  newTraceId,
  getCurrentTraceId,
  setCurrentTraceId,
  withTrace
} from '@/lib/debug-trace'

describe('debug-trace', () => {
  beforeEach(() => {
    setCurrentTraceId(undefined)
  })

  it('newTraceId 格式正确', () => {
    const id = newTraceId()
    expect(id).toMatch(/^tr-\d+-[a-z0-9]{6}$/)
  })

  it('newTraceId 每次唯一', () => {
    const ids = new Set(Array.from({ length: 100 }, () => newTraceId()))
    expect(ids.size).toBe(100)
  })

  it('getCurrentTraceId 初始为 undefined', () => {
    expect(getCurrentTraceId()).toBeUndefined()
  })

  it('setCurrentTraceId 设置后可读', () => {
    setCurrentTraceId('tr-test-123')
    expect(getCurrentTraceId()).toBe('tr-test-123')
  })

  it('withTrace 设置并恢复', async () => {
    setCurrentTraceId('outer')
    await withTrace('inner', async () => {
      expect(getCurrentTraceId()).toBe('inner')
    })
    expect(getCurrentTraceId()).toBe('outer')
  })

  it('withTrace 嵌套正确', async () => {
    setCurrentTraceId('a')
    await withTrace('b', async () => {
      expect(getCurrentTraceId()).toBe('b')
      await withTrace('c', async () => {
        expect(getCurrentTraceId()).toBe('c')
      })
      expect(getCurrentTraceId()).toBe('b')
    })
    expect(getCurrentTraceId()).toBe('a')
  })

  it('withTrace 异常时也恢复', async () => {
    setCurrentTraceId('outer')
    await expect(
      withTrace('inner', async () => {
        throw new Error('test')
      })
    ).rejects.toThrow('test')
    expect(getCurrentTraceId()).toBe('outer')
  })

  it('withTrace 支持 undefined traceId (不设)', async () => {
    setCurrentTraceId('keep')
    await withTrace(undefined, async () => {
      expect(getCurrentTraceId()).toBeUndefined()
    })
    expect(getCurrentTraceId()).toBe('keep')
  })

  it('withTrace 返回 fn 的结果', async () => {
    const result = await withTrace('tr-x', async () => 42)
    expect(result).toBe(42)
  })
})
