<script setup lang="ts">
// src/components/infra/PricingTimeline.vue
// 现行价格快照时间线 (Infra Watch, 单列表 + vendor chip, 无 tab)
// M7-ui-infra §4.3 (自写 div+width% 而非 SVG, 跟 M6 CategoryBreakdown 同款偷懒风格)
//
// 数据: PricingRecord[] (由 M9 InfraView 传 [...arkPricing, ...minimaxPricing])
// 排序: 按 changedAt 倒序 (组件内兜底, store 没保证)
// 兜底: outputPrice 全 0 时 max=1 防止除零

import { computed } from 'vue'
import type { PricingRecord } from '@/types/source'
import { getVendorColor } from '@/lib/utils/vendorColor'

export interface PricingTimelineProps {
  records: PricingRecord[]
}

const props = defineProps<PricingTimelineProps>()

const sorted = computed<PricingRecord[]>(() => {
  if (props.records.length === 0) return []
  return [...props.records].sort((a, b) =>
    b.changedAt.localeCompare(a.changedAt)
  )
})

const maxPrice = computed(() => {
  const prices = sorted.value
    .map((r) => r.outputPrice ?? 0)
    .filter((p) => p > 0)
  if (prices.length === 0) return 1
  return Math.max(...prices, 1)
})
</script>

<template>
  <div
    class="pricing-timeline rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    data-test="pricing-timeline"
  >
    <header class="mb-3 flex items-center justify-between">
      <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
        当前价格快照
      </h3>
      <span class="text-xs text-gray-500 dark:text-gray-400">
        {{ sorted.length }} 条
      </span>
    </header>

    <p
      v-if="sorted.length === 0"
      class="text-sm text-gray-500 dark:text-gray-400"
      data-test="pricing-timeline-empty"
    >
      暂无价格记录
    </p>

    <ul
      v-else
      class="space-y-2"
    >
      <li
        v-for="r in sorted"
        :key="`${r.vendor}:${r.model}`"
        class="flex items-center gap-3 text-sm"
        :data-vendor="r.vendor"
      >
        <span
          :class="['min-w-[80px]', 'rounded', 'px-1.5', 'py-0.5', 'text-center', 'text-xs', getVendorColor(r.vendor).bg, getVendorColor(r.vendor).text]"
        >
          {{ getVendorColor(r.vendor).label }}
        </span>
        <span class="min-w-[140px] truncate text-gray-800 dark:text-gray-200">
          {{ r.model }}
        </span>
        <span class="min-w-[100px] font-mono text-gray-600 dark:text-gray-400">
          {{ r.outputPrice !== undefined ? `¥${r.outputPrice}/千` : '-' }}
        </span>
        <div class="flex-1 overflow-hidden rounded bg-gray-100 dark:bg-gray-700">
          <div
            class="h-2 rounded bg-blue-500"
            :style="{
              width: `${r.outputPrice !== undefined && r.outputPrice > 0 ? Math.min(100, (r.outputPrice / maxPrice) * 100) : 0}%`
            }"
          />
        </div>
      </li>
    </ul>
  </div>
</template>
