// src/lib/auto-fetch.ts
// v1.1.16 (2026-08-01): Daily 自动抓取控制器 (proposal 待写, 用户拍板默认每天 1 次)
//
// 设计要点:
// - 绑定 config.fetchIntervalHours: 'daily' → 每天凌晨 3 点 / 数字 → 每 N 小时 / 'manual' → 不调度
// - watch 配置变化自动重启调度器 (Settings 改了立即生效, 不用刷新)
// - main.ts 装配: createAutoFetchController(configStore.fetchIntervalHours, () => intelStore.triggerFetch())
// - 独立文件便于单测 (main.ts 不可测)
//
// 不引入新依赖 (vue watch + scheduler 已有)

import { watch, type Ref } from 'vue'
import { startDailyScheduler, startIntervalScheduler } from './scheduler'

export type AutoFetchMode = 1 | 3 | 6 | 12 | 'daily' | 'manual'

export interface AutoFetchController {
  /** 停止调度 + 停止监听配置变化 */
  stop: () => void
}

/**
 * 创建自动抓取控制器
 * - 立即按当前配置启动 (manual 不启动)
 * - watch fetchIntervalHours 变化 → 重启 (Settings 改配置即时生效)
 *
 * @param fetchIntervalHours config.store 的 ref (响应式)
 * @param fetchFn 抓取函数 (e.g. intelStore.triggerFetch)
 * @param opts.dailyHour 每天 1 次模式的目标小时, 默认 3 (凌晨 3 点)
 */
export function createAutoFetchController(
  fetchIntervalHours: Ref<AutoFetchMode>,
  fetchFn: () => Promise<void>,
  opts: { dailyHour?: number } = {}
): AutoFetchController {
  const dailyHour = opts.dailyHour ?? 3
  let stopCurrent: (() => void) | null = null

  function start(): void {
    stopCurrent?.()
    const mode = fetchIntervalHours.value
    if (mode === 'manual') {
      stopCurrent = null
      return
    }
    stopCurrent = mode === 'daily'
      ? startDailyScheduler(fetchFn, dailyHour)
      : startIntervalScheduler(fetchFn, mode)
  }

  start()
  const stopWatch = watch(fetchIntervalHours, start)

  return {
    stop() {
      stopWatch()
      stopCurrent?.()
      stopCurrent = null
    }
  }
}
