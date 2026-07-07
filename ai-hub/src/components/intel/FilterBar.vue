<script setup lang="ts">
// src/components/intel/FilterBar.vue
// 分类过滤 (L0-L4 + 全部)
// PRD §3.1 + M5-ui-intel §3

import type { IntelCategory } from '@/types/intel'

export interface FilterBarProps {
  modelValue?: IntelCategory | 'all'
}

const props = withDefaults(defineProps<FilterBarProps>(), { modelValue: 'all' })

const emit = defineEmits<{
  (e: 'update:modelValue', value: IntelCategory | 'all'): void
}>()

const CATEGORIES: Array<{ key: IntelCategory | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'L0', label: 'L0 范式' },
  { key: 'L1', label: 'L1 工程' },
  { key: 'L2', label: 'L2 成本' },
  { key: 'L3', label: 'L3 产品' },
  { key: 'L4', label: 'L4 趋势' }
]

function pick(key: IntelCategory | 'all') {
  emit('update:modelValue', key)
}
</script>

<template>
  <div
    class="filter-bar flex flex-wrap gap-1.5"
    data-test="filter-bar"
  >
    <button
      v-for="cat in CATEGORIES"
      :key="cat.key"
      type="button"
      :class="[
        'rounded-full px-3 py-1 text-xs transition',
        props.modelValue === cat.key
          ? 'bg-blue-500 text-white'
          : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
      ]"
      :data-active="props.modelValue === cat.key"
      :data-category="cat.key"
      @click="pick(cat.key)"
    >
      {{ cat.label }}
    </button>
  </div>
</template>
