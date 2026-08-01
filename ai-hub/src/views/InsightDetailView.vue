<script setup lang="ts">
// src/views/InsightDetailView.vue
// M9 单条情报详情 — 路由 param → useIntel().getById(id) → 渲染 M5 组件
// PRD v1.5 §3.1 + M9 spec §4.7
//
// 数据流: 路由 param.id → useIntel().getById(id) → intel.store.getById →
//         storage-cache.getIntelItemsInRange(7 天前, 现在) → find
// 严守 PRD §6.3: view 不直调 lib/storage-cache, 经 useIntel composable
// v1 简化: 全表扫描 7 天数据找 id (M8 handoff §4 R40, v2 加 by-id 索引)

import { ref, onMounted, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useIntel } from '@/composables/useIntel'
import { createLogger } from '@/lib/debug-logger'
import type { IntelItem } from '@/types/intel'
import CategoryBadge from '@/components/intel/CategoryBadge.vue'
import ScoreIndicator from '@/components/intel/ScoreIndicator.vue'
import DecisionCard from '@/components/common/DecisionCard.vue'

const route = useRoute()
const router = useRouter()
const log = createLogger('M9-detail')
const { getById } = useIntel()

const item = ref<IntelItem | null>(null)
const loading = ref(true)
const notFound = ref(false)

const displayScore = computed(
  () => item.value?.user_score_override ?? item.value?.score ?? 0
)

const publishedAtLabel = computed(() => {
  if (!item.value) return ''
  const d = new Date(item.value.published_at)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', { hour12: false })
})

onMounted(async () => {
  const id = route.params.id as string
  log.info('looking up item', { meta: { id } })
  try {
    const found = await getById(id)
    if (found) {
      item.value = found
    } else {
      notFound.value = true
      log.warn('item not found', { meta: { id } })
    }
  } catch (err) {
    log.error('lookup failed', { meta: { id, err: String(err) } })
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
    class="insight-detail-view mx-auto max-w-3xl space-y-4 py-6"
    data-test="insight-detail-view"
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
      v-else-if="notFound || !item"
      class="rounded-lg border border-dashed border-gray-300 py-12 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      data-test="not-found"
    >
      未找到该情报
      <br>
      (可能已超过 7 天保留期, 或 id 不存在)
    </div>

    <article
      v-else
      class="space-y-4"
      data-test="insight-detail"
    >
      <header class="space-y-2">
        <div class="flex items-center gap-2">
          <CategoryBadge
            :category="item.category"
            size="sm"
          />
          <ScoreIndicator
            :score="displayScore"
            size="sm"
          />
          <time class="ml-auto text-xs text-gray-500 dark:text-gray-400">{{ publishedAtLabel }}</time>
        </div>
        <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
          {{ item.title }}
        </h1>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          来源: {{ item.source }} · {{ item.url }}
        </p>
      </header>

      <p class="text-base text-gray-800 dark:text-gray-200">
        {{ item.summary }}
      </p>

      <div
        class="my-6 rounded border-l-4 border-blue-500 bg-blue-50 p-4 dark:bg-blue-900/30"
        data-test="why-it-matters"
      >
        <h3 class="mb-2 text-sm font-semibold text-blue-900 dark:text-blue-200">
          为什么重要
        </h3>
        <p class="text-sm text-blue-800 dark:text-blue-300">
          {{ item.why_it_matters }}
        </p>
      </div>

      <!-- v1.1.15: 决策卡 (v1 IntelItem.decision 嵌套字段, 无字段自动不渲染) -->
      <DecisionCard
        :recommendation="item.decision?.recommendation"
        :impact-level="item.decision?.impact_level"
        :action-items="item.decision?.action_items"
        :risks="item.decision?.risks"
        :timeframe="item.decision?.timeframe"
      />

      <div
        v-if="item.impact_area.length > 0"
        class="my-4"
      >
        <h3 class="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
          影响领域
        </h3>
        <div class="flex flex-wrap gap-2">
          <span
            v-for="area in item.impact_area"
            :key="area"
            class="rounded bg-gray-100 px-2 py-1 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-300"
          >
            {{ area }}
          </span>
        </div>
      </div>

      <a
        :href="item.url"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-block text-sm text-blue-600 hover:underline"
        data-test="source-link"
      >
        查看原文 ↗
      </a>
    </article>
  </section>
</template>
