<!-- v-html 是必要的 (Markdown 渲染输出 HTML), markdown-it 配置 `html: false`
     保证 XSS 防护: <script> 等危险标签被 escape 成 &lt;script&gt;, 不会执行 JS.
     eslint-disable-next-line vue/no-v-html 放在 v-html 紧上方一行 (HTML 注释, vue-eslint-parser 支持) -->
<script setup lang="ts">
// src/components/weekly/WeeklyDetail.vue
// 周报详情 — v1.1.1 美化版
// PRD v1.5 §4.4 + M6-ui-weekly §4.2
//
// 设计要点:
// - Hero header (渐变 + 大字 + stats chip) 突出时间范围
// - Top 5 spotlight 卡片化 (替换原 bullet 列表), 重点一目了然
// - Markdown 按 H2 段落切分, 每段配 icon + 卡片边框, 视觉层次分明
// - 操作条: 返回 / 复制 markdown / 打印, sticky 在右下角
// - 自定义 typography (替代 prose) — 更细粒度控制 H2/H3/list/quote

import { computed, ref } from 'vue'
import type { WeeklyInsight, IntelItem } from '@/types/intel'
import { renderMarkdown } from '@/lib/utils/markdown'
import { createLogger } from '@/lib/debug-logger'
// v1.1.39: GitHub 周报板块 (markdown 下方独立卡片)
import GitHubWeeklyCard from './GitHubWeeklyCard.vue'

const log = createLogger('M6-weekly')

export interface WeeklyDetailProps {
  insight: WeeklyInsight
  showMeta?: boolean
}

const props = withDefaults(defineProps<WeeklyDetailProps>(), { showMeta: true })

const emit = defineEmits<{
  (e: 'open-item', id: string): void
  (e: 'back'): void
}>()

const weekRangeText = (s: string, e: string) => `${s} ~ ${e}`

/** 计算本周是 2026 年的第几周 (ISO 周编号) — 用于 hero 装饰 */
const weekNumber = computed(() => {
  const d = new Date(props.insight.weekStart)
  const target = new Date(d.valueOf())
  const dayNr = (d.getDay() + 6) % 7 // 周一=0
  target.setDate(target.getDate() - dayNr + 3)
  const firstThursday = target.valueOf()
  target.setMonth(0, 1)
  if (target.getDay() !== 4) {
    target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7)
  }
  return 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000)
})

const generatedDate = computed(() => props.insight.generated_at.slice(0, 10))

/** 段落切分: 按 H2 分块, 每段匹配一个 icon (从 prompt 锁定的 3 段) */
interface Section { title: string; body: string; icon: string; tone: string }

const SECTION_ICONS: Array<{ keywords: string[]; icon: string; tone: string }> = [
  { keywords: ['要点', 'Top', 'top'], icon: '🎯', tone: 'border-purple-200 dark:border-purple-800' },
  { keywords: ['趋势', '分析'], icon: '📈', tone: 'border-blue-200 dark:border-blue-800' },
  { keywords: ['下周', '关注', '展望'], icon: '🔮', tone: 'border-emerald-200 dark:border-emerald-800' }
]

