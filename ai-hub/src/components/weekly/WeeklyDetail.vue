<!-- v-html 是必要的 (Markdown 渲染输出 HTML), markdown-it 配置 `html: false`
     保证 XSS 防护: <script> 等危险标签被 escape 成 &lt;script&gt;, 不会执行 JS.
     eslint-disable-next-line vue/no-v-html 放在 v-html 紧上方一行 (HTML 注释, vue-eslint-parser 支持) -->
<script setup lang="ts">
// src/components/weekly/WeeklyDetail.vue
// 周报详情 (Markdown 渲染)
// PRD §4.4 + M6-ui-weekly §4.2

import { computed } from 'vue'
import type { WeeklyInsight } from '@/types/intel'
import { renderMarkdown } from '@/lib/utils/markdown'
import WeeklyMeta from './WeeklyMeta.vue'
import CategoryBreakdown from './CategoryBreakdown.vue'

export interface WeeklyDetailProps {
  insight: WeeklyInsight
  showMeta?: boolean
}

const props = withDefaults(defineProps<WeeklyDetailProps>(), { showMeta: true })

const renderedMarkdown = computed(() => renderMarkdown(props.insight.markdown))

const weekRangeText = (s: string, e: string) => `${s} ~ ${e}`
</script>

<template>
  <article
    class="weekly-detail mx-auto max-w-3xl space-y-6 p-6"
    data-test="weekly-detail"
  >
    <header>
      <h1 class="mb-2 text-3xl font-bold text-gray-900 dark:text-gray-100">
        📊 {{ weekRangeText(insight.weekStart, insight.weekEnd) }}
      </h1>
      <p class="text-sm text-gray-500 dark:text-gray-400">
        共 {{ insight.meta.itemCount }} 条情报 · 生成于 {{ insight.generated_at.slice(0, 10) }}
      </p>
    </header>

    <section
      v-if="showMeta"
      class="space-y-4 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800"
    >
      <WeeklyMeta :meta="insight.meta" />
      <div>
        <h3 class="mb-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
          分类分布
        </h3>
        <CategoryBreakdown :by-category="insight.meta.byCategory" />
      </div>
    </section>
    <div
      class="prose prose-lg max-w-none dark:prose-invert"
      data-test="markdown-content"
      v-html="renderedMarkdown"
    />
  </article>
</template>
