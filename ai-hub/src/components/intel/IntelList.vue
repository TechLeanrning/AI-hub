<script setup lang="ts">
// src/components/intel/IntelList.vue
// Daily Brief 列表 (核心, 装配 IntelCard + RefreshButton + FilterBar + QueueStatusPanel)
// PRD §4.4 + M5-ui-intel §4.3 + 圣经 §B.4 (5 分钟仪式)
// v1.1.14 回归 Today's Pick Top 1 (用户 2026-08-01 拍板, 与 EventList 同约束):
//   - 显示今日 (本地 0:00 起) 最高分 1 条, 永远显示, score < 6 降级灰徽章
//   - v1 legacy 模式 (?legacy=classify) 用, 默认 v2 走 EventList

import { ref, computed } from 'vue'
import type { IntelItem, IntelCategory } from '@/types/intel'
import type { QueueStats } from '@/lib/storage-queue'
import IntelCard from './IntelCard.vue'
import RefreshButton from './RefreshButton.vue'
import FilterBar from './FilterBar.vue'
import QueueStatusPanel from './QueueStatusPanel.vue'
import { useAuthStore } from '@/stores/auth.store'

export interface IntelListProps {
  items: IntelItem[]
  loading: boolean
  emptyMessage?: string
  showFilter?: boolean
  queueStats?: QueueStats
  /** v1.1.18: 低优先级徽章阈值 (Settings 重要性阈值传入, 默认 6) */
  lowPriorityThreshold?: number
}

const props = withDefaults(defineProps<IntelListProps>(), {
  emptyMessage: '今日暂无 AI 情报, 点上方"抓取最新"试试',
  showFilter: true,
  queueStats: () => ({ pending: 0, processing: 0, done: 0, failed: 0, total: 0 }),
  lowPriorityThreshold: 6
})

const emit = defineEmits<{
  (e: 'fetch'): void
  (e: 'item-click', id: string): void
  (e: 'classify-pending'): void
}>()

// v1.1.41: 仅管理员登录后显示刷新相关操作 (RefreshButton 内部也 gating, 这里管"立即补处理")
const auth = useAuthStore()

// v1.1.14: FilterBar 保留 (装饰性, Top 1 不可过滤, 07-10 D 决策留待 view-all 模式)
const selectedCategory = ref<IntelCategory | 'all'>('all')

// v1.1.14: "今天" = 本地时区今日 0:00 起 (D1 决策, 07-10 session §3.1)
function startOfToday(): string {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

function effectiveScore(i: IntelItem): number {
  return i.user_score_override ?? i.score
}

// 今日情报 (按 ai_processed_at, "今天被打分" 才算 Today's Pick 候选)
const todayItems = computed(() => {
  const start = startOfToday()
  return props.items.filter((i) => i.ai_processed_at >= start)
})

// Today's Pick = 今日最高分 1 条 (D2 决策, 排序前端保底)
const dailyPick = computed<IntelItem | null>(() => {
  const sorted = [...todayItems.value].sort((a, b) => effectiveScore(b) - effectiveScore(a))
  return sorted[0] ?? null
})

// score < threshold → 低优先级降级显示 (永远显示, 不丢弃, D3 决策)
// v1.1.18: 阈值来自 Settings 重要性阈值 (config.importanceThreshold), 默认 6
const lowPriority = computed(() => {
  const pick = dailyPick.value
  return pick ? effectiveScore(pick) < props.lowPriorityThreshold : false
})

// v1.1.43: 局部刷新 — 已有数据时 loading 不再整页骨架, 保留列表 + 顶部小提示 (与 EventList 同款)
// - isRefreshing: items 非空 + loading → 显示局部刷新提示而非骨架
// - showSkeleton: 无数据 + loading → 维持原骨架屏 (没有旧数据可保留)
const hasContent = computed(() => props.items.length > 0)
const isRefreshing = computed(() => props.loading && hasContent.value)
const showSkeleton = computed(() => props.loading && !hasContent.value)
</script>

<template>
  <section
    class="intel-list space-y-4"
    data-test="intel-list"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
        ⭐ Today's Pick
      </h2>
      <div class="flex items-center gap-2">
        <QueueStatusPanel :stats="queueStats" />
        <RefreshButton
          :loading="loading"
          @click="emit('fetch')"
        />
      </div>
    </header>

    <div v-if="showFilter">
      <FilterBar v-model="selectedCategory" />
    </div>

    <div
      v-if="showSkeleton"
      class="space-y-2"
      data-test="loading"
    >
      <div
        v-for="i in 1"
        :key="i"
        class="h-24 animate-pulse rounded-lg border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800"
      />
    </div>

    <div
      v-else-if="!dailyPick && !isRefreshing"
      class="rounded-lg border border-dashed border-gray-300 py-12 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      data-test="empty"
    >
      {{ emptyMessage }}
    </div>

    <div
      v-else
      class="space-y-3"
      data-test="items"
    >
      <div
        v-if="isRefreshing"
        class="inline-flex items-center gap-1.5 rounded bg-blue-50 px-2 py-1 text-xs font-medium text-blue-900 dark:bg-blue-900/20 dark:text-blue-200"
        role="status"
        aria-live="polite"
        data-test="refreshing-badge"
      >
        <span
          class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-blue-500 border-t-transparent dark:border-blue-300 dark:border-t-transparent"
          aria-hidden="true"
        />
        <span>刷新中…</span>
      </div>

      <IntelCard
        v-if="dailyPick"
        :item="dailyPick"
        :low-priority="lowPriority"
        :show-actions="true"
        @open-detail="(id: string) => emit('item-click', id)"
      />
    </div>

    <div
      v-if="!loading && queueStats.pending > 0"
      class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200"
    >
      队列中还有 {{ queueStats.pending }} 条待解析。
      <button
        v-if="auth.isLoggedIn"
        type="button"
        class="ml-2 underline hover:no-underline"
        @click="emit('classify-pending')"
      >
        立即补处理
      </button>
    </div>
  </section>
</template>
