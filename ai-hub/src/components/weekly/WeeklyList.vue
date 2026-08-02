<script setup lang="ts">
// src/components/weekly/WeeklyList.vue
// 倒序周报列表 + "生成本周" 按钮
// PRD §4.4 + M6-ui-weekly §3

import type { WeeklyInsight } from '@/types/intel'
import WeeklyCard from './WeeklyCard.vue'
import { useAuthStore } from '@/stores/auth.store'

export interface WeeklyListProps {
  insights: WeeklyInsight[]
  loading: boolean
}

defineProps<WeeklyListProps>()

const emit = defineEmits<{
  (e: 'generate'): void
  (e: 'open', id: string): void
}>()

// v1.1.41: 仅管理员登录后显示 "生成本周" 按钮
const auth = useAuthStore()
</script>

<template>
  <section
    class="weekly-list space-y-4"
    data-test="weekly-list"
  >
    <header class="flex items-center justify-between">
      <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
        📊 Weekly Insight
      </h2>
      <button
        v-if="auth.isLoggedIn"
        type="button"
        :disabled="loading"
        :class="[
          'rounded px-3 py-1.5 text-sm font-medium transition',
          loading
            ? 'cursor-not-allowed bg-gray-300 text-gray-500 dark:bg-gray-700'
            : 'bg-purple-500 text-white hover:bg-purple-600'
        ]"
        data-test="generate-button"
        @click="emit('generate')"
      >
        <span v-if="loading">生成中…</span>
        <span v-else>🪄 生成本周</span>
      </button>
    </header>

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
      v-else-if="insights.length === 0"
      class="rounded-lg border border-dashed border-gray-300 py-12 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      data-test="empty"
    >
      暂无周报, 点上方"生成本周"
    </div>

    <div
      v-else
      class="space-y-3"
      data-test="items"
    >
      <WeeklyCard
        v-for="insight in insights"
        :key="insight.id"
        :insight="insight"
        :show-meta="true"
        @open="(id: string) => emit('open', id)"
      />
    </div>
  </section>
</template>
