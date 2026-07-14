// src/lib/scheduler.ts
// M0 (v1.1.2 新增): 每日定时调度器 (PRD §10.11 + proposals/2026-07-13-infra-ranking-v2 §2.4)
// 单文件 ~50 行, 不引入新依赖 (setInterval + Date + 显式 stop)
//
// 设计要点:
// - startDailyScheduler 接收 callback (e.g. infra.store.refreshAll) + 目标小时 (默认凌晨 3)
// - 立即算到下一个 hour:00 的 ms, setTimeout 触发, 然后 setInterval 24h 一次
// - 返 stop() fn 关闭, 给 main.ts teardown / 测试 teardown 用
// - 测试通过 vi.useFakeTimers + vi.advanceTimersByTime 控制, 不依赖 wall-clock
// - 不引入 cron 解析 (M0 锁包: 不加新依赖; hour 单一字段够用)

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 计算从 now 到下一个目标 hour:00 的 ms 数
 * @param targetHour 0-23, 默认 3 (凌晨 3 点)
 * @param from 起点, 默认 new Date() — 测试可注入 mock now
 */
export function msUntilNextHour(targetHour: number, from: Date = new Date()): number {
  const next = new Date(from)
  next.setHours(targetHour, 0, 0, 0)
  if (next.getTime() <= from.getTime()) {
    next.setDate(next.getDate() + 1)
  }
  return next.getTime() - from.getTime()
}

/**
 * 启动每日定时器
 * @param callback 触发时执行的 async 函数 (e.g. infra.store.refreshAll)
 * @param hour 0-23, 默认 3
 * @returns stop() 函数 — 调用后停止调度
 */
export function startDailyScheduler(callback: () => Promise<void>, hour: number = 3): () => void {
  let intervalId: ReturnType<typeof setInterval> | null = null
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const run = (): void => {
    if (stopped) return
    callback().catch((err) => {
      // 调度器不能吞错 (会一直吃), 但也不致命: 下一次 24h 后再试
      // eslint-disable-next-line no-console
      console.error('[scheduler] daily callback failed:', err)
    })
  }

  // 第一次: setTimeout 触发到下一个 hour:00
  const initialDelay = msUntilNextHour(hour)
  timeoutId = setTimeout(() => {
    run()
    // 之后每 24h
    intervalId = setInterval(run, DAY_MS)
  }, initialDelay)

  return () => {
    stopped = true
    if (timeoutId !== null) clearTimeout(timeoutId)
    if (intervalId !== null) clearInterval(intervalId)
  }
}