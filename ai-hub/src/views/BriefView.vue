<script setup lang="ts">
// src/views/BriefView.vue
// M7: Daily Brief 视图 - v2 默认装 EventList, ?legacy=classify 回退 IntelList
// PRD §4.4 + M5-ui-intel + router/index.ts M9 约定
//
// v2 (2026-07-21, proposal §2.5.4): 双层共存渲染
//   - 默认: EventList + useIntel.events + loadEventsFromStorage (v2 事件层)
//   - ?legacy=classify: IntelList + useIntel.items + loadFromStorage (v1 文章层)
//   - onMounted 根据 URL flag 决定加载哪边 (避免无谓 IDB 读)
//   - onItemClick 跳 /insight/:id (详情页后续可分流 Event/Intel)
//
// 设计要点:
// - 抓取按钮 -> store.triggerFetch (store 内部按 URL flag 分流到 v1/v2 流程)
// - 详情点击 -> router.push('/insight/:id') (M9 路由装配, 详情页再分流)

import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import IntelList from '@/components/intel/IntelList.vue'
import EventList from '@/components/intel/EventList.vue'
import { useIntel } from '@/composables/useIntel'
import { createLogger } from '@/lib/debug-logger'

const log = createLogger('M7-brief')
const router = useRouter()

const {
  items,
  events,
  loading,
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

onMounted(() => {
  log.info('BriefView mounted', { meta: { mode: isLegacyMode.value ? 'v1-legacy' : 'v2-event' } })
  // 只加载当前模式需要的那一侧 (省一次 IDB 读)
  if (isLegacyMode.value) {
    loadFromStorage()
  } else {
    loadEventsFromStorage()
  }
})

function onItemClick(id: string) {
  // M9 阶段实装: 跳 /insight/:id (详情页)
  log.info('item click -> router.push', { meta: { id } })
  router.push(`/insight/${id}`)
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
      @fetch="fetch"
      @item-click="onItemClick"
      @classify-pending="classifyPending(5)"
    />
    <IntelList
      v-else
      :items="items"
      :loading="loading"
      :show-filter="true"
      @fetch="fetch"
      @item-click="onItemClick"
      @classify-pending="classifyPending(5)"
    />
  </section>
</template>
