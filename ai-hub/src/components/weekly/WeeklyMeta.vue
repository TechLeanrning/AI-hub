<script setup lang="ts">
// src/components/weekly/WeeklyMeta.vue
// 周报元信息 (itemCount + byCategory + topItems)
// PRD §4.4 + M6-ui-weekly §4.3

import type { WeeklyInsight } from '@/types/intel'

export interface WeeklyMetaProps {
  meta: WeeklyInsight['meta']
}

defineProps<WeeklyMetaProps>()

const formatCount = (n: number): string => n.toString()
</script>

<template>
  <div
    class="weekly-meta space-y-3 text-sm text-gray-600 dark:text-gray-400"
    data-test="weekly-meta"
  >
    <div class="flex flex-wrap gap-4">
      <span class="rounded-full bg-gray-100 px-3 py-1 text-xs dark:bg-gray-700">
        共 {{ formatCount(meta.itemCount) }} 条情报
      </span>
      <span
        v-for="(_, cat) in meta.byCategory"
        :key="cat"
        class="rounded-full bg-gray-100 px-3 py-1 text-xs dark:bg-gray-700"
      >
        {{ cat }}: {{ formatCount(meta.byCategory[cat]) }}
      </span>
    </div>

    <div v-if="meta.topItems.length > 0">
      <h4 class="mb-1 font-semibold text-gray-800 dark:text-gray-200">
        Top {{ meta.topItems.length }}
      </h4>
      <ul class="list-disc space-y-0.5 pl-5 text-xs">
        <li
          v-for="(item, i) in meta.topItems"
          :key="item.id ?? i"
        >
          <a
            :href="item.url"
            target="_blank"
            rel="noopener noreferrer"
            class="text-blue-600 hover:underline dark:text-blue-400"
          >
            {{ item.title }}
          </a>
        </li>
      </ul>
    </div>
  </div>
</template>
