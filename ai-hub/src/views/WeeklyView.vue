<script setup lang="ts">
// src/views/WeeklyView.vue
// M7: Weekly Insight 视图 — 装配 WeeklyList + 接 useWeekly (M6 业务封装)
// PRD §4.4 + M6-ui-weekly + router/index.ts M7 约定
//
// 设计要点:
// - onMounted 自动 loadAll (扫 meta store 拿最近 12 周 key)
// - "生成本周" → store.generate (消费本周情报 + 调 LLM weekly)
// - 卡片 click 暂不跳 /insight/:id (宽 M9 阶段实装)

import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import WeeklyList from '@/components/weekly/WeeklyList.vue'
import { useWeekly } from '@/composables/useWeekly'
import { createLogger } from '@/lib/debug-logger'

const log = createLogger('M7-weekly')
const router = useRouter()

const { insights, loading, loadAll, generate } = useWeekly()

// v1.1.43: 流式生成增量 markdown — 每次 delta 追加, 生成完清空 (实时渲染替代白屏等待)
const streamingText = ref('')

onMounted(() => {
  log.info('WeeklyView mounted')
  loadAll()
})

// v1.1.43: 生成时把 onDelta 收到的增量 markdown 拼到 streamingText (WeeklyList 实时渲染)
async function onGenerate() {
  streamingText.value = ''
  try {
    await generate({
      onDelta: (t) => { streamingText.value += t }
    })
  } finally {
    streamingText.value = ''
  }
}

// v1.1.1 改: 之前是 no-op stub (M9 才实装), 现在跳到 /weekly/:id 详情页 (WeeklyDetailView 渲染完整 markdown)
function onOpen(id: string) {
  log.info('open weekly', { meta: { id } })
  router.push({ name: 'weekly-detail', params: { id } })
}
</script>

<template>
  <section
    class="weekly-view space-y-6 py-8"
    data-test="weekly-view"
  >
    <WeeklyList
      :insights="insights"
      :loading="loading"
      :streaming-text="streamingText"
      @generate="onGenerate"
      @open="onOpen"
    />
  </section>
</template>
