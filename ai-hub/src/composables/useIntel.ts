// src/composables/useIntel.ts
// M5 业务封装: 包装 intel.store + useRouter (给 M9 BriefView 用)
// PRD §4.4 + M5-ui-intel §4.4

import { computed } from 'vue'
import type { IntelCategory, IntelItem } from '@/types/intel'
import { useIntelStore } from '@/stores/intel.store'

export interface UseIntelReturn {
  items: ReturnType<typeof computed<IntelItem[]>>
  loading: ReturnType<typeof computed<boolean>>
  lastFetchAt: ReturnType<typeof computed<string | null>>
  queueStats: ReturnType<typeof computed<ReturnType<typeof useIntelStore>['queueStats']>>
  fetch: () => Promise<void>
  loadFromStorage: () => Promise<void>
  overrideScore: (id: string, newScore: number) => Promise<void>
  filterByCategory: (cat?: IntelCategory) => IntelItem[]
  classifyPending: (limit?: number) => Promise<number>
  getById: (id: string) => Promise<IntelItem | null>
}

/**
 * useIntel: Intel 业务的统一入口
 * - 直接代理 store, 组件用 composable 不直接 import store (符合 PRD §6.3 模块边界)
 * - 所有方法都透传 store.action, 未来可加埋点/权限/防抖
 */
export function useIntel(): UseIntelReturn {
  const store = useIntelStore()

  return {
    items: computed(() => store.items),
    loading: computed(() => store.loading),
    lastFetchAt: computed(() => store.lastFetchAt),
    queueStats: computed(() => store.queueStats),
    fetch: () => store.triggerFetch(),
    loadFromStorage: () => store.loadFromStorage(),
    overrideScore: (id, newScore) => store.overrideScore(id, newScore),
    filterByCategory: (cat) => store.filterByCategory(cat),
    classifyPending: (limit) => store.classifyPending(limit),
    getById: (id) => store.getById(id)
  }
}
