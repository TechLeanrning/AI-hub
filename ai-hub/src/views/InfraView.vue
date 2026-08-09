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
//   - 保留单 section refresh 按钮 — 用户可按需只刷某一块 (省配额)
//
// v1.1.39 改造 (per 用户需求 "不要全部刷新, 每个刷新都是单独的"):
//   - 移除 header "刷新全部" 按钮 + handleRefreshAll (v1.1.5 加的)
//   - 只保留 3 个 section 独立刷新按钮; 定时调度也拆 3 个独立 (main.ts, 各维度今天已刷则跳过)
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
        <!-- v1.1.49: 展示数据新鲜度 — 进页面默认读缓存不自动刷新, 提示用户点各板块刷新按钮获取最新 -->
        <p class="mt-1 text-xs text-amber-600 dark:text-amber-400">
          页面默认显示上次缓存数据，点击下方各板块「刷新」按钮获取最新榜单/活动/价格（每次消耗 LLM 配额）
        </p>
      </div>
      <!-- v1.1.39: 移除 "刷新全部" 按钮 — 每个 section 独立刷新 (下方 3 个 section 各带按钮) -->
      <div class="flex items-center gap-2">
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