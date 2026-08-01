// src/lib/scheduler.ts
// M0 (v1.1.2 新增): 每日定时调度器 (PRD §10.11 + proposals/2026-07-13-infra-ranking-v2 §2.4)
// 单文件 ~90 行, 不引入新依赖 (setInterval + Date + 显式 stop)
//
// 设计要点:
// - startDailyScheduler: 每天固定小时触发 (infra 凌晨 3 点刷新用)
// - startIntervalScheduler (v1.1.16 加): 每 N 小时触发 (Daily 自动抓取, config.fetchIntervalHours)
// - 立即算到下一个边界 (hour:00 / N 小时整点), setTimeout 触发, 然后 setInterval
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
 * v1.1.16: 计算从 now 到下一个 N 小时整点边界 (e.g. interval=3, now=07:30 → 09:00) 的 ms 数
 * - setHours 超 24 自动进位到下一天 (e.g. now=23:30, interval=3 → 24:00 = 明天 0 点)
 * @param intervalHours 小时间隔 (1/3/6/12 等)
 * @param from 起点, 默认 new Date() — 测试可注入 mock now
 */
export function msUntilNextBoundary(intervalHours: number, from: Date = new Date()): number {
  const nextHour = (Math.floor(from.getHours() / intervalHours) + 1) * intervalHours
  const next = new Date(from)
  next.setHours(nextHour, 0, 0, 0)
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
  return startAtBoundary(callback, msUntilNextHour(hour), DAY_MS)
}

/**
 * v1.1.16: 启动每 N 小时定时器 (Daily 自动抓取用)
 * - 首个 tick 延迟到下一个 N 小时整点, 之后每 intervalHours 小时一次
 * @param callback 触发时执行的 async 函数 (e.g. intel.store.triggerFetch)
 * @param intervalHours 小时间隔 (1/3/6/12 等)
 * @returns stop() 函数
 */
export function startIntervalScheduler(callback: () => Promise<void>, intervalHours: number): () => void {
  return startAtBoundary(callback, msUntilNextBoundary(intervalHours), intervalHours * 60 * 60 * 1000)
}

/** 公共实现: 首个 tick 延迟 initialDelayMs, 之后每 tickMs 一次 */
function startAtBoundary(
  callback: () => Promise<void>,
  initialDelayMs: number,
  tickMs: number
): () => void {
  let intervalId: ReturnType<typeof setInterval> | null = null
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const run = (): void => {
    if (stopped) return
    callback().catch((err) => {
      // 调度器不能吞错 (会一直吃), 但也不致命: 下一次 tick 后再试
      // eslint-disable-next-line no-console
      console.error('[scheduler] daily callback failed:', err)
    })
  }

  timeoutId = setTimeout(() => {
    run()
    intervalId = setInterval(run, tickMs)
  }, initialDelayMs)

  return () => {
    stopped = true
    if (timeoutId !== null) clearTimeout(timeoutId)
    if (intervalId !== null) clearInterval(intervalId)
  }
}