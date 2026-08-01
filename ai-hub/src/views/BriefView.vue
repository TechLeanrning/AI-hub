<script setup lang="ts">
// src/views/BriefView.vue
// M7: Daily Brief 视图 - v2 默认装 EventList, ?legacy=classify 回退 IntelList
// PRD §4.4 + M5-ui-intel + router/index.ts M9 约定
//
// v2 (2026-07-21, proposal §2.5.4): 双层共存渲染
//   - 默认: EventList + useIntel.events + loadEventsFromStorage (v2 事件层)
//   - ?legacy=classify: IntelList + useIntel.items + loadFromStorage (v1 文章层)
//   - onMounted 根据 URL flag 决定加载哪边 (避免无谓 IDB 读)
//   - onItemClick 按模式分流: v2 -> /event/:id, v1 -> /insight/:id
//
// v1.1.16 (2026-08-01): stale 自动抓取
//   - 打开页面时若数据过期 (lastFetchAt 为空 或 超过 fetchIntervalHours) 自动 triggerFetch 一次
//   - 解决"早上打开看到旧数据" (配合 main.ts auto-fetch 定时)
//   - 'manual' 模式不自动抓; loading 中不重复抓

import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import IntelList from '@/components/intel/IntelList.vue'
import EventList from '@/components/intel/EventList.vue'
import { useIntel } from '@/composables/useIntel'
import { useConfigStore } from '@/stores/config.store'
import { fetchPrefetchEvents } from '@/lib/prefetch'
import { createLogger } from '@/lib/debug-logger'

const log = createLogger('M7-brief')
const router = useRouter()
const config = useConfigStore()

const {
  items,
  events,
  loading,
  lastFetchAt,
  fetch,
  loadFromStorage,
  loadEventsFromStorage,
  classifyPending
} = useIntel()

// URL ?legacy=classify 决定渲染哪个 list (与 store.useLegacyClassify 同逻辑)
const isLegacyMode = computed(() => {
  if (typeof window === 'undefined' || !window.location) return false
  return new URLSearchParams(window.location.search).get('legacy') === 'classify'
})

/**
 * v1.1.16: stale 检测 — 数据是否过期 (超过自动抓取间隔)
 * - 'daily' → 24h 内算新鲜; N 小时 → N 小时内算新鲜; 'manual' → 永远不算 stale (不自动抓)
 */
function isStale(): boolean {
  const mode = config.fetchIntervalHours
  if (mode === 'manual') return false
  if (loading.value) return false
  const staleMs = mode === 'daily' ? 24 * 60 * 60 * 1000 : mode * 60 * 60 * 1000
  const last = lastFetchAt.value
  if (!last) return true
  return Date.now() - new Date(last).getTime() > staleMs
}

onMounted(async () => {
  log.info('BriefView mounted', { meta: { mode: isLegacyMode.value ? 'v1-legacy' : 'v2-event' } })
  // 只加载当前模式需要的那一侧 (省一次 IDB 读)
  if (isLegacyMode.value) {
    await loadFromStorage()
  } else {
    await loadEventsFromStorage()
  }

  // v1.1.17: 拉服务端预抓取数据 (宝塔计划任务每天 03:00 生成) → 合并进 IndexedDB
  // - 文件新鲜 (今天) → 视为"今日基线已建立", 跳过 stale 自动抓取 (省 LLM 配额)
  // - 文件缺失/过期/dev 环境 → 静默降级, 走原 stale 自动抓逻辑
  const prefetch = await fetchPrefetchEvents()
  if (prefetch.merged) {
    log.info('prefetch fresh, skip auto fetch', { meta: { eventCount: prefetch.eventCount } })
    if (isLegacyMode.value) {
      await loadFromStorage()
    } else {
      await loadEventsFromStorage()
    }
    return
  }

  // v1.1.16: 数据过期 → 自动抓取 (早上打开直接看到新内容)
  if (isStale()) {
    log.info('data stale, auto fetch', { meta: { mode: config.fetchIntervalHours, lastFetchAt: lastFetchAt.value } })
    await fetch()
    // 抓完后重新加载 (v2 事件写入 IDB 后需要重读)
    if (isLegacyMode.value) {
      await loadFromStorage()
    } else {
      await loadEventsFromStorage()
    }
  }
})

function onItemClick(id: string) {
  // v2 模式跳 /event/:id (EventDetailView, 查 Event), v1 模式跳 /insight/:id (InsightDetailView, 查 IntelItem)
  // Event.id (evt-...) 与 IntelItem.id (uuid) 不共用索引, 走错路由会 miss
  const path = isLegacyMode.value ? `/insight/${id}` : `/event/${id}`
  log.info('item click -> router.push', { meta: { id, path } })
  router.push(path)
}
</script>

<template>
  <section
    class="brief-view space-y-6 py-8"
    data-test="brief-view"
  >
    <EventList
      v-if="!isLegacyMode"
      :events="events"
      :loading="loading"
      :show-filter="true"
      :low-priority-threshold="config.importanceThreshold"
      @fetch="fetch"
      @item-click="onItemClick"
      @classify-pending="classifyPending(5)"
    />
    <IntelList
      v-else
      :items="items"
      :loading="loading"
      :show-filter="true"
      :low-priority-threshold="config.importanceThreshold"
      @fetch="fetch"
      @item-click="onItemClick"
      @classify-pending="classifyPending(5)"
    />
  </section>
</template>
