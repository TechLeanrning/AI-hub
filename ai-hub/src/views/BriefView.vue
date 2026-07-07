<script setup lang="ts">
// src/views/BriefView.vue
// M7: Daily Brief 视图 — 装配 IntelList + 接 useIntel (M5 业务封装)
// PRD §4.4 + M5-ui-intel + router/index.ts M7 约定
//
// 设计要点:
// - onMounted 自动 loadFromStorage (从 IndexedDB 拉最近 7 天情报)
// - IntelList 的 queueStats 走默认空对象 (M5 已经内置 default)
// - 抓取按钮 → store.triggerFetch (受 URL ?mock=sources 控制)
// - 详情点击暂不跳路由 (M9 InsightDetailView 未实装), 仅 log 一行留接口

import { onMounted } from 'vue'
import IntelList from '@/components/intel/IntelList.vue'
import { useIntel } from '@/composables/useIntel'
import { createLogger } from '@/lib/debug-logger'

const log = createLogger('M7-brief')

const { items, loading, fetch, loadFromStorage, classifyPending } = useIntel()

onMounted(() => {
  log.info('BriefView mounted')
  loadFromStorage()
})

function onItemClick(id: string) {
  // M9 InsightDetailView 未实装, 暂记日志留接口
  log.info('item click', { meta: { id } })
}
</script>

<template>
  <section
    class="brief-view space-y-6 py-8"
    data-test="brief-view"
  >
    <IntelList
      :items="items"
      :loading="loading"
      :show-filter="true"
      @fetch="fetch"
      @item-click="onItemClick"
      @classify-pending="classifyPending(5)"
    />
  </section>
</template>
