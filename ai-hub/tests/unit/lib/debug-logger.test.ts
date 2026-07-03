import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createLogger, getLogs, clearAllLogs } from '@/lib/debug-logger'
import { setDebugFlags } from '@/lib/debug-flags'

describe('debug-logger', () => {
  beforeEach(() => {
    localStorage.clear()
    clearAllLogs()
  })

  it('createLogger 返回 4 个方法', () => {
    const log = createLogger('M0-test')
    expect(log.debug).toBeTypeOf('function')
    expect(log.info).toBeTypeOf('function')
    expect(log.warn).toBeTypeOf('function')
    expect(log.error).toBeTypeOf('function')
  })

  it('写入 localStorage', () => {
    const log = createLogger('M0-test')
    log.info('hello', { fn: 'test' })
    const logs = getLogs('M0-test')
    expect(logs).toHaveLength(1)
    expect(logs[0].message).toBe('hello')
    expect(logs[0].module).toBe('M0-test')
    expect(logs[0].level).toBe('info')
    expect(logs[0].fn).toBe('test')
  })

  it('最新日志在前 (unshift)', () => {
    const log = createLogger('M0-test')
    log.info('first')
    log.info('second')
    const logs = getLogs('M0-test')
    expect(logs[0].message).toBe('second')
    expect(logs[1].message).toBe('first')
  })

  it('200 条环形覆盖', () => {
    const log = createLogger('M0-test')
    for (let i = 0; i < 250; i++) {
      log.info(`msg ${i}`)
    }
    const logs = getLogs('M0-test')
    expect(logs.length).toBeLessThanOrEqual(200)
    expect(logs[0].message).toBe('msg 249') // 最新在前
  })

  it('DEBUG 关闭时 debug/info 不输出到 console', () => {
    setDebugFlags({ modules: [], mocks: {}, resetDb: false })
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const log = createLogger('M0-test')
    log.debug('debug msg')
    log.info('info msg')
    expect(consoleSpy).not.toHaveBeenCalled()
    consoleSpy.mockRestore()
  })

  it('DEBUG=* 时 debug/info 输出到 console', () => {
    setDebugFlags({ modules: ['*'], mocks: {}, resetDb: false })
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const log = createLogger('M0-test')
    log.info('info msg')
    expect(consoleSpy).toHaveBeenCalled()
    expect(consoleSpy.mock.calls[0][0]).toContain('info msg')
    expect(consoleSpy.mock.calls[0][0]).toContain('[INFO]')
    expect(consoleSpy.mock.calls[0][0]).toContain('[M0-test]')
    consoleSpy.mockRestore()
  })

  it('DEBUG 指定模块时, 只该模块输出', () => {
    setDebugFlags({ modules: ['M1a'], mocks: {}, resetDb: false })
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const logM1a = createLogger('M1a')
    const logM3 = createLogger('M3')
    logM1a.info('m1a msg')
    logM3.info('m3 msg')
    expect(consoleSpy).toHaveBeenCalledTimes(1)
    expect(consoleSpy.mock.calls[0][0]).toContain('m1a msg')
    consoleSpy.mockRestore()
  })

  it('warn/error 始终输出 (不受 DEBUG 控制)', () => {
    setDebugFlags({ modules: [], mocks: {}, resetDb: false })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const log = createLogger('M0-test')
    log.warn('warn msg')
    log.error('error msg')
    expect(warnSpy).toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalled()
    warnSpy.mockRestore()
    errorSpy.mockRestore()
  })

  it('日志带 traceId 和 meta', () => {
    const log = createLogger('M0-test')
    log.info('with ctx', { traceId: 'tr-123-abc', meta: { count: 5 } })
    const logs = getLogs('M0-test')
    expect(logs[0].traceId).toBe('tr-123-abc')
    expect(logs[0].meta).toEqual({ count: 5 })
  })

  it('clearLogs 清空指定模块', () => {
    const log = createLogger('M0-test')
    log.info('a')
    expect(getLogs('M0-test')).toHaveLength(1)
    clearAllLogs()
    expect(getLogs('M0-test')).toHaveLength(0)
  })

  it('localStorage 损坏时不崩溃', () => {
    localStorage.setItem('ai-hub:logs:M0-broken', '{not json')
    const log = createLogger('M0-broken')
    log.info('still works')
    const logs = getLogs('M0-broken')
    expect(logs).toHaveLength(1) // 损坏的被丢弃, 只剩新写的
    expect(logs[0].message).toBe('still works')
  })
})
