<script setup lang="ts">
// src/views/WeeklyDetailView.vue
// 周报详情页 — 路由 /weekly/:id → 加载 WeeklyInsight → 渲染 WeeklyDetail (Markdown)
// v1.1.1 新增: M9 spec only 的 weekly detail 路由 (WeeklyView.onOpen 之前是 no-op, 用户看不到完整周报)
//
// 数据流:
//   1. mount → loadAll() (兼容深链: 直接访问 /weekly/:id 时, store 可能还没装数据)
//   2. getById(id) 查 store
//   3. 命中 → 渲染 WeeklyDetail
//   4. miss → 显示 "未找到" + 返回链接

import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWeekly } from '@/composables/useWeekly'
import { createLogger } from '@/lib/debug-logger'
import type { WeeklyInsight } from '@/types/intel'
import WeeklyDetail from '@/components/weekly/WeeklyDetail.vue'

const route = useRoute()
const router = useRouter()
const log = createLogger('M9-weekly-detail')
const { insights, loadAll, getById } = useWeekly()

const insight = ref<WeeklyInsight | null>(null)
const loading = ref(true)
const notFound = ref(false)

onMounted(async () => {
  const id = route.params.id as string
  log.info('looking up weekly', { meta: { id } })
  try {
    // 兼容深链: 若 store 为空先 loadAll (WeeklyView 通常已 load, 这里幂等)
    if (insights.value.length === 0) {
      await loadAll()
    }
    const found = getById(id)
    if (found) {
      insight.value = found
    } else {
      notFound.value = true
      log.warn('weekly not found', { meta: { id } })
    }
  } catch (err) {
    log.error('lookup failed', { meta: { id, err: String(err) } })
    notFound.value = true
  } finally {
    loading.value = false
  }
})

function goBack() {
  router.push('/weekly')
}
</script>

<template>
  <section
    class="weekly-detail-view py-6"
    data-test="weekly-detail-view"
  >
    <button
      type="button"
      class="mb-4 text-sm text-gray-600 hover:underline dark:text-gray-400"
      data-test="back-button"
      @click="goBack"
    >
      ← 返回 Weekly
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
      v-else-if="notFound || !insight"
      class="rounded-lg border border-dashed border-gray-300 py-12 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      data-test="not-found"
    >
      未找到该周报
      <br>
      (可能被清理, 或 id 不存在)
    </div>

    <WeeklyDetail
      v-else
      :insight="insight"
      :show-meta="true"
      data-test="weekly-detail"
      @back="goBack"
    />
  </section>
</template>