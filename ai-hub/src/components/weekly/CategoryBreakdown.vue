<script setup lang="ts">
// src/components/weekly/CategoryBreakdown.vue
// L0-L4 数量分布条形图 (自写 SVG 条形, 无依赖)
// PRD §4.4 + M6-ui-weekly §4.3

import { computed } from 'vue'
import type { IntelCategory } from '@/types/intel'

export interface CategoryBreakdownProps {
  byCategory: Record<IntelCategory, number>
}

const props = defineProps<CategoryBreakdownProps>()

interface RowData {
  key: IntelCategory
  label: string
  count: number
  barClass: string
  textClass: string
}

const ROWS: Array<{ key: IntelCategory; label: string; barClass: string; textClass: string }> = [
  { key: 'L0', label: 'L0 范式', barClass: 'bg-purple-500', textClass: 'text-purple-700 dark:text-purple-300' },
  { key: 'L1', label: 'L1 工程', barClass: 'bg-blue-500', textClass: 'text-blue-700 dark:text-blue-300' },
  { key: 'L2', label: 'L2 成本', barClass: 'bg-green-500', textClass: 'text-green-700 dark:text-green-300' },
  { key: 'L3', label: 'L3 产品', barClass: 'bg-orange-500', textClass: 'text-orange-700 dark:text-orange-300' },
  { key: 'L4', label: 'L4 趋势', barClass: 'bg-red-500', textClass: 'text-red-700 dark:text-red-300' }
]

const rows = computed<RowData[]>(() =>
  ROWS.map((r) => ({
    ...r,
    count: props.byCategory[r.key] ?? 0
  }))
)

const max = computed(() => Math.max(1, ...rows.value.map((r) => r.count)))
</script>

<template>
  <div
    class="category-breakdown space-y-1"
    data-test="category-breakdown"
  >
    <div
      v-for="row in rows"
      :key="row.key"
      class="flex items-center gap-2 text-xs"
      :data-category="row.key"
    >
      <span
        :class="['w-16 font-medium', row.textClass]"
      >{{ row.label }}</span>
      <div class="h-2 flex-1 rounded bg-gray-200 dark:bg-gray-700">
        <div
          :class="['h-2 rounded transition-all', row.barClass]"
          :style="{ width: `${(row.count / max) * 100}%` }"
        />
      </div>
      <span class="w-8 text-right font-mono text-gray-700 dark:text-gray-300">{{ row.count }}</span>
    </div>
  </div>
</template>
