// tests/unit/lib/auto-fetch.test.ts
// v1.1.16 (2026-08-01): Daily 自动抓取控制器测试
// 覆盖: 'daily' 每天 1 次 / 数字小时 / 'manual' 不调度 / 配置切换重启 / stop

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import { createAutoFetchController, type AutoFetchMode } from '@/lib/auto-fetch'
import { msUntilNextBoundary, msUntilNextHour } from '@/lib/scheduler'

describe('createAutoFetchController (v1.1.16)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("mode='daily' → 每天凌晨 3 点触发 1 次 (用户拍板默认)", async () => {
    const mode = ref<AutoFetchMode>('daily')
    const fetchFn = vi.fn().mockResolvedValue(undefined)
    createAutoFetchController(mode, fetchFn, { dailyHour: 3 })

    const delay = msUntilNextHour(3)
    await vi.advanceTimersByTimeAsync(delay)
    expect(fetchFn).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it("mode=3 (数字) → 每 3 小时触发, 首个 tick 到下一个 3 小时整点", async () => {
    const mode = ref<AutoFetchMode>(3)
    const fetchFn = vi.fn().mockResolvedValue(undefined)
    createAutoFetchController(mode, fetchFn)

    const delay = msUntilNextBoundary(3)
    await vi.advanceTimersByTimeAsync(delay)
    expect(fetchFn).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it("mode='manual' → 不启动任何调度器 (不触发)", async () => {
    const mode = ref<AutoFetchMode>('manual')
    const fetchFn = vi.fn().mockResolvedValue(undefined)
    createAutoFetchController(mode, fetchFn)

    await vi.advanceTimersByTimeAsync(72 * 60 * 60 * 1000)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('配置从 daily 切到 manual → 旧调度器停止 (不再触发)', async () => {
    const mode = ref<AutoFetchMode>('daily')
    const fetchFn = vi.fn().mockResolvedValue(undefined)
    createAutoFetchController(mode, fetchFn)

    mode.value = 'manual'
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('配置从 manual 切到 6 → 新调度器启动 (6 小时边界触发)', async () => {
    const mode = ref<AutoFetchMode>('manual')
    const fetchFn = vi.fn().mockResolvedValue(undefined)
    createAutoFetchController(mode, fetchFn)

    mode.value = 6
    const delay = msUntilNextBoundary(6)
    await vi.advanceTimersByTimeAsync(delay)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('stop() → 停止调度 + 停止监听配置', async () => {
    const mode = ref<AutoFetchMode>('daily')
    const fetchFn = vi.fn().mockResolvedValue(undefined)
    const controller = createAutoFetchController(mode, fetchFn)

    controller.stop()
    mode.value = 3 // 即使配置变化也不重启 (watch 已停)
    await vi.advanceTimersByTimeAsync(72 * 60 * 60 * 1000)
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
