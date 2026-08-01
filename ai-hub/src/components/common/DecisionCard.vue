<script setup lang="ts">
// src/components/common/DecisionCard.vue
// v1.1.15 (2026-08-01, proposal 2026-08-01-decision-card.md): 决策卡共享组件 (圣经 §E)
// - 纯展示组件: props 归一化 (调用方各自 map: v2 Event 平铺字段 / v1 IntelItem.decision 嵌套)
// - 复用点: EventCard 展开态 / EventDetailView / InsightDetailView
// - 全部字段 optional: 无内容时不渲染 (IDB 旧数据 / LLM 未输出 兼容)

import { computed } from 'vue'

export interface DecisionCardProps {
  /** 推荐动作 (圣经 §E.2) */
  recommendation?: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
  /** 影响等级 1-5 */
  impactLevel?: number
  /** 3-5 条具体行动 */
  actionItems?: string[]
  /** 1-3 条风险 */
  risks?: string[]
  /** 时间窗口原始值 (today/this_week/this_month/this_quarter/watch) */
  timeframe?: 'today' | 'this_week' | 'this_month' | 'this_quarter' | 'watch'
}

const props = withDefaults(defineProps<DecisionCardProps>(), {
  // vue/require-default-prop: 全 optional 显式给 undefined 默认
  recommendation: undefined,
  impactLevel: undefined,
  actionItems: undefined,
  risks: undefined,
  timeframe: undefined
})

// recommendation 色码 (与 EventCard / EventDetailView 一致)
const RECOMMENDATION_META: Record<string, { label: string; classes: string }> = {
  act_now: { label: '立即行动', classes: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200' },
  monitor: { label: '持续关注', classes: 'bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-200' },
  wait_for_more_info: { label: '待验证', classes: 'bg-orange-100 text-orange-900 dark:bg-orange-900/40 dark:text-orange-200' },
  ignore: { label: '可忽略', classes: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' }
}

const TIMEFRAME_LABEL: Record<string, string> = {
  today: '今天',
  this_week: '本周',
  this_month: '本月',
  this_quarter: '本季度',
  watch: '长期观察'
}

const recommendationMeta = computed(() =>
  props.recommendation ? RECOMMENDATION_META[props.recommendation] : null
)

const timeframeLabel = computed(() =>
  props.timeframe ? TIMEFRAME_LABEL[props.timeframe] : ''
)

// 影响等级星标 (1-5)
const impactStars = computed(() => {
  const n = props.impactLevel ?? 0
  if (n < 1 || n > 5) return ''
  return '★'.repeat(n) + '☆'.repeat(5 - n)
})

// 无任何内容 → 整个卡片不渲染
const hasContent = computed(
  () =>
    Boolean(recommendationMeta.value) ||
    Boolean(impactStars.value) ||
    Boolean(props.actionItems?.length) ||
    Boolean(props.risks?.length)
)
</script>

<template>
  <section
    v-if="hasContent"
    class="my-4 rounded-lg border border-gray-200 p-4 dark:border-gray-700"
    data-test="decision-card"
  >
    <header class="mb-3 flex flex-wrap items-center gap-2">
      <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
        🤖 AI 建议
      </h3>
      <span
        v-if="recommendationMeta"
        :class="['rounded px-1.5 py-0.5 text-xs font-medium', recommendationMeta.classes]"
        data-test="decision-recommendation"
      >
        {{ recommendationMeta.label }}
      </span>
      <span
        v-if="impactStars"
        class="text-xs text-amber-500"
        data-test="decision-impact-level"
        :title="`影响等级 ${props.impactLevel}/5`"
      >
        {{ impactStars }}
      </span>
      <span
        v-if="timeframeLabel"
        class="text-xs text-gray-500 dark:text-gray-400"
      >
        时间窗口: {{ timeframeLabel }}
      </span>
    </header>

    <div
      v-if="actionItems && actionItems.length > 0"
      class="mt-2"
    >
      <p class="mb-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
        建议行动
      </p>
      <ul
        class="space-y-1"
        data-test="decision-actions"
      >
        <li
          v-for="(item, i) in actionItems"
          :key="i"
          class="flex gap-2 text-sm text-gray-700 dark:text-gray-300"
        >
          <span class="text-emerald-500">✔</span>
          <span>{{ item }}</span>
        </li>
      </ul>
    </div>

    <div
      v-if="risks && risks.length > 0"
      class="mt-3"
    >
      <p class="mb-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
        主要风险
      </p>
      <ul
        class="space-y-1"
        data-test="decision-risks"
      >
        <li
          v-for="(risk, i) in risks"
          :key="i"
          class="flex gap-2 text-sm text-gray-600 dark:text-gray-400"
        >
          <span class="text-red-400">⚠</span>
          <span>{{ risk }}</span>
        </li>
      </ul>
    </div>
  </section>
</template>
