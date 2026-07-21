<script setup lang="ts">
// src/components/intel/EventList.vue
// v2 (2026-07-21, proposal §2.5.4): Daily Brief 事件列表 (替代 IntelList 作为默认渲染)
// - 装配 EventCard + RefreshButton + FilterBar + QueueStatusPanel
// - 圣经 §B.4 (5 分钟仪式: Top 10 + 展开全部) - 与 IntelList 同约束
// - final_score 门槛: 5 分以下不展示 (与 IntelList SCORE_THRESHOLD 对齐)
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
}

const props = withDefaults(defineProps<EventListProps>(), {
  emptyMessage: '暂无事件, 点上方"抓取最新"试试',
  showFilter: true,
  queueStats: () => ({ pending: 0, processing: 0, done: 0, failed: 0, total: 0 })
})

const emit = defineEmits<{
  (e: 'fetch'): void
  (e: 'item-click', id: string): void
  (e: 'classify-pending'): void
}>()

const selectedCategory = ref<IntelCategory | 'all'>('all')
const showAll = ref(false)
const TOP_N = 10

// v2: final_score 门槛 (与 IntelList SCORE_THRESHOLD=5 对齐)
const SCORE_THRESHOLD = 5

const aboveThreshold = computed(() =>
  props.events.filter((e) => e.final_score >= SCORE_THRESHOLD)
)

// 过滤
const filtered = computed(() => {
  if (selectedCategory.value === 'all') return aboveThreshold.value
  return aboveThreshold.value.filter((e) => e.category === selectedCategory.value)
})

// 排序 (按 final_score 倒序, event-ranker 已排但前端再保底)
const sorted = computed(() => {
  return [...filtered.value].sort((a, b) => b.final_score - a.final_score)
})

// Top 10 (圣经 §B.4 硬约束)
const top = computed(() => sorted.value.slice(0, TOP_N))
const displayed = computed(() => (showAll.value ? sorted.value : top.value))
const hiddenCount = computed(() => Math.max(0, sorted.value.length - TOP_N))
</script>

<template>
  <section
    class="event-list space-y-4"
    data-test="event-list"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
        📅 Daily Brief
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
      v-if="loading"
      class="space-y-2"
      data-test="loading"
    >
      <div
        v-for="i in 3"
        :key="i"
        class="h-24 animate-pulse rounded-lg border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800"
      />
    </div>

    <div
      v-else-if="displayed.length === 0"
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
      <EventCard
        v-for="event in displayed"
        :key="event.id"
        :event="event"
        :show-actions="true"
        @open-detail="(id: string) => emit('item-click', id)"
      />
    </div>

    <div
      v-if="!showAll && hiddenCount > 0"
      class="text-center"
    >
      <button
        type="button"
        class="rounded px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
        data-test="expand-all"
        @click="showAll = true"
      >
        展开全部 ({{ hiddenCount }} 条)
      </button>
    </div>
  </section>
</template>
