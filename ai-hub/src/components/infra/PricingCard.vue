<script setup lang="ts">
// src/components/infra/PricingCard.vue
// 单模型价格卡 (Infra Watch pricing grid)
// M7-ui-infra §4.1 + PRD v1.5 §4.4 L2 pricing
//
// 字段: inputPrice / outputPrice / contextWindow / vendor / changedAt
// 派生: delta (previous 存在时算 input/output 涨跌幅百分比)
// 兜底: prev.inputPrice=0 时不显示 delta (除零); record 字段 undefined 显示 '-'

import { computed } from 'vue'
import type { PricingRecord } from '@/types/source'
import { getVendorColor } from '@/lib/utils/vendorColor'

export interface PricingCardProps {
  record: PricingRecord
  previous?: PricingRecord
  showDelta?: boolean
}

const props = withDefaults(defineProps<PricingCardProps>(), { showDelta: true, previous: undefined })

const vendor = computed(() => getVendorColor(props.record.vendor))

interface Delta {
  input?: number
  output?: number
}

const delta = computed((): Delta | null => {
  if (!props.showDelta || !props.previous) return null
  const prev = props.previous

  const inD = (props.record.inputPrice !== undefined && prev.inputPrice !== undefined && prev.inputPrice > 0)
    ? (props.record.inputPrice - prev.inputPrice) / prev.inputPrice
    : undefined

  const outD = (props.record.outputPrice !== undefined && prev.outputPrice !== undefined && prev.outputPrice > 0)
    ? (props.record.outputPrice - prev.outputPrice) / prev.outputPrice
    : undefined

  if (inD === undefined && outD === undefined) return null
  return { input: inD, output: outD }
})

function formatPrice(value?: number): string {
  if (value === undefined) return '-'
  return `¥${value}/千tokens`
}

function formatContext(ctx?: number): string {
  if (ctx === undefined || ctx === 0) return '-'
  return ctx >= 1000 ? `${(ctx / 1000).toFixed(1)}K` : String(ctx)
}

function formatDelta(value?: number): { text: string; cls: string } {
  if (value === undefined) return { text: '', cls: '' }
  // 0 delta = 无变化, 不显示 (避免 ↑0.0% / ↓0.0% 视觉噪声)
  if (value === 0) return { text: '', cls: '' }
  const pct = Math.abs(value * 100).toFixed(1)
  const up = value > 0
  return { text: `${up ? '↑' : '↓'} ${pct}%`, cls: up ? 'text-red-500' : 'text-green-500' }
}

function formatRelative(iso: string): string {
  const d = new Date(iso).getTime()
  if (Number.isNaN(d)) return '-'
  const now = Date.now()
  const diff = now - d
  const sec = Math.floor(diff / 1000)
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

const inputDeltaInfo = computed(() => formatDelta(delta.value?.input))
const outputDeltaInfo = computed(() => formatDelta(delta.value?.output))

const relativeTime = computed(() => formatRelative(props.record.changedAt))
</script>

<template>
  <article
    class="pricing-card rounded-lg border border-gray-200 bg-white p-4 transition hover:border-blue-300 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
    data-test="pricing-card"
  >
    <header class="mb-3 flex items-center justify-between">
      <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">
        {{ record.model }}
      </h3>
      <span
        :class="['rounded', 'px-2', 'py-0.5', 'text-xs', vendor.bg, vendor.text]"
        :data-vendor="record.vendor"
      >
        {{ vendor.label }}
      </span>
    </header>

    <dl class="grid grid-cols-2 gap-2 text-sm">
      <div>
        <dt class="text-xs text-gray-500 dark:text-gray-400">
          输入
        </dt>
        <dd class="font-mono text-gray-900 dark:text-gray-100">
          {{ formatPrice(record.inputPrice) }}
          <span
            v-if="inputDeltaInfo.text"
            :class="['ml-1', 'text-xs', inputDeltaInfo.cls]"
          >
            {{ inputDeltaInfo.text }}
          </span>
        </dd>
      </div>
      <div>
        <dt class="text-xs text-gray-500 dark:text-gray-400">
          输出
        </dt>
        <dd class="font-mono text-gray-900 dark:text-gray-100">
          {{ formatPrice(record.outputPrice) }}
          <span
            v-if="outputDeltaInfo.text"
            :class="['ml-1', 'text-xs', outputDeltaInfo.cls]"
          >
            {{ outputDeltaInfo.text }}
          </span>
        </dd>
      </div>
    </dl>

    <footer class="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
      上下文: {{ formatContext(record.contextWindow) }} · 更新于 {{ relativeTime }}
    </footer>
  </article>
</template>
