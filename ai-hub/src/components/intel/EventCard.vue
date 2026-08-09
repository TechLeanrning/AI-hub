<script setup lang="ts">
// src/components/intel/EventCard.vue
// v2 (2026-07-21, proposal §2.5.4): 事件卡 (替代 v1 IntelCard 作为 BriefView 默认渲染)
// - 展示 Event 字段: title + summary + final_score + impact 4 维 + recommendation + source_count + confidence
// - 展开态显示: why_it_matters + sources 列表 (多源关联)
// - 双层共存: ?legacy=classify 时 BriefView 回退 IntelCard, 不渲染本组件
//
// 设计要点:
// - 复用 CategoryBadge + ScoreIndicator (不重复造轮子, 与 IntelCard 风格一致)
// - recommendation 用色码: act_now=红 / monitor=蓝 / wait=橙 / ignore=灰
// - impact 4 维用 mini bar (1-10, 10=满), 比 IntelCard.impact_area 文字更直观
// - 多源 badge: source_count >= 2 才显示 (单源不晋升为 Event, 但防御性渲染)

import { computed } from 'vue'
import type { Event } from '@/types/event'
import CategoryBadge from './CategoryBadge.vue'
import ScoreIndicator from './ScoreIndicator.vue'
import DecisionCard from '@/components/common/DecisionCard.vue'

export interface EventCardProps {
  event: Event
  expanded?: boolean
  showActions?: boolean
  /** v1.1.46: Daily 列表直接显示 AI 建议 (DecisionCard), 不展开 why_it_matters/sources (用户反馈 "Daily 没有 AI 建议") */
  showDecision?: boolean
  /** v1.1.14: true → 顶部灰色"低优先级"徽章 + 卡片透明度 75% (Today's Pick score < 6 降级显示) */
  lowPriority?: boolean
}

const props = withDefaults(defineProps<EventCardProps>(), { expanded: false, showActions: false, showDecision: false, lowPriority: false })

const emit = defineEmits<{
  (e: 'open-detail', id: string): void
}>()

const evaluatedAtRelative = computed(() => formatRelative(props.event.evaluated_at))

// recommendation 颜色映射
const RECOMMENDATION_META: Record<Event['recommendation'], { label: string; classes: string }> = {
  act_now: { label: '立即行动', classes: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200' },
  monitor: { label: '持续关注', classes: 'bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-200' },
  wait_for_more_info: { label: '待验证', classes: 'bg-orange-100 text-orange-900 dark:bg-orange-900/40 dark:text-orange-200' },
  ignore: { label: '可忽略', classes: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' }
}

const recommendationMeta = computed(() => RECOMMENDATION_META[props.event.recommendation])

// impact 4 维 (1-10, 10=满), 用于 mini bar
const impactDims = computed(() => [
  { key: 'model', label: '模型', value: props.event.impact.model },
  { key: 'tool', label: '工具', value: props.event.impact.tool },
  { key: 'cost', label: '成本', value: props.event.impact.cost },
  { key: 'ecosystem', label: '生态', value: props.event.impact.ecosystem }
])

// confidence 百分比 (0-1 -> 0-100%)
const confidencePercent = computed(() => Math.round(props.event.confidence * 100))

function formatRelative(iso: string): string {
  const d = new Date(iso).getTime()
  const now = Date.now()
  const diffMs = now - d
  const sec = Math.floor(diffMs / 1000)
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
</script>

<template>
  <article
    class="event-card cursor-pointer rounded-lg border border-gray-200 bg-white p-4 transition hover:border-blue-300 hover:shadow-md dark:border-gray-700 dark:bg-gray-800"
    :class="{ 'opacity-75': props.lowPriority }"
    data-test="event-card"
    @click="emit('open-detail', event.id)"
  >
    <div
      v-if="props.lowPriority"
      class="mb-2 rounded bg-gray-200 px-2 py-1 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-300"
      data-test="low-priority"
    >
      低优先级 · 今日最高分 {{ event.final_score.toFixed(1) }}
    </div>
    <header class="mb-2 flex flex-wrap items-center gap-2">
      <CategoryBadge
        :category="event.category"
        size="sm"
      />
      <ScoreIndicator
        :score="event.final_score"
        size="sm"
      />
      <span
        :class="['rounded px-1.5 py-0.5 text-xs font-medium', recommendationMeta.classes]"
        data-test="recommendation"
      >
        {{ recommendationMeta.label }}
      </span>
      <span
        v-if="event.source_count >= 2"
        class="rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200"
        :title="`多源验证 ${event.source_count} 源, 置信度 ${confidencePercent}%`"
      >
        {{ event.source_count }} 源 · {{ confidencePercent }}%
      </span>
      <time class="ml-auto text-xs text-gray-500 dark:text-gray-400">{{ evaluatedAtRelative }}</time>
    </header>

    <h3 class="mb-1 line-clamp-2 text-base font-semibold text-gray-900 dark:text-gray-100">
      {{ event.title }}
    </h3>

    <p class="line-clamp-2 text-sm text-gray-700 dark:text-gray-300">
      {{ event.summary }}
    </p>

    <!-- impact 4 维 mini bar -->
    <div class="mt-2 flex flex-wrap gap-3 text-xs text-gray-600 dark:text-gray-400">
      <div
        v-for="dim in impactDims"
        :key="dim.key"
        class="flex items-center gap-1"
      >
        <span class="w-6">{{ dim.label }}</span>
        <div class="h-1.5 w-12 overflow-hidden rounded bg-gray-200 dark:bg-gray-700">
          <div
            class="h-full rounded bg-blue-500"
            :style="{ width: `${dim.value * 10}%` }"
          />
        </div>
        <span class="font-mono">{{ dim.value }}</span>
      </div>
    </div>

    <!-- 展开态: why_it_matters + 决策卡 + sources; v1.1.46: showDecision 只渲染 AI 建议卡 -->
    <div
      v-if="expanded || showDecision"
      class="mt-3 space-y-2 border-t border-gray-200 pt-3 text-sm dark:border-gray-700"
    >
      <p
        v-if="expanded"
        class="italic text-gray-600 dark:text-gray-400"
      >
        {{ event.why_it_matters }}
      </p>
      <!-- v1.1.15: 决策卡 (recommendation/impact_level/action_items/risks/timeframe, 无字段自动不渲染) -->
      <DecisionCard
        :recommendation="event.recommendation"
        :impact-level="event.impact_level"
        :action-items="event.action_items"
        :risks="event.risks"
        :timeframe="event.timeframe"
      />
      <div
        v-if="expanded && event.sources.length > 0"
        class="space-y-1"
      >
        <p class="text-xs font-medium text-gray-700 dark:text-gray-300">
          关联来源 ({{ event.sources.length }}):
        </p>
        <a
          v-for="(src, i) in event.sources.slice(0, 5)"
          :key="i"
          :href="src.raw.url"
          target="_blank"
          rel="noopener noreferrer"
          class="block truncate text-xs text-blue-600 hover:underline"
          @click.stop
        >
          · {{ src.raw.title }}
        </a>
      </div>
    </div>

    <footer
      v-if="showActions"
      class="mt-3 flex items-center gap-2 text-xs"
    >
      <button
        type="button"
        class="text-gray-600 hover:text-blue-600 dark:text-gray-400"
        @click.stop="emit('open-detail', event.id)"
      >
        详情
      </button>
    </footer>
  </article>
</template>
