<script setup lang="ts">
// src/components/intel/IntelList.vue
// Daily Brief 列表 (核心, 装配 IntelCard + RefreshButton + FilterBar + QueueStatusPanel)
// PRD §4.4 + M5-ui-intel §4.3 + 圣经 §B.4 (5 分钟仪式: Top 10 + 展开全部)

import { ref, computed } from 'vue'
import type { IntelItem, IntelCategory } from '@/types/intel'
import type { QueueStats } from '@/lib/storage-queue'
import IntelCard from './IntelCard.vue'
import RefreshButton from './RefreshButton.vue'
import FilterBar from './FilterBar.vue'
import QueueStatusPanel from './QueueStatusPanel.vue'

export interface IntelListProps {
  items: IntelItem[]
  loading: boolean
  emptyMessage?: string
  showFilter?: boolean
  queueStats?: QueueStats
}

const props = withDefaults(defineProps<IntelListProps>(), {
  emptyMessage: '暂无数据, 点上方"抓取最新"试试',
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

// v1.1.1: 分数门槛过滤 (圣经 §B.4 体验: 5 分以下不展示, 避免低质内容稀释 Top 10)
// - effectiveScore = user_score_override ?? score (与卡片显示分数一致)
// - 阈值常量, 后续若要调整可改成 prop 或 config
const SCORE_THRESHOLD = 5

function effectiveScore(i: IntelItem): number {
  return i.user_score_override ?? i.score
}

const aboveThreshold = computed(() =>
  props.items.filter((i) => effectiveScore(i) >= SCORE_THRESHOLD)
)

// 过滤
const filtered = computed(() => {
  if (selectedCategory.value === 'all') return aboveThreshold.value
  return aboveThreshold.value.filter((i) => i.category === selectedCategory.value)
})

// 排序 (按 user_score_override ?? score 倒序)
const sorted = computed(() => {
  return [...filtered.value].sort((a, b) => effectiveScore(b) - effectiveScore(a))
})

// Top 10 (圣经 §B.4 硬约束)
const top = computed(() => sorted.value.slice(0, TOP_N))
const displayed = computed(() => (showAll.value ? sorted.value : top.value))
const hiddenCount = computed(() => Math.max(0, sorted.value.length - TOP_N))
</script>

<template>
  <section
    class="intel-list space-y-4"
    data-test="intel-list"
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
      data-test="items"
    >
      <IntelCard
        v-for="item in displayed"
        :key="item.id"
        :item="item"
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

    <div
      v-if="!loading && queueStats.pending > 0"
      class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200"
    >
      队列中还有 {{ queueStats.pending }} 条待解析。
      <button
        type="button"
        class="ml-2 underline hover:no-underline"
        @click="emit('classify-pending')"
      >
        立即补处理
      </button>
    </div>
  </section>
</template>
