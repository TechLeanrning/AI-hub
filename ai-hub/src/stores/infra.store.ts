// src/stores/infra.store.ts
// M8: 价格监控 + 配额 store (PRD v1.4 §4.4 §9.5 + module-specs/M8-stores.md §4.3)
// 包装 M2c: fetchArkPricing / fetchMinimaxPricing / detectPriceChanges
// 配额: 走 config store (M0 已建), 不存 IndexedDB (v1 简化)

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { PricingRecord } from '@/types/source'
import { createLogger } from '@/lib/debug-logger'
import { getArkPricing } from '@/lib/sources-pricing-ark'
import { getMinimaxPricing } from '@/lib/sources-pricing-minimax'
import {
  savePricingRecord,
  getLatestPricingForModel
} from '@/lib/storage-cache'
import { detectPriceChanges } from '@/lib/sources-pricing-utils'
import { getWeeklySearchCount, incrementWeeklySearchCount, resetWeeklyCountersIfNeeded } from '@/lib/storage-queue'
import { useConfigStore } from './config.store'

const log = createLogger('M8-infra')

/**
 * 配额状态 (简化版, v1 走 M0 config store + 读 M2b 周搜索次数)
 */
export interface QuotaStatus {
  used: number
  total: number
  resetAt?: string
  warningThreshold?: number
}

/**
 * Infra store: 价格列表 + 配额 + 变化检测
 * - refresh: 拉 Ark + Minimax 价格 → 入库 → 检测变化 → log
 * - getPriceChanges: 内存中 N 天的变化记录 (v1 简化为最近一次刷新结果)
 * - arkQuota / minimaxQuota: 读 config + 联网搜索次数
 */
export const useInfraStore = defineStore('infra', () => {
  const arkPricing = ref<PricingRecord[]>([])
  const minimaxPricing = ref<PricingRecord[]>([])
  const loading = ref(false)
  const lastChanges = ref<PricingRecord[]>([])

  // 配额: 火山方舟 small = 20000 单位/月 (M0 已知)
  // Minimax Plus 月配额约 6 亿, 但 v1 显示 5h 剩余百分比 (无总数)
  const arkQuota = ref<QuotaStatus>({
    used: 0,
    total: 20000,
    resetAt: undefined
  })
  const minimaxQuota = ref<QuotaStatus>({
    used: 0,
    total: 100, // 占位: 实际无总数, v1 显示百分比
    warningThreshold: 0.2
  })

  /**
   * 刷新价格: 拉 Ark + Minimax → 入库 → 检测变化
   */
  async function refresh(): Promise<void> {
    loading.value = true
    try {
      log.info('refresh start')

      // 1. 拉两边
      const [arkRaw, minimaxRaw] = await Promise.all([
        getArkPricing(),
        getMinimaxPricing()
      ])

      // 2. 入库 + 检测变化
      const allChanges: PricingRecord[] = []
      for (const record of [...arkRaw, ...minimaxRaw]) {
        const previous = await getLatestPricingForModel(record.vendor, record.model)
        await savePricingRecord(record)
        if (previous) {
          const diffs = await detectPriceChanges([record], [previous], log)
          allChanges.push(...diffs)
        }
      }

      // 3. 更新内存
      arkPricing.value = arkRaw
      minimaxPricing.value = minimaxRaw
      lastChanges.value = allChanges

      // 4. 刷新配额 (走 storage-queue meta store)
      await refreshQuotas()

      log.info('refresh done', {
        meta: { arkCount: arkRaw.length, minimaxCount: minimaxRaw.length, changes: allChanges.length }
      })
    } finally {
      loading.value = false
    }
  }

  /**
   * 刷新配额: 火山方舟 + Minimax 周搜索次数
   * v1 简化: 火山方舟配额走 config store importanceThreshold 作为代理
   * 真实生产: 应走 arkcli / mmx quota show 命令
   */
  async function refreshQuotas(): Promise<void> {
    await resetWeeklyCountersIfNeeded()
    const used = await getWeeklySearchCount()
    // Minimax Plus 5h 配额按"本周使用次数"显示 (v1 简化为搜索调用次数)
    minimaxQuota.value = {
      ...minimaxQuota.value,
      used
    }
  }

  /**
   * 取最近 N 天的价格变化 (v1 简化为最近一次 refresh 的结果)
   */
  function getPriceChanges(days = 7): PricingRecord[] {
    void days // v1 暂忽略, v2 走 IndexedDB 查时间范围
    return lastChanges.value
  }

  /**
   * 主动 bump 一次搜索 (给 Settings 调试按钮用, 走 M2b 配额)
   * v1 简化: 直接调 incrementWeeklySearchCount, 实际应走 searchByTemplate
   */
  async function bumpWeeklySearch(): Promise<number> {
    return await incrementWeeklySearchCount()
  }

  // 暴露 config (供后续 v2 启用主题/默认模型设置关联)
  const _config = useConfigStore()
  void _config

  return {
    arkPricing,
    minimaxPricing,
    arkQuota,
    minimaxQuota,
    loading,
    lastChanges,
    refresh,
    refreshQuotas,
    getPriceChanges,
    bumpWeeklySearch
  }
})
