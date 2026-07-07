<script setup lang="ts">
// src/components/infra/PricingChangeAlert.vue
// 价格变化横幅 (M7: 显示 lastChanges 数量 + 变化摘要 + dismiss)
// M7-ui-infra §4 + PRD v1.5 §9.5

import type { PricingRecord } from '@/types/source'
import { getVendorLabel } from '@/lib/utils/vendorColor'

export interface PricingChangeAlertProps {
  changes: PricingRecord[]
}

const props = defineProps<PricingChangeAlertProps>()

const emit = defineEmits<{
  (e: 'dismiss'): void
}>()

const summary = (list: PricingRecord[]): string => {
  if (list.length === 0) return ''
  const first = list[0]
  if (!first) return ''
  const vendorLabel = getVendorLabel(first.vendor)
  if (list.length === 1) return `${vendorLabel} · ${first.model} 价格变化`
  return `${vendorLabel} 等 ${list.length} 个模型价格变化`
}
</script>

<template>
  <div
    v-if="props.changes.length > 0"
    class="flex items-center justify-between rounded border border-yellow-400 bg-yellow-50 px-4 py-2 text-sm text-yellow-900 dark:border-yellow-600 dark:bg-yellow-900/30 dark:text-yellow-200"
    data-test="pricing-change-alert"
    role="alert"
  >
    <span>
      💸 {{ summary(props.changes) }}
    </span>
    <button
      type="button"
      class="rounded px-2 py-0.5 text-xs hover:bg-yellow-100 dark:hover:bg-yellow-800/40"
      aria-label="关闭提醒"
      @click="emit('dismiss')"
    >
      ✕
    </button>
  </div>
</template>
