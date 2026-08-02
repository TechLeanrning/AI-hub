<script setup lang="ts">
// src/components/weekly/WeeklyList.vue
// 倒序周报列表 + "生成本周" 按钮
// PRD §4.4 + M6-ui-weekly §3
//
// v1.1.43: 流式生成 — loading 时若收到 streamingText (增量 markdown) 实时渲染,
//   替代纯骨架屏白屏等待 (周报 LLM 生成 30-90s, 边生成边看)

import { computed } from 'vue'
import type { WeeklyInsight } from '@/types/intel'
import WeeklyCard from './WeeklyCard.vue'
import { useAuthStore } from '@/stores/auth.store'
import { renderMarkdown } from '@/lib/utils/markdown'

export interface WeeklyListProps {
  insights: WeeklyInsight[]
  loading: boolean
  /** v1.1.43: 流式生成中的增量 markdown (空字符串 = 未开始/已结束, 显示骨架屏) */
  streamingText?: string
}

const props = withDefaults(defineProps<WeeklyListProps>(), { streamingText: '' })

const emit = defineEmits<{
  (e: 'generate'): void
  (e: 'open', id: string): void
}>()

// v1.1.41: 仅管理员登录后显示 "生成本周" 按钮
const auth = useAuthStore()

/** v1.1.43: 流式 markdown 实时渲染为 HTML (markdown-it html:false 防 XSS) */
const renderedStreaming = computed(() => renderMarkdown(props.streamingText))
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
      <!-- v1.1.43: 流式生成中实时渲染 markdown (有增量文本时替代骨架屏) -->
      <div
        v-if="streamingText"
        class="rounded-lg border border-purple-200 bg-white p-4 dark:border-purple-800 dark:bg-gray-800"
        data-test="streaming-area"
      >
        <div class="mb-2 flex items-center gap-2 text-sm font-medium text-purple-600 dark:text-purple-400">
          <span class="inline-block h-3 w-3 animate-pulse rounded-full bg-purple-500" />
          <span>✍️ 正在生成…</span>
        </div>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div
          class="weekly-prose text-sm text-gray-700 dark:text-gray-300"
          data-test="streaming-markdown"
          v-html="renderedStreaming"
        />
      </div>

      <template v-else>
        <div
          v-for="i in 3"
          :key="i"
          class="h-24 animate-pulse rounded-lg border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800"
        />
      </template>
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
