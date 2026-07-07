// src/composables/useInfra.ts
// M7 业务封装: 包装 infra.store, 透传所有方法 + 暴露 state (给 M9 InfraView 用)
// PRD v1.5 §4.4 §9.5 + M7-ui-infra §2 对外接口 + M8-stores.handoff §2
//
// 关键: 不持有 UI 状态, 不调 LLM/外部, 仅作为 store → view 的中间层
// (PRD §6.3 模块边界: views 不直接 import lib/store)
//
// 命名导出: 跟 useIntel/useWeekly 一致, 方便 vi.mock('@/composables/useInfra') 模式

import { computed } from 'vue'
import type { PricingRecord } from '@/types/source'
import { useInfraStore } from '@/stores/infra.store'
import type { QuotaStatus } from '@/stores/infra.store'

export interface UseInfraReturn {
  // state (computed 暴露)
  arkPricing: ReturnType<typeof computed<PricingRecord[]>>
  minimaxPricing: ReturnType<typeof computed<PricingRecord[]>>
  arkQuota: ReturnType<typeof computed<QuotaStatus>>
  minimaxQuota: ReturnType<typeof computed<QuotaStatus>>
  lastChanges: ReturnType<typeof computed<PricingRecord[]>>
  loading: ReturnType<typeof computed<boolean>>

  // actions (1:1 透传 store)
  refresh: () => Promise<void>
  refreshQuotas: () => Promise<void>
  getPriceChanges: (days?: number) => PricingRecord[]
  bumpWeeklySearch: () => Promise<number>
}

/**
 * useInfra: Infra Watch 业务的统一入口
 * - 6 state 走 computed 暴露, 4 action 全透传
 * - 组件/视图拿 useInfra 不直接 import store (符合 PRD §6.3)
 * - v1 简化: 未来可加埋点/防抖/权限而不动 store
 */
export function useInfra(): UseInfraReturn {
  const store = useInfraStore()

  return {
    arkPricing: computed(() => store.arkPricing),
    minimaxPricing: computed(() => store.minimaxPricing),
    arkQuota: computed(() => store.arkQuota),
    minimaxQuota: computed(() => store.minimaxQuota),
    lastChanges: computed(() => store.lastChanges),
    loading: computed(() => store.loading),
    refresh: () => store.refresh(),
    refreshQuotas: () => store.refreshQuotas(),
    getPriceChanges: (days) => store.getPriceChanges(days),
    bumpWeeklySearch: () => store.bumpWeeklySearch()
  }
}
