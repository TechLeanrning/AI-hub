<script setup lang="ts">
// src/components/intel/QueueStatusPanel.vue
// 待解析队列状态展示 (Settings 页面 + Daily Brief 头部)
// PRD §4.1.4 + M5-ui-intel §3

import type { QueueStats } from '@/lib/storage-queue'

export interface QueueStatusPanelProps {
  stats: QueueStats
}

const props = defineProps<QueueStatusPanelProps>()

const totalText = props.stats.total
</script>

<template>
  <div
    v-if="totalText > 0"
    class="queue-status-panel flex items-center gap-3 text-xs text-gray-600 dark:text-gray-400"
    data-test="queue-status"
  >
    <span
      v-if="stats.pending > 0"
      class="rounded bg-blue-100 px-2 py-0.5 text-blue-900 dark:bg-blue-900/40 dark:text-blue-200"
    >
      待解析 {{ stats.pending }}
    </span>
    <span
      v-if="stats.processing > 0"
      class="rounded bg-yellow-100 px-2 py-0.5 text-yellow-900 dark:bg-yellow-900/40 dark:text-yellow-200"
    >
      处理中 {{ stats.processing }}
    </span>
    <span
      v-if="stats.done > 0"
      class="rounded bg-green-100 px-2 py-0.5 text-green-900 dark:bg-green-900/40 dark:text-green-200"
    >
      完成 {{ stats.done }}
    </span>
    <span
      v-if="stats.failed > 0"
      class="rounded bg-red-100 px-2 py-0.5 text-red-900 dark:bg-red-900/40 dark:text-red-200"
    >
      失败 {{ stats.failed }}
    </span>
  </div>
</template>
