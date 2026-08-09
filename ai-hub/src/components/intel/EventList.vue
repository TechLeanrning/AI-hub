<script setup lang="ts">
// src/components/intel/EventList.vue
// v2 (2026-07-21, proposal §2.5.4): Daily Brief 事件列表 (替代 IntelList 作为默认渲染)
// - 装配 EventCard + RefreshButton + FilterBar + QueueStatusPanel
// - 圣经 §B.4 (5 分钟仪式) + v1.1.14 回归 Today's Pick Top 1 (用户 2026-08-01 拍板)
// - v1.1.33: 高于重要性阈值的今日事件全部显示 (用户反馈"只生成了一条"), 无达标兜底 Top 1 灰徽章
// - 显示今日 (本地 0:00 起) final_score 最高 1 个事件, 永远显示, score < 6 降级灰徽章
// - ?legacy=classify 时 BriefView 改用 IntelList, 不渲染本组件

import { ref, computed } from 'vue'
import type { Event } from '@/types/event'
import type { IntelCategory } from '@/types/intel'
import type { QueueStats } from '@/lib/storage-queue'
import EventCard from './EventCard.vue'
import RefreshButton from './RefreshButton.vue'
import FilterBar from './FilterBar.vue'
import QueueStatusPanel from './QueueStatusPanel.vue'

export interface EventListProps {
  events: Event[]
  loading: boolean
  emptyMessage?: string
  showFilter?: boolean
  queueStats?: QueueStats
  /** v1.1.18: 低优先级徽章阈值 (Settings 重要性阈值传入, 默认 6) */
  lowPriorityThreshold?: number
}

const props = withDefaults(defineProps<EventListProps>(), {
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

// v1.1.14: FilterBar 保留 (装饰性, Top 1 不可过滤, 07-10 D 决策留待 view-all 模式)
const selectedCategory = ref<IntelCategory | 'all'>('all')

// v1.1.14: "今天" = 本地时区今日 0:00 起 (D1 决策, 07-10 session §3.1)
function startOfToday(): string {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

// 今日事件 (按 evaluated_at, "今天被评估" 才算 Today's Pick 候选)
const todayEvents = computed(() => {
  const start = startOfToday()
  return props.events.filter((e) => e.evaluated_at >= start)
})

// v1.1.33: Today's Pick 改"高于阈值全显示" (用户反馈 2026-08-01 "只生成了一条")
// - 今日 final_score >= lowPriorityThreshold 的事件全部显示 (按分数降序)
// - 今日无达标事件 → 兜底显示最高 1 条 (灰徽章, 保留原 v1.1.14 空态兜底)
// - 取代旧 D2 决策 (只显示最高 1 条)
const dailyPicks = computed<Event[]>(() => {
  const sorted = [...todayEvents.value].sort((a, b) => b.final_score - a.final_score)
  const above = sorted.filter((e) => e.final_score >= (props.lowPriorityThreshold ?? 6))
  return above.length > 0 ? above : (sorted[0] ? [sorted[0]!] : [])
})

// 单条低优先级判定 (score < threshold → 灰徽章; 仅兜底那条可能触发)
function isLowPriority(e: Event): boolean {
  return e.final_score < (props.lowPriorityThreshold ?? 6)
}

// v1.1.43: 局部刷新 — 已有数据时 loading 不再整页骨架, 保留列表 + 顶部小提示
// (今日缓存已渲染后触发 prefetch 合并 / 手动抓取, loading=true 但 events 非空)
// - hasContent: 内存里已有事件 (无论今日/昨日, 都是可保留的旧数据)
// - isRefreshing: 有数据 + loading → 显示局部刷新提示而非骨架
// - showSkeleton: 无数据 + loading → 维持原骨架屏 (没有旧数据可保留)
const hasContent = computed(() => props.events.length > 0)
const isRefreshing = computed(() => props.loading && hasContent.value)
const showSkeleton = computed(() => props.loading && !hasContent.value)
</script>

<template>
  <section
    class="event-list space-y-4"
    data-test="event-list"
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
      v-else-if="dailyPicks.length === 0 && !isRefreshing"
      class="rounded-lg border border-dashed border-gray-300 py-12 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      data-test="empty"
    >
      {{ emptyMessage }}
    </div>

    <div
      v-else
      class="space-y-3"
      data-test="events"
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

      <EventCard
        v-for="e in dailyPicks"
        :key="e.id"
        :event="e"
        :low-priority="isLowPriority(e)"
        :show-actions="true"
        :show-decision="true"
        @open-detail="(id: string) => emit('item-click', id)"
      />
    </div>
  </section>
</template>
