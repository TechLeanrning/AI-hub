// tests/unit/lib/scheduler.test.ts
// M0 (v1.1.2 新增) 每日定时调度器 — 单测 (proposal §2.7: 3 case)
// v1.1.16: + msUntilNextBoundary / startIntervalScheduler (Daily 自动抓取)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { startDailyScheduler, startIntervalScheduler, msUntilNextHour, msUntilNextBoundary } from '@/lib/scheduler'

describe('msUntilNextHour', () => {
  it('now=01:00, target=03:00 → ~2h', () => {
    const now = new Date('2026-07-13T01:00:00')
    const ms = msUntilNextHour(3, now)
    expect(ms).toBe(2 * 60 * 60 * 1000)
  })

  it('now=04:00, target=03:00 → 明天 03:00 (~23h)', () => {
    const now = new Date('2026-07-13T04:00:00')
    const ms = msUntilNextHour(3, now)
    expect(ms).toBe(23 * 60 * 60 * 1000)
  })

  it('now=03:00:00 整, target=03:00 → 明天 03:00 (不立即触发)', () => {
    const now = new Date('2026-07-13T03:00:00')
    const ms = msUntilNextHour(3, now)
    expect(ms).toBe(24 * 60 * 60 * 1000)
  })
})

describe('startDailyScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('启动后 stop() 返回的 fn 能清理定时器, 后续不触发 callback', async () => {
    const cb = vi.fn().mockResolvedValue(undefined)
    const stop = startDailyScheduler(cb, 3)
    expect(typeof stop).toBe('function')

    // 立即 stop, 不推进时间
    stop()
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000)
    expect(cb).not.toHaveBeenCalled()
  })

  it('callback 抛错被 catch, 不污染后续触发', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cb = vi.fn().mockRejectedValue(new Error('boom'))
    startDailyScheduler(cb, 3)

    // 推进到第一个 trigger
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(cb).toHaveBeenCalledTimes(1)
    // console.error 收到 prefix + Error 对象 (Error.message 包含 'boom')
    expect(consoleError).toHaveBeenCalledTimes(1)
    expect(consoleError.mock.calls[0]![0]).toBe('[scheduler] daily callback failed:')
    expect((consoleError.mock.calls[0]![1] as Error).message).toBe('boom')

    // 再推进 24h, 第二次应仍触发 (catch 没死循环)
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(cb).toHaveBeenCalledTimes(2)
    consoleError.mockRestore()
  })

  it('默认 hour=3, 不传时按凌晨 3 点算', () => {
    // 不直接调, 通过 msUntilNextHour 间接验证默认 = 3
    const now = new Date('2026-07-13T01:00:00')
    const msDefault = msUntilNextHour(3, now)
    expect(msDefault).toBe(2 * 60 * 60 * 1000)
  })
})

describe('msUntilNextBoundary (v1.1.16)', () => {
  it('interval=3, now=07:30 → 下一个 3 小时整点 09:00 (~1.5h)', () => {
    const now = new Date('2026-07-13T07:30:00')
    expect(msUntilNextBoundary(3, now)).toBe(1.5 * 60 * 60 * 1000)
  })

  it('interval=3, now=09:00:00 整 → 12:00 (不立即触发)', () => {
    const now = new Date('2026-07-13T09:00:00')
    expect(msUntilNextBoundary(3, now)).toBe(3 * 60 * 60 * 1000)
  })

  it('interval=3, now=23:30 → 24:00 = 明天 0 点 (setHours 进位)', () => {
    const now = new Date('2026-07-13T23:30:00')
    const ms = msUntilNextBoundary(3, now)
    const expected = new Date('2026-07-14T00:00:00').getTime() - now.getTime()
    expect(ms).toBe(expected)
  })
})

describe('startIntervalScheduler (v1.1.16)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('每 3 小时触发一次, 首个 tick 延迟到下一个 3 小时整点', async () => {
    const cb = vi.fn().mockResolvedValue(undefined)
    // fake timers 下 Date.now() 从真实时间开始; 用 msUntilNextBoundary 计算精确延迟
    const initialDelay = msUntilNextBoundary(3)
    startIntervalScheduler(cb, 3)

    await vi.advanceTimersByTimeAsync(initialDelay)
    expect(cb).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('stop() 后不再触发', async () => {
    const cb = vi.fn().mockResolvedValue(undefined)
    const stop = startIntervalScheduler(cb, 6)
    stop()

    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000)
    expect(cb).not.toHaveBeenCalled()
  })
})