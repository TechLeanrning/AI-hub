<script setup lang="ts">
// src/views/InfraView.vue
// M9 Infra 视图 — v1.1.3 模型市场 dashboard (3 section)
// PRD v1.5 §4.4 + M9 spec §4.6 + proposal 2026-07-14-infra-ranking-v3 §2.2
//
// v1.1.3 改造 (per 用户 2026-07-14 决策):
//   - 砍 5 旧 M7 section (QuotaCard grid / PricingTimeline / PricingChangeAlert / RefreshPricingButton / ark+minimax PricingCard by-vendor)
//   - 只剩 3 个新 section: <RankingList> (二维表格) / <CampaignList> (group 分桶) / <PricingBoard> (LLM 价格表)
//
// v1.1.4 改造 (per 用户 2026-07-14 决策):
//   - 不再 onMounted 自动 refreshAll — 配额很贵 (5 calls/轮), 进页面默认读缓存
//   - 用户手动点 3 个刷新按钮才拉新数据 (每次单独计配额)
//
// v1.1.5 改造 (per 用户 2026-07-14 反馈 "厂商活动与计划与 LLM 价格市场 (实时抓取) 没有同步刷新"):
//   - PricingBoard 补 refresh 按钮 (与 RankingList / CampaignList 一致, 之前没有)
//   - header 加 "刷新全部" 按钮 → 调 refreshAll 并行刷 3 section (一次点击 3 数据源都同步更新)
//   - 保留单 section refresh 按钮 — 用户可按需只刷某一块 (省配额)
//
// 严守 PRD §6.3: 视图不直接 import store, 经 useInfra composable 透传

import { ref } from 'vue'
import { useInfra } from '@/composables/useInfra'
import RankingList from '@/components/infra/RankingList.vue'
import CampaignList from '@/components/infra/CampaignList.vue'
import PricingBoard from '@/components/infra/PricingBoard.vue'

const {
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
  // v1.1.5: 页面级 "刷新全部" (并行刷 3 section, 解决同步刷新诉求)
  refreshAll,
  // v1.1.13: 初始化从 IndexedDB 读缓存
  initFromCache,
  // v1.1.3 dev 工具
  resetDailyQuota,
  getDailyQuotaStatus
} = useInfra()

// v1.1.3 dev: 配额状态展示 (used/limit/resetAt) — 测试期间方便看是否被锁
const quotaInfo = ref<{ used: number; limit: number; resetAt: string } | null>(null)
async function refreshQuotaInfo(): Promise<void> {
  quotaInfo.value = await getDailyQuotaStatus()
}
async function handleResetQuota(): Promise<void> {
  await resetDailyQuota()
  await refreshQuotaInfo()
}

// v1.1.5: 页面级 "刷新全部" 包装 — 让 3 个 section 同步刷新 (避免 user 手动各点一次)
// 真正并行刷在 store.refreshAll 里 (Promise.all 3 个, 各 try/catch)
async function handleRefreshAll(): Promise<void> {
  await refreshAll()
  await refreshQuotaInfo()  // 刷新后配额数也更新一下
}

// v1.1.4: 不再 onMounted 自动 refreshAll (用户决策) — 进页面默认读 IndexedDB 缓存
// v1.1.13: onMounted 调用 initFromCache 从 IndexedDB 读缓存回填 state (不消耗配额)
import { onMounted } from 'vue'
onMounted(() => {
  void initFromCache()
})
void refreshQuotaInfo()
</script>

<template>
  <section
    class="infra-view space-y-6 py-6"
    data-test="infra-view"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
          🤖 AI 模型决策
        </h1>
        <p
          v-if="lastAutoRefresh"
          class="mt-1 text-xs text-gray-500 dark:text-gray-400"
        >
          上次自动刷新: {{ lastAutoRefresh }}
        </p>
      </div>
      <!-- v1.1.5: 页面级 "刷新全部" 按钮 — 并行刷 3 section, 解决 user "没有同步刷新" 反馈 -->
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="rounded bg-blue-500 px-3 py-1 text-xs text-white hover:bg-blue-600 disabled:opacity-50"
          :disabled="loading"
          data-test="refresh-all-btn"
          @click="handleRefreshAll"
        >
          {{ loading ? '刷新中...' : '🔄 刷新全部' }}
        </button>
        <!-- v1.1.3 dev: 配额状态 + 重置按钮 (测试期间 30 calls/天 用完后用) -->
        <div
          v-if="quotaInfo"
          class="flex items-center gap-2 text-xs"
          data-test="quota-info"
        >
          <span class="text-gray-500 dark:text-gray-400">
            LLM 配额: <span :class="quotaInfo.used >= quotaInfo.limit ? 'text-red-600 font-semibold' : 'text-gray-700 dark:text-gray-200'">{{ quotaInfo.used }}</span> / {{ quotaInfo.limit }}
          </span>
          <button
            type="button"
            class="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
            data-test="reset-quota-btn"
            @click="handleResetQuota"
          >
            重置 (dev)
          </button>
        </div>
      </div>
    </header>

    <!-- v1.1.3: 3 section (排名 / 活动 / 价格) -->
    <RankingList
      :items="modelRanking"
      :loading="loading"
      data-test="ranking-section"
      @refresh="refreshRanking"
    />

    <CampaignList
      :items="campaigns"
      :loading="loading"
      data-test="campaigns-section"
      @refresh="refreshCampaigns"
    />

    <PricingBoard
      :llm-pricing="llmPricing"
      :loading="loading"
      data-test="pricing-board-section"
      @refresh="refreshLlmPricing"
    />
  </section>
</template>