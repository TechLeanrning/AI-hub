<script setup lang="ts">
// src/components/intel/ScoreIndicator.vue
// 分数可视化 (1-10), 圆点 + 数字
// PRD §4.3 + M5-ui-intel §3

import { computed } from 'vue'

export interface ScoreIndicatorProps {
  score: number
  size?: 'sm' | 'md' | 'lg'
}

const props = withDefaults(defineProps<ScoreIndicatorProps>(), { size: 'md' })

const SIZE_CLASS = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-base'
} as const

// 颜色: >= 8 红 (重要), >= 6 橙 (中等), < 6 灰 (普通)
const colorClass = computed(() => {
  if (props.score >= 8) return 'text-red-600 dark:text-red-400'
  if (props.score >= 6) return 'text-orange-600 dark:text-orange-400'
  return 'text-gray-500 dark:text-gray-400'
})

// ★ 评分: score / 2, clamp 到 0-5
const stars = computed(() => Math.max(0, Math.min(5, Math.round(props.score / 2))))
const displayStars = computed(() => '★'.repeat(stars.value) + '☆'.repeat(5 - stars.value))
</script>

<template>
  <span
    :class="[colorClass, SIZE_CLASS[size], 'inline-flex items-center gap-1']"
    :title="`评分 ${score.toFixed(1)} / 10`"
  >
    <span>{{ displayStars }}</span>
    <span class="font-mono">{{ score.toFixed(1) }}</span>
  </span>
</template>
