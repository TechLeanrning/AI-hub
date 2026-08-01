// src/stores/infra.store.ts
// M8: 模型市场 dashboard store (PRD v1.4 §4.4 §9.5 + module-specs/M8-stores.md §4.3)
//
// v1.1.3 改造 (proposal 2026-07-14-infra-ranking-v3 §2.2):
//   - 砍 5 旧 state: arkPricing / minimaxPricing / lastChanges / arkQuota / minimaxQuota
//   - 砍 4 旧 action: refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch
//   - ranking: VendorRanking[] → ModelRanking[] (per-dim, 10 model × 8 dim = 80 entries)
//   - campaigns: 加 group 字段 (UI 分桶), type 自由 string
//   - 保留 3 维度刷新: refreshRanking / refreshCampaigns / refreshLlmPricing
//   - refreshAll = 并行 3 维度 (scheduler 凌晨 3 点定时 + 手动)
//   - 配额: dailyLlmCallCount (M2c-llm-ranking 自管)

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { ModelRanking, VendorCampaign, PricingRecord } from '@/types/source'
import { createLogger } from '@/lib/debug-logger'
import { getLlmRanking, getLlmCampaigns, getLlmPricing, resetDailyQuota, getDailyQuotaStatus, readCacheStale } from '@/lib/sources-ranking-llm'

const log = createLogger('M8-infra')

/**
 * v1.1.3 Infra store: 模型市场 dashboard
 * - refreshRanking: LLM 推断 Top 10 模型 × 8 维度排名 (动态 vendor)
 * - refreshCampaigns: LLM 联网抓活动 (group 分桶)
 * - refreshLlmPricing: LLM 联网抓价格 (动态 vendor)
 * - refreshAll: 凌晨 3 点定时 + 手动 "全部刷新"
 */
export const useInfraStore = defineStore('infra', () => {
  const loading = ref(false)

  // v1.1.3 state: 3 维度
  const modelRanking = ref<ModelRanking[]>([])
  const campaigns = ref<VendorCampaign[]>([])
  const llmPricing = ref<PricingRecord[]>([])
  const lastAutoRefresh = ref<string | null>(null)

  /**
   * v1.1.13: 初始化时从 IndexedDB 读缓存回填 state (页面刷新后不丢数据)
   * - 不调 LLM, 不消耗配额
   * - 读 stale cache (无视 TTL), 上次刷新什么就显示什么
   */
  async function initFromCache(): Promise<void> {
    try {
      log.info('initFromCache start')
      // v1.1.31: 缓存 key 对齐 -v3 (写入方 sources-ranking-llm 用 -v3, 旧 key 永远读不到 → 刷新后空白)
      const [ranking, camp, pricing] = await Promise.all([
        readCacheStale<ModelRanking[]>('last-known-ranking-v3'),
        readCacheStale<VendorCampaign[]>('last-known-campaigns-v3'),
        readCacheStale<PricingRecord[]>('last-known-pricing-v3')
      ])
      if (ranking && ranking.length > 0) modelRanking.value = ranking
      if (camp && camp.length > 0) campaigns.value = camp
      if (pricing && pricing.length > 0) llmPricing.value = pricing
      log.info('initFromCache done', {
        meta: {
          rankingCount: modelRanking.value.length,
          campaignsCount: campaigns.value.length,
          llmPricingCount: llmPricing.value.length
        }
      })
    } catch (err) {
      log.warn('initFromCache failed', { meta: { error: String(err) } })
    }
  }

  /**
   * v1.1.3: 刷新模型多维排名 (LLM 实时搜 Top 10 × 8 维)
   * - 调 M2c-llm-ranking.getLlmRanking (内部有 quota + cache fallback)
   * - 失败 → ranking 保持上次 (不抛)
   */
  async function refreshRanking(): Promise<void> {
    loading.value = true
    try {
      log.info('refreshRanking start')
      const fresh = await getLlmRanking()
      modelRanking.value = fresh
      log.info('refreshRanking done', { meta: { count: fresh.length } })
    } catch (err) {
      log.warn('refreshRanking failed', { meta: { error: String(err) } })
    } finally {
      loading.value = false
    }
  }

  /**
   * v1.1.3: 刷新活动 (LLM 联网抓, group 分桶)
   */
  async function refreshCampaigns(): Promise<void> {
    loading.value = true
    try {
      log.info('refreshCampaigns start')
      const fresh = await getLlmCampaigns()
      campaigns.value = fresh
      log.info('refreshCampaigns done', { meta: { count: fresh.length } })
    } catch (err) {
      log.warn('refreshCampaigns failed', { meta: { error: String(err) } })
    } finally {
      loading.value = false
    }
  }

  /**
   * v1.1.3: 刷新 LLM 抓取的价格 (vendor 动态)
   */
  async function refreshLlmPricing(): Promise<void> {
    loading.value = true
    try {
      log.info('refreshLlmPricing start')
      const fresh = await getLlmPricing()
      llmPricing.value = fresh
      log.info('refreshLlmPricing done', { meta: { count: fresh.length } })
    } catch (err) {
      log.warn('refreshLlmPricing failed', { meta: { error: String(err) } })
    } finally {
      loading.value = false
    }
  }

  /**
   * v1.1.3: orchestrator — 凌晨 3 点定时 + 手动 "全部刷新" 按钮用
   * - 并行 3 个 refresh, 任一失败不影响其他 (各 refresh 内部有 try/catch)
   * - lastAutoRefresh 记时间戳
   */
  async function refreshAll(): Promise<void> {
    loading.value = true
    try {
      log.info('refreshAll start')
      await Promise.all([refreshRanking(), refreshCampaigns(), refreshLlmPricing()])
      lastAutoRefresh.value = new Date().toISOString()
      log.info('refreshAll done', {
        meta: {
          rankingCount: modelRanking.value.length,
          campaignsCount: campaigns.value.length,
          llmPricingCount: llmPricing.value.length
        }
      })
    } finally {
      loading.value = false
    }
  }

  return {
    loading,
    // v1.1.3 state
    modelRanking,
    campaigns,
    llmPricing,
    lastAutoRefresh,
    // v1.1.3 actions
    refreshRanking,
    refreshCampaigns,
    refreshLlmPricing,
    refreshAll,
    // v1.1.13: 初始化从 IndexedDB 读缓存
    initFromCache,
    // v1.1.3 dev 工具: 重置每日 LLM 配额 (测试期被锁后用)
    resetDailyQuota,
    getDailyQuotaStatus
  }
})