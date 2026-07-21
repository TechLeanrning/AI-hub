<script setup lang="ts">
// src/views/EventDetailView.vue
// v2 (2026-07-21) - 事件详情视图 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.5.4)
//
// 数据流: 路由 param.id -> useIntel().getEventById(id) -> intel.store.getEventById ->
//         storage-cache.getEventsInRange(7 天前, 现在) -> find
//
// 与 InsightDetailView 的关系:
// - InsightDetailView 渲染 v1 IntelItem (文章级, ?legacy=classify 用)
// - EventDetailView 渲染 v2 Event (事件级, 默认 BriefView 点击进入)
// - 两条路由共存 (/insight/:id + /event/:id), 双层共存 (proposal §2.5.2)
//
// 设计要点:
// - 复用 EventCard 的 recommendation 颜色 + impact mini bar + timeframe 标签风格
// - 展示 Event 全字段: title + summary + impact 4 维 + why_it_matters + entities + sources[]
// - 不复用 EventCard (EventCard 是列表卡, 详情页需要更完整的布局)
// - 严守 PRD §6.3: view 不直调 lib/storage-cache, 经 useIntel composable

import { ref, onMounted, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useIntel } from '@/composables/useIntel'
import { createLogger } from '@/lib/debug-logger'
import type { Event } from '@/types/event'
import CategoryBadge from '@/components/intel/CategoryBadge.vue'
import ScoreIndicator from '@/components/intel/ScoreIndicator.vue'

const route = useRoute()
const router = useRouter()
const log = createLogger('M9-event-detail')
const { getEventById } = useIntel()

const event = ref<Event | null>(null)
const loading = ref(true)
const notFound = ref(false)

