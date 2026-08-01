<script setup lang="ts">
// src/views/HomeView.vue
// M9 AI Hub 欢迎页 — 圣经 §A 定位 + K.5a 四问入口
// 替代 M0 调试入口 (DebugPanel 已迁到 SettingsView, 满足 M0 handoff §7 待办第 3 条)
//
// 设计要点:
// - 4 router-link 按"今天 (Daily) / 本周 (Weekly) / 行动 (Infra) / 设置"四问对应 (K.5a)
// - 3 store 状态摘要 (items / insights / llmPricing), 反映"今天跑没跑"
// - 只读 store 当前内存态, 不在 onMounted 触发 fetch/loadFromStorage/refresh
//   (避免首次进首页就拉 4 个 source + 价格刷新, R41 决策)
//
// v1.1.3 改造 (per 用户 2026-07-14 决策):
//   - arkQuota 已砍 (v1.1.3 重构砍掉 ark/minimax pricing + quota, 改 LLM 抓取)
//   - 第三张状态卡改 llmPricing.length (LLM 抓取的实时价格记录数)

import { computed } from 'vue'
import { useIntel } from '@/composables/useIntel'
import { useWeekly } from '@/composables/useWeekly'
import { useInfra } from '@/composables/useInfra'

// v1.1.18: v2 默认流程写 events store, items (v1 文章级) 恒空 — 系统状态改显示 events
const { events: intelEvents } = useIntel()
const { insights: weeklyInsights } = useWeekly()
const { llmPricing } = useInfra()

const intelCount = computed(() => intelEvents.value.length)
const weeklyCount = computed(() => weeklyInsights.value.length)
const llmPricingCount = computed(() => llmPricing.value.length)
</script>

<template>
  <section
    class="home-view space-y-8 py-10"
    data-test="home-view"
  >
    <header class="space-y-3">
      <h1 class="text-4xl font-bold text-gray-900 dark:text-gray-100">
        🧠 AI Hub
      </h1>
      <p class="text-lg text-gray-600 dark:text-gray-400">
        精选 AI 行业情报, 每天 1 条 Top Pick
      </p>
      <p class="max-w-2xl text-sm text-gray-500 dark:text-gray-400">
        AI 认知更新系统 (Cognitive OS for AI) ——
        帮你理解 AI 正在发生什么变化、哪些变化重要、该关注什么、该做什么。
      </p>
    </header>

    <section
      class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
      data-test="entry-cards"
    >
      <RouterLink
        to="/brief"
        class="rounded-lg border border-gray-200 bg-white p-4 transition hover:border-blue-400 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
        data-test="cta-brief"
      >
        <div class="text-2xl">
          ⭐
        </div>
        <h2 class="mt-2 text-base font-semibold text-gray-900 dark:text-gray-100">
          Today's Pick
        </h2>
        <p class="mt-1 text-xs text-gray-600 dark:text-gray-400">
          今天最重要的一件事, 5 分钟看完
        </p>
      </RouterLink>

      <RouterLink
        to="/weekly"
        class="rounded-lg border border-gray-200 bg-white p-4 transition hover:border-blue-400 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
        data-test="cta-weekly"
      >
        <div class="text-2xl">
          📊
        </div>
        <h2 class="mt-2 text-base font-semibold text-gray-900 dark:text-gray-100">
          Weekly Insight
        </h2>
        <p class="mt-1 text-xs text-gray-600 dark:text-gray-400">
          本周趋势与洞察
        </p>
      </RouterLink>

      <RouterLink
        to="/infra"
        class="rounded-lg border border-gray-200 bg-white p-4 transition hover:border-blue-400 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
        data-test="cta-infra"
      >
        <div class="text-2xl">
          💸
        </div>
        <h2 class="mt-2 text-base font-semibold text-gray-900 dark:text-gray-100">
          Infra Watch
        </h2>
        <p class="mt-1 text-xs text-gray-600 dark:text-gray-400">
          API 价格与配额监控
        </p>
      </RouterLink>

      <RouterLink
        to="/settings"
        class="rounded-lg border border-gray-200 bg-white p-4 transition hover:border-blue-400 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
        data-test="cta-settings"
      >
        <div class="text-2xl">
          ⚙️
        </div>
        <h2 class="mt-2 text-base font-semibold text-gray-900 dark:text-gray-100">
          设置
        </h2>
        <p class="mt-1 text-xs text-gray-600 dark:text-gray-400">
          主题 / 抓取 / 数据源
        </p>
      </RouterLink>
    </section>

    <section
      class="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800"
      data-test="system-status"
    >
      <h2 class="mb-3 text-sm font-semibold text-gray-700 dark:text-gray-300">
        系统状态
      </h2>
      <div class="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
        <div>
          <div class="text-gray-500 dark:text-gray-400">
            Today's Pick
          </div>
          <div class="mt-1 font-mono text-lg text-gray-900 dark:text-gray-100">
            {{ intelCount }}
            <span class="text-xs text-gray-500">条</span>
          </div>
          <div
            v-if="intelCount === 0"
            class="mt-1 text-gray-400"
          >
            今日尚未抓取
          </div>
        </div>
        <div>
          <div class="text-gray-500 dark:text-gray-400">
            Weekly Insight
          </div>
          <div class="mt-1 font-mono text-lg text-gray-900 dark:text-gray-100">
            {{ weeklyCount }}
            <span class="text-xs text-gray-500">篇</span>
          </div>
          <div
            v-if="weeklyCount === 0"
            class="mt-1 text-gray-400"
          >
            尚未生成
          </div>
        </div>
        <div>
          <div class="text-gray-500 dark:text-gray-400">
            LLM 抓取价格
          </div>
          <div class="mt-1 font-mono text-lg text-gray-900 dark:text-gray-100">
            {{ llmPricingCount }}
            <span class="text-xs text-gray-500">条</span>
          </div>
          <div
            v-if="llmPricingCount === 0"
            class="mt-1 text-gray-400"
          >
            进入 Infra 抓取
          </div>
        </div>
      </div>
    </section>

    <footer class="border-t border-gray-200 pt-4 text-center text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
      v0.1 · M0-M9 全部 done ·
      <RouterLink
        to="/about"
        class="ml-1 hover:underline"
      >
        关于本项目
      </RouterLink>
    </footer>
  </section>
</template>
