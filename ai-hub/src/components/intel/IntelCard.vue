<script setup lang="ts">
// src/components/intel/IntelCard.vue
// 单条情报卡 (Daily Brief Top 10 用)
// PRD §4.4 + M5-ui-intel §4.2

import { computed } from 'vue'
import type { IntelItem } from '@/types/intel'
import CategoryBadge from './CategoryBadge.vue'
import ScoreIndicator from './ScoreIndicator.vue'

export interface IntelCardProps {
  item: IntelItem
  expanded?: boolean
  showActions?: boolean
  /** v1.1.14: true → 顶部灰色"低优先级"徽章 + 卡片透明度 75% (Today's Pick score < 6 降级显示) */
  lowPriority?: boolean
}

const props = withDefaults(defineProps<IntelCardProps>(), { expanded: false, showActions: false, lowPriority: false })

const emit = defineEmits<{
  (e: 'open-detail', id: string): void
  (e: 'score-override', value: number): void
}>()

const displayScore = computed(() => props.item.user_score_override ?? props.item.score)

const publishedAtRelative = computed(() => formatRelative(props.item.published_at))

const impactAreaText = computed(() => {
  const area = props.item.impact_area
  if (area.length === 0) return ''
  return area.map((a) => {
    const map: Record<string, string> = { model: '模型', tool: '工具', cost: '成本', ecosystem: '生态' }
    return map[a] ?? a
  }).join(' · ')
})

function formatRelative(iso: string): string {
  const d = new Date(iso).getTime()
  const now = Date.now()
  const diffMs = now - d
  const sec = Math.floor(diffMs / 1000)
  if (sec < 60) return `${sec} 秒前`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day} 天前`
  const mon = Math.floor(day / 30)
  return `${mon} 个月前`
}
</script>

<template>
  <article
    class="intel-card cursor-pointer rounded-lg border border-gray-200 bg-white p-4 transition hover:border-blue-300 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
    :class="{ 'opacity-75': props.lowPriority }"
    data-test="intel-card"
    @click="emit('open-detail', item.id)"
  >
    <div
      v-if="props.lowPriority"
      class="mb-2 rounded bg-gray-200 px-2 py-1 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-300"
      data-test="low-priority"
    >
      低优先级 · 今日最高分 {{ displayScore.toFixed(1) }}
    </div>
    <header class="mb-2 flex items-center gap-2">
      <CategoryBadge
        :category="item.category"
        size="sm"
      />
      <ScoreIndicator
        :score="displayScore"
        size="sm"
      />
      <time class="ml-auto text-xs text-gray-500 dark:text-gray-400">{{ publishedAtRelative }}</time>
    </header>

    <h3 class="mb-1 line-clamp-2 text-base font-semibold text-gray-900 dark:text-gray-100">
      {{ item.title }}
    </h3>

    <p class="line-clamp-2 text-sm text-gray-700 dark:text-gray-300">
      {{ item.summary }}
    </p>

    <div
      v-if="impactAreaText"
      class="mt-2 flex flex-wrap gap-1"
    >
      <span
        v-for="area in impactAreaText.split(' · ')"
        :key="area"
        class="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300"
      >
        {{ area }}
      </span>
    </div>

    <div
      v-if="expanded"
      class="mt-3 border-t border-gray-200 pt-3 text-sm dark:border-gray-700"
    >
      <p class="mb-2 italic text-gray-600 dark:text-gray-400">
        {{ item.why_it_matters }}
      </p>
      <a
        :href="item.url"
        target="_blank"
        rel="noopener noreferrer"
        class="text-xs text-blue-600 hover:underline"
        @click.stop
      >
        原文 ↗
      </a>
    </div>

    <footer
      v-if="showActions"
      class="mt-3 flex items-center gap-2 text-xs"
    >
      <a
        :href="item.url"
        target="_blank"
        rel="noopener noreferrer"
        class="text-blue-600 hover:underline"
        @click.stop
      >
        原文
      </a>
      <span class="text-gray-300">·</span>
      <button
        type="button"
        class="text-gray-600 hover:text-blue-600 dark:text-gray-400"
        @click.stop="emit('open-detail', item.id)"
      >
        详情
      </button>
    </footer>
  </article>
</template>
