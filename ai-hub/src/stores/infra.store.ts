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
import { getLlmRanking, getLlmCampaigns, getLlmPricing, resetDailyQuota, getDailyQuotaStatus, readCacheStale, readCacheUpdatedAt } from '@/lib/sources-ranking-llm'

const log = createLogger('M8-infra')

// v1.1.39: Infra 各维度缓存 key (IfDue 判断 "今天已刷" 用, 与 sources-ranking-llm 写入侧对齐)
const CACHE_KEYS = {
  ranking: 'last-known-ranking-v3',
  campaigns: 'last-known-campaigns-v3',
  pricing: 'last-known-pricing-v3'
} as const

/**
 * v1.1.39: 判断 ISO 时间是否属于本地自然日 "今天" (时区无关比较年月日)
 * - 缓存 updatedAt 是 UTC full ISO; 用户在中国时区 (UTC+8), 今天 03:00 写入 = UTC 昨天 19:00
 * - 用本地年月日比较, 而不是 24h 窗口 (24h 会跨天误判 "昨天写入" 为 "今天")
 */
function isTodayLocal(iso: string, now: Date = new Date()): boolean {
  const d = new Date(iso)
  return d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
}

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
   * v1.1.39: 定时专用刷新 (凌晨 3 点调度器用) — 各维度独立判断 "今天已刷则跳过"
   * - 缓存写入时间是今天 → 跳过 (不消耗 LLM 配额)
   * - 缓存缺失/非今天 → 执行对应维度强制刷新, 成功后更新 lastAutoRefresh
   * - 手动按钮不走这里 (手动永远强制刷新)
   */
  async function refreshRankingIfDue(): Promise<void> {
    const updatedAt = await readCacheUpdatedAt(CACHE_KEYS.ranking)
    if (updatedAt !== null && isTodayLocal(updatedAt)) {
      log.info('refreshRankingIfDue skip (already refreshed today)')
      return
    }
    await refreshRanking()
    lastAutoRefresh.value = new Date().toISOString()
  }

  async function refreshCampaignsIfDue(): Promise<void> {
    const updatedAt = await readCacheUpdatedAt(CACHE_KEYS.campaigns)
    if (updatedAt !== null && isTodayLocal(updatedAt)) {
      log.info('refreshCampaignsIfDue skip (already refreshed today)')
      return
    }
    await refreshCampaigns()
    lastAutoRefresh.value = new Date().toISOString()
  }

  async function refreshLlmPricingIfDue(): Promise<void> {
    const updatedAt = await readCacheUpdatedAt(CACHE_KEYS.pricing)
    if (updatedAt !== null && isTodayLocal(updatedAt)) {
      log.info('refreshLlmPricingIfDue skip (already refreshed today)')
      return
    }
    await refreshLlmPricing()
    lastAutoRefresh.value = new Date().toISOString()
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
    // v1.1.39: 定时专用 (各维度独立, 今天已刷则跳过); 手动按钮仍走强制版
    refreshRankingIfDue,
    refreshCampaignsIfDue,
    refreshLlmPricingIfDue,
    // v1.1.13: 初始化从 IndexedDB 读缓存
    initFromCache,
    // v1.1.3 dev 工具: 重置每日 LLM 配额 (测试期被锁后用)
    resetDailyQuota,
    getDailyQuotaStatus
  }
})