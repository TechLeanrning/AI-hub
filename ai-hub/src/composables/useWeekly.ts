// src/composables/useWeekly.ts
// M6 周报业务封装: 包装 weekly.store, 透传所有方法
// PRD §4.4 + M6-ui-weekly §4.4

import { computed, type ComputedRef } from 'vue'
import type { WeeklyInsight } from '@/types/intel'
import { useWeeklyStore, type WeeklyGenerateOptions } from '@/stores/weekly.store'

export interface UseWeeklyReturn {
  // v1.1.1 改: 之前用 ReturnType<typeof computed<T>> 推导出 WritableComputedRef, 但实际返 ComputedRef (只读)
  //   直接用 ComputedRef<T> 显式标注, 避免 TS2741
  insights: ComputedRef<WeeklyInsight[]>
  current: ComputedRef<WeeklyInsight | null>
  loading: ComputedRef<boolean>
  loadAll: () => Promise<void>
  // v1.1.43: generate 支持 opts.onDelta 流式回调 (周报边生成边渲染)
  generate: (opts?: WeeklyGenerateOptions) => Promise<WeeklyInsight>
  getById: (id: string) => WeeklyInsight | null
  getOrGenerate: (weekStart: string, weekEnd: string) => Promise<WeeklyInsight>
}

/**
 * useWeekly: 周报业务的统一入口
 * - 6 个方法 1:1 透传 weekly.store
 * - 4 个 state 走 computed 暴露
 */
export function useWeekly(): UseWeeklyReturn {
  const store = useWeeklyStore()

  return {
    insights: computed(() => store.insights),
    current: computed(() => store.current),
    loading: computed(() => store.loading),
    loadAll: () => store.loadAll(),
    generate: (opts?: WeeklyGenerateOptions) => store.generate(opts),
    getById: (id) => store.getById(id),
    getOrGenerate: (ws, we) => store.getOrGenerate(ws, we)
  }
}
