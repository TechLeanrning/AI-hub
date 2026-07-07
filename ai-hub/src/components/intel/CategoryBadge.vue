<script setup lang="ts">
// src/components/intel/CategoryBadge.vue
// L0-L4 分类徽章, 颜色按 CATEGORY_COLORS
// PRD §3.1 + M5-ui-intel §4.1

import { computed } from 'vue'
import type { IntelCategory } from '@/types/intel'

export interface CategoryBadgeProps {
  category: IntelCategory
  size?: 'sm' | 'md' | 'lg'
}

const props = withDefaults(defineProps<CategoryBadgeProps>(), { size: 'md' })

const CATEGORY_COLORS: Record<IntelCategory, { bg: string; text: string; label: string }> = {
  L0: { bg: 'bg-purple-100 dark:bg-purple-900/40', text: 'text-purple-900 dark:text-purple-200', label: 'L0 范式' },
  L1: { bg: 'bg-blue-100 dark:bg-blue-900/40', text: 'text-blue-900 dark:text-blue-200', label: 'L1 工程' },
  L2: { bg: 'bg-green-100 dark:bg-green-900/40', text: 'text-green-900 dark:text-green-200', label: 'L2 成本' },
  L3: { bg: 'bg-orange-100 dark:bg-orange-900/40', text: 'text-orange-900 dark:text-orange-200', label: 'L3 产品' },
  L4: { bg: 'bg-red-100 dark:bg-red-900/40', text: 'text-red-900 dark:text-red-200', label: 'L4 趋势' }
}

const SIZE_CLASS = {
  sm: 'text-xs px-1.5 py-0.5',
  md: 'text-sm px-2 py-0.5',
  lg: 'text-base px-2.5 py-1'
} as const

const classes = computed(() => {
  const c = CATEGORY_COLORS[props.category]
  return [c.bg, c.text, SIZE_CLASS[props.size], 'rounded font-medium inline-block']
})

const label = computed(() => CATEGORY_COLORS[props.category].label)
</script>

<template>
  <span
    :class="classes"
    :data-category="category"
  >{{ label }}</span>
</template>