const sections = computed<Section[]>(() => {
  const md = props.insight.markdown
  // 切分 H2 段落 (## 开头到下一个 ## 或 EOF)
  // split 后 parts[0] 是 ## 前的引言 (如有), parts[1+] 是各 H2 段内容 (标题 + body)
  const parts = md.split(/^##\s+/m).filter((s) => s.trim().length > 0)
  if (parts.length === 0) {
    return [{ title: '周报内容', body: md, icon: '📝', tone: 'border-gray-200 dark:border-gray-700' }]
  }

  const result: Section[] = []

  // 判断第一段是不是引言: 若 md 不以 ## 开头, 第一段就是引言
  // 否则第一段已经是第一个 H2 标题 (## 已被 split 吃掉)
  const startsWithHeading = md.trimStart().startsWith('##')
  let chunks = parts
  if (!startsWithHeading && parts.length > 0) {
    result.push({
      title: '导语',
      body: parts[0]!,
      icon: '📌',
      tone: 'border-amber-200 dark:border-amber-800'
    })
    chunks = parts.slice(1)
  }

  for (const part of chunks) {
    const newlineIdx = part.indexOf('\n')
    if (newlineIdx < 0) continue
    const title = part.slice(0, newlineIdx).trim()
    const body = part.slice(newlineIdx + 1).trim()
    const matched = SECTION_ICONS.find((s) => s.keywords.some((k) => title.includes(k)))
    result.push({
      title,
      body,
      icon: matched?.icon ?? '📝',
      tone: matched?.tone ?? 'border-gray-200 dark:border-gray-700'
    })
  }
  return result
})

/** 单段渲染: 把 body 喂给 markdown-it 拿 HTML */
function renderBody(body: string): string {
  return renderMarkdown(body)
}

// === Top 5 Spotlight ===
const topItems = computed(() => props.insight.meta.topItems.slice(0, 5))

const scoreClass = (score: number): string => {
  if (score >= 8) return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'
  if (score >= 6) return 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
  return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
}

const categoryColor: Record<string, string> = {
  L0: 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300',
  L1: 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300',
  L2: 'bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300',
  L3: 'bg-orange-100 text-orange-700 dark:bg-orange-900/50 dark:text-orange-300',
  L4: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300'
}

// === 复制 / 打印 操作 ===
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')

async function copyMarkdown() {
  try {
    await navigator.clipboard.writeText(props.insight.markdown)
    copyState.value = 'copied'
    log.info('markdown copied', { meta: { id: props.insight.id } })
    setTimeout(() => { copyState.value = 'idle' }, 2000)
  } catch {
    copyState.value = 'failed'
    setTimeout(() => { copyState.value = 'idle' }, 2000)
  }
}

function printPage() {
  window.print()
}

function onTopItemClick(item: IntelItem) {
  emit('open-item', item.id)
}
</script>

<template>
  <article
    class="weekly-detail mx-auto max-w-4xl space-y-8 pb-24"
    data-test="weekly-detail"
  >
    <!-- ① Hero header: 渐变背景 + 大字日期 + 周编号 badge + 统计 chip -->
    <header
      class="relative overflow-hidden rounded-2xl bg-gradient-to-br from-purple-600 via-blue-600 to-indigo-700 px-8 py-10 text-white shadow-lg"
      data-test="weekly-hero"
    >
      <!-- 装饰圆 -->
      <div class="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
      <div class="pointer-events-none absolute -bottom-16 -left-16 h-56 w-56 rounded-full bg-white/5 blur-3xl" />

      <div class="relative space-y-4">
        <div class="flex flex-wrap items-center gap-3">
          <span class="inline-flex items-center gap-1 rounded-full bg-white/20 px-3 py-1 text-xs font-medium backdrop-blur">
            📅 第 {{ weekNumber }} 周
          </span>
          <span class="inline-flex items-center gap-1 rounded-full bg-white/20 px-3 py-1 text-xs font-medium backdrop-blur">
            ✨ Weekly Insight
          </span>
        </div>

        <h1 class="text-3xl font-bold leading-tight md:text-4xl">
          {{ weekRangeText(insight.weekStart, insight.weekEnd) }}
        </h1>

        <div class="flex flex-wrap gap-2 text-sm">
          <span class="rounded-full bg-white/15 px-3 py-1 backdrop-blur">
            📊 {{ insight.meta.itemCount }} 条情报
          </span>
          <span class="rounded-full bg-white/15 px-3 py-1 backdrop-blur">
            🕒 {{ generatedDate }} 生成
          </span>
          <span
            class="rounded-full bg-white/15 px-3 py-1 font-mono text-xs backdrop-blur"
            :title="`trace: ${insight.traceId}`"
          >
            🔍 {{ insight.traceId.slice(0, 12) }}
          </span>
        </div>
      </div>
    </header>

    <!-- ② Top 5 Spotlight 卡片 (核心信息) -->
    <section
      v-if="topItems.length > 0"
      data-test="top-spotlight"
    >
      <h2 class="mb-4 flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-gray-100">
        <span class="text-2xl">⭐</span>
        <span>本周 Top {{ topItems.length }}</span>
      </h2>
      <div class="grid gap-3 md:grid-cols-2">
        <button
          v-for="(item, idx) in topItems"
          :key="item.id"
          type="button"
          class="group relative rounded-xl border border-gray-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-purple-300 hover:shadow-md dark:border-gray-700 dark:bg-gray-800 dark:hover:border-purple-500"
          :data-test="`top-item-${idx}`"
          @click="onTopItemClick(item)"
        >
          <div class="mb-2 flex items-center gap-2">
            <span class="text-xs font-bold text-gray-400 dark:text-gray-500">#{{ idx + 1 }}</span>
            <span
              class="rounded px-2 py-0.5 text-xs font-medium"
              :class="categoryColor[item.category] ?? 'bg-gray-100 text-gray-700'"
            >{{ item.category }}</span>
            <span
              class="ml-auto rounded-full px-2 py-0.5 text-xs font-bold"
              :class="scoreClass(item.user_score_override ?? item.score)"
            >{{ (item.user_score_override ?? item.score).toFixed(1) }}</span>
          </div>
          <h3 class="line-clamp-2 text-sm font-semibold text-gray-900 group-hover:text-purple-600 dark:text-gray-100 dark:group-hover:text-purple-400">
            {{ item.title }}
          </h3>
          <p class="mt-1 line-clamp-2 text-xs text-gray-500 dark:text-gray-400">
            {{ item.summary }}
          </p>
        </button>
      </div>
    </section>

    <!-- ③ 分类分布 + 元信息 (optional) -->
    <section
      v-if="showMeta"
      class="grid gap-4 md:grid-cols-2"
      data-test="meta-section"
    >
      <div class="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
        <h3 class="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
          <span>📂</span> 分类分布
        </h3>
        <slot name="category-breakdown" />
      </div>
      <div
        class="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800"
        data-test="weekly-meta"
      >
        <h3 class="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
          <span>📈</span> 概况
        </h3>
        <dl class="space-y-2 text-sm">
          <div class="flex justify-between">
            <dt class="text-gray-500 dark:text-gray-400">
              情报总数
            </dt>
            <dd class="font-mono font-semibold text-gray-900 dark:text-gray-100">
              {{ insight.meta.itemCount }}
            </dd>
          </div>
          <div class="flex justify-between">
            <dt class="text-gray-500 dark:text-gray-400">
              生成 trace
            </dt>
            <dd class="font-mono text-xs text-gray-700 dark:text-gray-300">
              {{ insight.traceId }}
            </dd>
          </div>
          <div class="flex justify-between">
            <dt class="text-gray-500 dark:text-gray-400">
              生成时间
            </dt>
            <dd class="font-mono text-xs text-gray-700 dark:text-gray-300">
              {{ insight.generated_at }}
            </dd>
          </div>
        </dl>
      </div>
    </section>

    <!-- ④ 分段 Markdown 内容 -->
    <section
      class="space-y-6"
      data-test="markdown-sections"
    >
      <div
        v-for="(sec, idx) in sections"
        :key="idx"
        :class="['rounded-xl border-2 bg-white p-6 dark:bg-gray-800', sec.tone]"
        :data-test="`section-${idx}`"
      >
        <h2 class="mb-4 flex items-center gap-3 text-xl font-bold text-gray-900 dark:text-gray-100">
          <span class="text-2xl">{{ sec.icon }}</span>
          <span>{{ sec.title }}</span>
        </h2>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div
          class="weekly-prose"
          :data-test="`section-body-${idx}`"
          v-html="renderBody(sec.body)"
        />
      </div>
    </section>

    <!-- ④b v1.1.39: GitHub 周报板块 (markdown 下方独立卡片; 旧周报无 meta.github 不渲染) -->
    <GitHubWeeklyCard
      v-if="insight.meta.github"
      :stat="insight.meta.github"
    />

    <!-- ⑤ Sticky 操作条 -->
    <div
      class="sticky bottom-4 z-10 mx-auto flex w-fit items-center gap-2 rounded-full border border-gray-200 bg-white/90 px-2 py-2 shadow-lg backdrop-blur dark:border-gray-700 dark:bg-gray-800/90"
      data-test="action-bar"
    >
      <button
        type="button"
        class="rounded-full px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
        data-test="action-back"
        @click="emit('back')"
      >
        ← 返回
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1 rounded-full bg-purple-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-purple-700"
        :class="copyState === 'copied' ? 'bg-emerald-600 hover:bg-emerald-700' : ''"
        data-test="copy-button"
        @click="copyMarkdown"
      >
        <span v-if="copyState === 'idle'">📋 复制 Markdown</span>
        <span v-else-if="copyState === 'copied'">✓ 已复制</span>
        <span v-else>✗ 失败</span>
      </button>
      <button
        type="button"
        class="rounded-full px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
        data-test="print-button"
        @click="printPage"
      >
        🖨 打印
      </button>
    </div>
  </article>
</template>

<style scoped>
/* 自定义 markdown typography — 比 prose 更细的视觉控制 */
.weekly-prose :deep(h1),
.weekly-prose :deep(h2),
.weekly-prose :deep(h3) {
  font-weight: 700;
  line-height: 1.3;
  color: rgb(17 24 39); /* gray-900 */
}
.dark .weekly-prose :deep(h1),
.dark .weekly-prose :deep(h2),
.dark .weekly-prose :deep(h3) {
  color: rgb(243 244 246); /* gray-100 */
}
.weekly-prose :deep(h3) {
  margin-top: 1.5rem;
  margin-bottom: 0.75rem;
  font-size: 1.05rem;
  color: rgb(124 58 237); /* purple-600 */
}
.dark .weekly-prose :deep(h3) {
  color: rgb(192 132 252); /* purple-400 */
}
.weekly-prose :deep(p) {
  margin: 0.75rem 0;
  line-height: 1.75;
  color: rgb(55 65 81); /* gray-700 */
}
.dark .weekly-prose :deep(p) {
  color: rgb(209 213 219); /* gray-300 */
}
.weekly-prose :deep(ul),
.weekly-prose :deep(ol) {
  margin: 0.75rem 0;
  padding-left: 1.5rem;
}
.weekly-prose :deep(li) {
  margin: 0.4rem 0;
  line-height: 1.7;
  color: rgb(55 65 81);
}
.dark .weekly-prose :deep(li) {
  color: rgb(209 213 219);
}
.weekly-prose :deep(ul li) {
  list-style-type: disc;
}
.weekly-prose :deep(ol li) {
  list-style-type: decimal;
}
.weekly-prose :deep(strong) {
  font-weight: 600;
  color: rgb(17 24 39);
}
.dark .weekly-prose :deep(strong) {
  color: rgb(243 244 246);
}
.weekly-prose :deep(a) {
  color: rgb(124 58 237); /* purple-600 */
  text-decoration: underline;
  text-underline-offset: 2px;
}
.weekly-prose :deep(a):hover {
  color: rgb(91 33 182); /* purple-800 */
}
.dark .weekly-prose :deep(a) {
  color: rgb(192 132 252); /* purple-400 */
}
.weekly-prose :deep(code) {
  padding: 0.1rem 0.3rem;
  border-radius: 0.25rem;
  background: rgb(243 244 246);
  font-family: ui-monospace, monospace;
  font-size: 0.9em;
}
.dark .weekly-prose :deep(code) {
  background: rgb(31 41 55);
}
.weekly-prose :deep(blockquote) {
  margin: 1rem 0;
  padding: 0.5rem 1rem;
  border-left: 4px solid rgb(124 58 237);
  background: rgb(243 232 255 / 0.4);
  color: rgb(55 65 81);
  font-style: italic;
}
.dark .weekly-prose :deep(blockquote) {
  background: rgb(88 28 135 / 0.2);
  color: rgb(209 213 219);
}

/* 打印样式: 隐藏操作条 + hero 简化 */
@media print {
  [data-test="action-bar"],
  [data-test="top-spotlight"] button {
    display: none !important;
  }
  [data-test="weekly-hero"] {
    background: rgb(124 58 237) !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
}
</style>