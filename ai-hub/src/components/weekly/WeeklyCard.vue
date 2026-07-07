<script setup lang="ts">
// src/components/weekly/WeeklyCard.vue
// 单篇周报卡 (WeeklyList 用)
// PRD §4.4 + M6-ui-weekly §3

import type { WeeklyInsight } from '@/types/intel'
import WeeklyMeta from './WeeklyMeta.vue'

export interface WeeklyCardProps {
  insight: WeeklyInsight
  showMeta?: boolean
}

const props = withDefaults(defineProps<WeeklyCardProps>(), { showMeta: false })

const emit = defineEmits<{
  (e: 'open', id: string): void
}>()

const weekRangeText = (s: string, e: string) => `${s} ~ ${e}`

const previewLength = 120
const preview = (md: string) => {
  if (md.length <= previewLength) return md
  return md.slice(0, previewLength) + '…'
}
</script>

<template>
  <article
    class="weekly-card cursor-pointer rounded-lg border border-gray-200 bg-white p-4 transition hover:border-purple-300 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
    data-test="weekly-card"
    @click="emit('open', props.insight.id)"
  >
    <header class="mb-2 flex items-center justify-between">
      <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">
        📅 {{ weekRangeText(props.insight.weekStart, props.insight.weekEnd) }}
      </h3>
      <span class="text-xs text-gray-500 dark:text-gray-400">
        {{ props.insight.meta.itemCount }} 条情报
      </span>
    </header>

    <p class="line-clamp-3 text-sm text-gray-700 dark:text-gray-300">
      {{ preview(props.insight.markdown) }}
    </p>

    <div
      v-if="showMeta"
      class="mt-3 border-t border-gray-200 pt-3 dark:border-gray-700"
    >
      <WeeklyMeta :meta="props.insight.meta" />
    </div>
  </article>
</template>
