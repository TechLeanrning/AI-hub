<script setup lang="ts">
// src/components/infra/QuotaCard.vue
// 配额卡 (Infra Watch, 同时供 Ark + Minimax)
// PRD v1.5 §9.5 配额预警 + M7-ui-infra §4.2
//
// 4 状态: 未配置 (total<=0) / 正常 (剩余>warning) / 警告 (临界<=warning>critical) / 严重 (剩余<=critical)
// 阈值: warningThreshold=0.2 (剩 20%), criticalThreshold=0.1 (剩 10%) — PRD §9.4

import { computed } from 'vue'
import { getVendorLabel } from '@/lib/utils/vendorColor'

export interface QuotaCardProps {
  provider: 'ark' | 'minimax'
  used: number
  total: number
  resetAt?: string
  warningThreshold?: number
  criticalThreshold?: number
}

const props = withDefaults(defineProps<QuotaCardProps>(), {
  warningThreshold: 0.2,
  criticalThreshold: 0.1,
  resetAt: undefined
})

const isUnconfigured = computed(() => props.total <= 0)

const percentUsed = computed(() => {
  if (isUnconfigured.value) return 0
  return (props.used / props.total) * 100
})

const remainingFraction = computed(() => {
  if (isUnconfigured.value) return 1
  return 1 - percentUsed.value / 100
})

const isCritical = computed(() => !isUnconfigured.value && remainingFraction.value <= props.criticalThreshold)
const isWarning = computed(() =>
  !isUnconfigured.value && !isCritical.value && remainingFraction.value <= props.warningThreshold
)

const cardClass = computed(() => {
  if (isUnconfigured.value) return 'border-gray-300 bg-gray-50 dark:border-gray-600 dark:bg-gray-800'
  if (isCritical.value) return 'border-red-500 bg-red-50 dark:border-red-900/30'
  if (isWarning.value) return 'border-yellow-500 bg-yellow-50 dark:border-yellow-900/30'
  return 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'
})

const barClass = computed(() => {
  if (isUnconfigured.value) return 'bg-gray-300'
  if (isCritical.value) return 'bg-red-500'
  if (isWarning.value) return 'bg-yellow-500'
  return 'bg-blue-500'
})

const badgeClass = computed(() => {
  if (isUnconfigured.value) return 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
  if (isCritical.value) return 'bg-red-200 text-red-900 dark:bg-red-900/40 dark:text-red-200'
  if (isWarning.value) return 'bg-yellow-200 text-yellow-900 dark:bg-yellow-900/40 dark:text-yellow-200'
  return 'bg-green-200 text-green-900 dark:bg-green-900/40 dark:text-green-200'
})

const statusLabel = computed(() => {
  if (isUnconfigured.value) return '未配置'
  if (isCritical.value) return '严重'
  if (isWarning.value) return '警告'
  return '正常'
})

const providerLabel = computed(() => getVendorLabel(props.provider))

const resetAtLabel = computed(() => {
  if (!props.resetAt) return ''
  // native Date API (跟 M5 IntelCard formatRelative 一致)
  const d = new Date(props.resetAt)
  if (Number.isNaN(d.getTime())) return ''
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mm}-${dd}`
})
</script>

<template>
  <article
    :class="['quota-card', 'rounded-lg', 'border', 'p-4', cardClass]"
    data-test="quota-card"
  >
    <header class="mb-2 flex items-center justify-between">
      <h3 class="font-semibold text-gray-900 dark:text-gray-100">
        {{ providerLabel }}
      </h3>
      <span
        :class="['rounded', 'px-2', 'py-0.5', 'text-xs', badgeClass]"
        :data-status="statusLabel"
      >
        {{ statusLabel }}
      </span>
    </header>

    <template v-if="isUnconfigured">
      <p class="text-sm text-gray-600 dark:text-gray-400">
        未配置总额 — 无法显示用量进度
      </p>
    </template>

    <template v-else>
      <div class="mb-2">
        <div class="font-mono text-2xl text-gray-900 dark:text-gray-100">
          {{ used.toLocaleString() }} / {{ total.toLocaleString() }}
        </div>
        <div class="text-xs text-gray-500 dark:text-gray-400">
          {{ percentUsed.toFixed(1) }}% 使用
          <span v-if="resetAtLabel"> · {{ resetAtLabel }} 重置</span>
        </div>
      </div>

      <div
        class="h-2 overflow-hidden rounded bg-gray-200 dark:bg-gray-700"
        data-test="quota-bar"
      >
        <div
          :class="['h-2', 'rounded', barClass]"
          :style="{ width: `${percentUsed}%` }"
        />
      </div>

      <p
        v-if="isWarning"
        class="mt-2 text-xs text-yellow-700 dark:text-yellow-300"
      >
        ⚠️ 剩余不足 {{ ((1 - warningThreshold) * 100).toFixed(0) }}%，建议减少调用
      </p>
      <p
        v-if="isCritical"
        class="mt-2 text-xs text-red-700 dark:text-red-300"
      >
        🚨 剩余不足 {{ ((1 - criticalThreshold) * 100).toFixed(0) }}%，已降级为只缓存不解析
      </p>
    </template>
  </article>
</template>
