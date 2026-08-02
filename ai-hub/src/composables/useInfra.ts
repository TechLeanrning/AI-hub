// src/composables/useInfra.ts
// M7 业务封装: 包装 infra.store, 透传所有方法 + 暴露 state (给 M9 InfraView 用)
// PRD v1.5 §4.4 §9.5 + M7-ui-infra §2 对外接口 + M8-stores.handoff §2
//
// 关键: 不持有 UI 状态, 不调 LLM/外部, 仅作为 store → view 的中间层
// (PRD §6.3 模块边界: views 不直接 import lib/store)
//
// 命名导出: 跟 useIntel/useWeekly 一致, 方便 vi.mock('@/composables/useInfra') 模式
//
// v1.1.3 改造 (proposal 2026-07-14-infra-ranking-v3 §2.2):
//   - 砍 9 旧 passthrough (arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges
//                          + refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch)
//   - ranking → modelRanking (ModelRanking[])
//   - 保留 3 state + 4 action (modelRanking / campaigns / llmPricing / lastAutoRefresh
//                              + refreshRanking / refreshCampaigns / refreshLlmPricing / refreshAll)

import { computed, type ComputedRef } from 'vue'
import type { ModelRanking, VendorCampaign, PricingRecord } from '@/types/source'
import { useInfraStore } from '@/stores/infra.store'

export interface UseInfraReturn {
  // state (computed 暴露)
  loading: ComputedRef<boolean>
  // v1.1.3
  modelRanking: ComputedRef<ModelRanking[]>
  campaigns: ComputedRef<VendorCampaign[]>
  llmPricing: ComputedRef<PricingRecord[]>
  lastAutoRefresh: ComputedRef<string | null>

  // actions (1:1 透传 store)
  // v1.1.3
  refreshRanking: () => Promise<void>
  refreshCampaigns: () => Promise<void>
  refreshLlmPricing: () => Promise<void>
  // v1.1.39: 定时专用 (各维度独立, 今天已刷则跳过)
  refreshRankingIfDue: () => Promise<void>
  refreshCampaignsIfDue: () => Promise<void>
  refreshLlmPricingIfDue: () => Promise<void>
  // v1.1.13: 初始化从 IndexedDB 读缓存
  initFromCache: () => Promise<void>
  // v1.1.3 dev 工具
  resetDailyQuota: () => Promise<void>
  getDailyQuotaStatus: () => Promise<{ used: number; limit: number; resetAt: string }>
}

/**
 * useInfra: 模型市场 dashboard 业务的统一入口
 * - 4 state + 4 action 走 computed / passthrough 暴露
 * - 组件/视图拿 useInfra 不直接 import store (符合 PRD §6.3)
 * - v1 简化: 未来可加埋点/防抖/权限而不动 store
 */
export function useInfra(): UseInfraReturn {
  const store = useInfraStore()

  return {
    loading: computed(() => store.loading),
    // v1.1.3
    modelRanking: computed(() => store.modelRanking),
    campaigns: computed(() => store.campaigns),
    llmPricing: computed(() => store.llmPricing),
    lastAutoRefresh: computed(() => store.lastAutoRefresh),
    // v1.1.3 actions
    refreshRanking: () => store.refreshRanking(),
    refreshCampaigns: () => store.refreshCampaigns(),
    refreshLlmPricing: () => store.refreshLlmPricing(),
    // v1.1.39: 定时专用
    refreshRankingIfDue: () => store.refreshRankingIfDue(),
    refreshCampaignsIfDue: () => store.refreshCampaignsIfDue(),
    refreshLlmPricingIfDue: () => store.refreshLlmPricingIfDue(),
    // v1.1.13: 初始化从 IndexedDB 读缓存
    initFromCache: () => store.initFromCache(),
    // v1.1.3 dev 工具
    resetDailyQuota: () => store.resetDailyQuota(),
    getDailyQuotaStatus: () => store.getDailyQuotaStatus()
  }
}