// recommendation 颜色映射 (与 EventCard 一致)
const RECOMMENDATION_META: Record<Event['recommendation'], { label: string; classes: string }> = {
  act_now: { label: '立即行动', classes: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200' },
  monitor: { label: '持续关注', classes: 'bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-200' },
  wait_for_more_info: { label: '待验证', classes: 'bg-orange-100 text-orange-900 dark:bg-orange-900/40 dark:text-orange-200' },
  ignore: { label: '可忽略', classes: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' }
}

const TIMEFRAME_LABEL: Record<Event['timeframe'], string> = {
  today: '今天',
  this_week: '本周',
  this_month: '本月',
  watch: '长期观察'
}

const recommendationMeta = computed(() =>
  event.value ? RECOMMENDATION_META[event.value.recommendation] : null
)
const timeframeLabel = computed(() =>
  event.value ? TIMEFRAME_LABEL[event.value.timeframe] : ''
)

const impactDims = computed(() => {
  if (!event.value) return []
  return [
    { key: 'model', label: '模型', value: event.value.impact.model },
    { key: 'tool', label: '工具', value: event.value.impact.tool },
    { key: 'cost', label: '成本', value: event.value.impact.cost },
    { key: 'ecosystem', label: '生态', value: event.value.impact.ecosystem }
  ]
})

const confidencePercent = computed(() =>
  event.value ? Math.round(event.value.confidence * 100) : 0
)

const evaluatedAtLabel = computed(() => formatDateTime(event.value?.evaluated_at))
const firstSeenLabel = computed(() => formatDateTime(event.value?.first_seen))
const lastUpdatedLabel = computed(() => formatDateTime(event.value?.last_updated))

function formatDateTime(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', { hour12: false })
}

onMounted(async () => {
  const id = route.params.id as string
  log.info('looking up event', { meta: { id } })
  try {
    const found = await getEventById(id)
    if (found) {
      event.value = found
    } else {
      notFound.value = true
      log.warn('event not found', { meta: { id } })
    }
  } catch (err) {
    log.error('event lookup failed', { meta: { id, err: String(err) } })
    notFound.value = true
  } finally {
    loading.value = false
  }
})

function goBack() {
  router.back()
}
</script>

<template>
  <section
    class="event-detail-view mx-auto max-w-3xl space-y-4 py-6"
    data-test="event-detail-view"
  >
    <button
      type="button"
      class="text-sm text-gray-600 hover:underline dark:text-gray-400"
      data-test="back-button"
      @click="goBack"
    >
      ← 返回
    </button>

    <div
      v-if="loading"
      class="space-y-2"
      data-test="loading"
    >
      <div class="h-8 animate-pulse rounded bg-gray-200 dark:bg-gray-700" />
      <div class="h-4 animate-pulse rounded bg-gray-200 dark:bg-gray-700" />
    </div>

    <div
      v-else-if="notFound || !event"
      class="rounded-lg border border-dashed border-gray-300 py-12 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      data-test="not-found"
    >
      未找到该事件
      <br>
      (可能已超过 7 天保留期, 或 id 不存在)
    </div>

    <article
      v-else
      class="space-y-4"
      data-test="event-detail"
    >
      <header class="space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <CategoryBadge
            :category="event.category"
            size="sm"
          />
          <ScoreIndicator
            :score="event.final_score"
            size="sm"
          />
          <span
            v-if="recommendationMeta"
            :class="['rounded px-1.5 py-0.5 text-xs font-medium', recommendationMeta.classes]"
            data-test="recommendation"
          >
            {{ recommendationMeta.label }}
          </span>
          <span
            v-if="event.source_count >= 2"
            class="rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200"
            :title="`多源验证 ${event.source_count} 源`"
          >
            {{ event.source_count }} 源 · {{ confidencePercent }}%
          </span>
        </div>
        <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
          {{ event.title }}
        </h1>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          评估于 {{ evaluatedAtLabel }} · 时间窗口: {{ timeframeLabel }}
        </p>
      </header>

      <p class="text-base text-gray-800 dark:text-gray-200">
        {{ event.summary }}
      </p>

      <div
        class="my-6 rounded border-l-4 border-blue-500 bg-blue-50 p-4 dark:bg-blue-900/30"
        data-test="why-it-matters"
      >
        <h3 class="mb-2 text-sm font-semibold text-blue-900 dark:text-blue-200">
          为什么重要
        </h3>
        <p class="text-sm text-blue-800 dark:text-blue-300">
          {{ event.why_it_matters }}
        </p>
      </div>

      <div class="my-4">
        <h3 class="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
          影响力评分
        </h3>
        <div class="flex flex-wrap gap-4 text-xs text-gray-600 dark:text-gray-400">
          <div
            v-for="dim in impactDims"
            :key="dim.key"
            class="flex items-center gap-1"
          >
            <span class="w-6">{{ dim.label }}</span>
            <div class="h-1.5 w-16 overflow-hidden rounded bg-gray-200 dark:bg-gray-700">
              <div
                class="h-full rounded bg-blue-500"
                :style="{ width: `${dim.value * 10}%` }"
              />
            </div>
            <span class="font-mono">{{ dim.value }}</span>
          </div>
        </div>
        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          impact_score: {{ event.impact_score.toFixed(2) }} · final_score: {{ event.final_score.toFixed(2) }}
        </p>
      </div>

      <div
        v-if="event.entities.model || event.entities.vendor || event.entities.action || event.entities.version || event.entities.benchmark?.length"
        class="my-4"
      >
        <h3 class="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
          实体
        </h3>
        <div class="flex flex-wrap gap-2 text-xs">
          <span
            v-if="event.entities.model"
            class="rounded bg-gray-100 px-2 py-1 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
          >
            模型: {{ event.entities.model }}
          </span>
          <span
            v-if="event.entities.vendor"
            class="rounded bg-gray-100 px-2 py-1 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
          >
            厂商: {{ event.entities.vendor }}
          </span>
          <span
            v-if="event.entities.action"
            class="rounded bg-gray-100 px-2 py-1 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
          >
            动作: {{ event.entities.action }}
          </span>
          <span
            v-if="event.entities.version"
            class="rounded bg-gray-100 px-2 py-1 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
          >
            版本: {{ event.entities.version }}
          </span>
          <span
            v-if="event.entities.date"
            class="rounded bg-gray-100 px-2 py-1 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
          >
            日期: {{ event.entities.date }}
          </span>
          <span
            v-for="b in event.entities.benchmark ?? []"
            :key="b"
            class="rounded bg-gray-100 px-2 py-1 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
          >
            基准: {{ b }}
          </span>
        </div>
      </div>

      <div
        v-if="event.sources.length > 0"
        class="my-4"
      >
        <h3 class="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
          关联来源 ({{ event.sources.length }})
        </h3>
        <ul class="space-y-2 text-sm">
          <li
            v-for="(src, i) in event.sources"
            :key="i"
            class="rounded border border-gray-200 p-2 dark:border-gray-700"
          >
            <a
              :href="src.raw.url"
              target="_blank"
              rel="noopener noreferrer"
              class="block truncate text-blue-600 hover:underline"
            >
              {{ src.raw.title }}
            </a>
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {{ src.raw.source }} · 权重 {{ src.weight.toFixed(2) }} · {{ src.snippet }}
            </p>
          </li>
        </ul>
      </div>

      <div class="my-4 text-xs text-gray-500 dark:text-gray-400">
        <p>首次发现: {{ firstSeenLabel }}</p>
        <p>最后更新: {{ lastUpdatedLabel }}</p>
        <p>source_types: {{ event.source_types.join(', ') }}</p>
      </div>
    </article>
  </section>
</template>
