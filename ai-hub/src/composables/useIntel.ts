// src/composables/useIntel.ts
// M5 业务封装: 包装 intel.store + useRouter (给 M9 BriefView 用)
// PRD §4.4 + M5-ui-intel §4.4
//
// v2 (2026-07-21): 加 events + loadEventsFromStorage + getEventById 透传 (双层共存)

import { computed, type ComputedRef } from 'vue'
import type { IntelCategory, IntelItem } from '@/types/intel'
import type { Event } from '@/types/event'
import { useIntelStore } from '@/stores/intel.store'

export interface UseIntelReturn {
  // v1 文章级
  items: ComputedRef<IntelItem[]>
  loading: ComputedRef<boolean>
  lastFetchAt: ComputedRef<string | null>
  queueStats: ComputedRef<ReturnType<typeof useIntelStore>['queueStats']>
  fetch: () => Promise<void>
  loadFromStorage: () => Promise<void>
  // v1.1.39: 今日是否已有数据 (数据维度去重, Brief 自动抓取用)
  hasTodayData: () => Promise<boolean>
  overrideScore: (id: string, newScore: number) => Promise<void>
  filterByCategory: (cat?: IntelCategory) => IntelItem[]
  classifyPending: (limit?: number) => Promise<number>
  getById: (id: string) => Promise<IntelItem | null>
  // v2 事件级
  events: ComputedRef<Event[]>
  loadEventsFromStorage: () => Promise<void>
  getEventById: (id: string) => Promise<Event | null>
}

/**
 * useIntel: Intel 业务的统一入口
 * - 直接代理 store, 组件用 composable 不直接 import store (符合 PRD §6.3 模块边界)
 * - 所有方法都透传 store.action, 未来可加埋点/权限/防抖
 */
export function useIntel(): UseIntelReturn {
  const store = useIntelStore()

  return {
    // v1
    items: computed(() => store.items),
    loading: computed(() => store.loading),
    lastFetchAt: computed(() => store.lastFetchAt),
    queueStats: computed(() => store.queueStats),
    fetch: () => store.triggerFetch(),
    loadFromStorage: () => store.loadFromStorage(),
    hasTodayData: () => store.hasTodayData(),
    overrideScore: (id, newScore) => store.overrideScore(id, newScore),
    filterByCategory: (cat) => store.filterByCategory(cat),
    classifyPending: (limit) => store.classifyPending(limit),
    getById: (id) => store.getById(id),
    // v2
    events: computed(() => store.events),
    loadEventsFromStorage: () => store.loadEventsFromStorage(),
    getEventById: (id) => store.getEventById(id)
  }
}
