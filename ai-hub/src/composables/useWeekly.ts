// src/composables/useWeekly.ts
// M6 周报业务封装: 包装 weekly.store, 透传所有方法
// PRD §4.4 + M6-ui-weekly §4.4

import { computed } from 'vue'
import type { WeeklyInsight } from '@/types/intel'
import { useWeeklyStore } from '@/stores/weekly.store'

export interface UseWeeklyReturn {
  insights: ReturnType<typeof computed<WeeklyInsight[]>>
  current: ReturnType<typeof computed<WeeklyInsight | null>>
  loading: ReturnType<typeof computed<boolean>>
  loadAll: () => Promise<void>
  generate: () => Promise<WeeklyInsight>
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
    generate: () => store.generate(),
    getById: (id) => store.getById(id),
    getOrGenerate: (ws, we) => store.getOrGenerate(ws, we)
  }
}
