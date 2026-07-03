# 模块规格: M6-ui-weekly (Weekly Insight UI 组件)

> **模块**: M6-ui-weekly
> **依赖**: M3b (parser-weekly) + M4 (storage) + Vue 3
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §4.4

---

## 1. 输入依赖

- **M3b-parser-weekly** — `generateWeeklyInsight`, `getOrGenerateWeeklyInsight`
- **M4-storage** — WeeklyInsight 缓存
- **types/intel.ts** — `WeeklyInsight`
- **markdown-it** (M0 锁定依赖)

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/components/weekly/WeeklyCard.vue ===
interface WeeklyCardProps {
  insight: WeeklyInsight
  showMeta?: boolean    // 显示 itemCount / byCategory
}

// === src/components/weekly/WeeklyList.vue ===
defineProps<{
  insights: WeeklyInsight[]
  loading?: boolean
}>()
defineEmits<{
  (e: 'generate'): void         // 触发新周报生成
}>()

// === src/components/weekly/WeeklyDetail.vue ===
defineProps<{
  insight: WeeklyInsight
}>()

// === src/composables/useWeekly.ts ===
export interface UseWeeklyReturn {
  insights: Ref<WeeklyInsight[]>
  current: Ref<WeeklyInsight | null>
  loading: Ref<boolean>
  generate: () => Promise<WeeklyInsight>
  loadLatest: () => Promise<void>
}
export function useWeekly(): UseWeeklyReturn
```

---

## 3. 文件结构

```
src/components/weekly/
├── WeeklyCard.vue          # 单篇周报卡片 (列表用)
├── WeeklyList.vue          # 倒序周报列表
├── WeeklyDetail.vue        # 周报详情 (渲染 markdown)
├── WeeklyMeta.vue          # 周报元信息 (itemCount / byCategory / topItems)
└── CategoryBreakdown.vue   # L0-L4 数量分布条形图 (自写 SVG)
```

`src/composables/useWeekly.ts`

---

## 4. 关键实现细节

### 4.1 Markdown 渲染 (使用 markdown-it)

```typescript
// src/lib/utils/markdown.ts
import MarkdownIt from 'markdown-it'

const md = new MarkdownIt({
  html: false,        // 安全:不允许 HTML
  linkify: true,
  typographer: true,
  breaks: true
})

// 自定义链接 target=_blank
const defaultLinkOpen = md.renderer.rules.link_open!
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  const hrefIdx = token.attrIndex('href')
  if (hrefIdx >= 0) {
    const href = token.attrs![hrefIdx][1]
    if (href.startsWith('http')) {
      token.attrSet('target', '_blank')
      token.attrSet('rel', 'noopener noreferrer')
    }
  }
  return defaultLinkOpen(tokens, idx, options, env, self)
}

export function renderMarkdown(text: string): string {
  return md.render(text)
}
```

### 4.2 WeeklyDetail.vue (核心)

```vue
<template>
  <article class="weekly-detail max-w-3xl mx-auto p-6">
    <header class="mb-6">
      <h1 class="text-3xl font-bold mb-2">
        {{ formatDateRange(insight.weekStart, insight.weekEnd) }}
      </h1>
      <WeeklyMeta :meta="insight.meta" v-if="showMeta" />
    </header>
    
    <div 
      class="prose prose-lg max-w-none"
      v-html="renderedMarkdown"
    />
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { renderMarkdown } from '@/lib/utils/markdown'
import type { WeeklyInsight } from '@/types/intel'

const props = defineProps<{ insight: WeeklyInsight; showMeta?: boolean }>()

const renderedMarkdown = computed(() => renderMarkdown(props.insight.markdown))
</script>
```

### 4.3 CategoryBreakdown.vue (自写 SVG)

```vue
<template>
  <div class="space-y-1">
    <div 
      v-for="cat in categories" 
      :key="cat.key"
      class="flex items-center gap-2 text-xs"
    >
      <span :class="['w-12', cat.colorClass]">{{ cat.key }}</span>
      <div class="flex-1 h-2 bg-gray-200 rounded">
        <div 
          :class="['h-2', 'rounded', cat.barClass]"
          :style="{ width: `${(cat.count / max) * 100}%` }"
        />
      </div>
      <span class="w-8 text-right">{{ cat.count }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { IntelCategory } from '@/types/intel'

const props = defineProps<{
  byCategory: Record<IntelCategory, number>
}>()

const categories = computed(() => [
  { key: 'L0' as const, count: props.byCategory.L0, colorClass: 'text-purple-700', barClass: 'bg-purple-500' },
  { key: 'L1' as const, count: props.byCategory.L1, colorClass: 'text-blue-700',   barClass: 'bg-blue-500' },
  { key: 'L2' as const, count: props.byCategory.L2, colorClass: 'text-green-700',  barClass: 'bg-green-500' },
  { key: 'L3' as const, count: props.byCategory.L3, colorClass: 'text-orange-700', barClass: 'bg-orange-500' },
  { key: 'L4' as const, count: props.byCategory.L4, colorClass: 'text-red-700',    barClass: 'bg-red-500' }
])

const max = computed(() => Math.max(...categories.value.map(c => c.count), 1))
</script>
```

### 4.4 useWeekly.ts

```typescript
import { ref, computed } from 'vue'
import { generateWeeklyInsight, getOrGenerateWeeklyInsight } from '@/lib/parser-weekly'
import { createLogger } from '@/lib/debug-logger'

const log = createLogger('M6')

export function useWeekly() {
  const insights = ref<WeeklyInsight[]>([])
  const loading = ref(false)
  
  const loadLatest = async () => {
    loading.value = true
    try {
      // 拉最近 10 篇周报
      const all = await getAllWeeklyInsights(10)
      insights.value = all
    } finally {
      loading.value = false
    }
  }
  
  const generate = async () => {
    loading.value = true
    try {
      const fresh = await generateWeeklyInsight()
      insights.value = [fresh, ...insights.value]
      return fresh
    } finally {
      loading.value = false
    }
  }
  
  return {
    insights,
    current: computed(() => insights.value[0] ?? null),
    loading,
    generate,
    loadLatest
  }
}

// 临时实现,M4 完成后会提供
async function getAllWeeklyInsights(_n: number): Promise<WeeklyInsight[]> {
  return []  // M4 阶段补
}
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `WeeklyCard.test.ts` | 渲染 / 显示 meta |
| `WeeklyDetail.test.ts` | markdown 渲染 / 链接 target=_blank |
| `CategoryBreakdown.test.ts` | 5 个分类条形图 / max 计算 |
| `useWeekly.test.ts` | mock M3b → generate / loadLatest |
| `markdown.test.ts` | 普通文本 / 链接 / 代码块 / 列表 |

**覆盖目标**: 组件 ≥ 70%,composable ≥ 85%

---

## 6. 已知坑

- **markdown-it html: false** 防止 XSS,但失去富文本能力 (v1 够用)
- **代码块** LLM 偶尔会输出代码,需要 ``` 包裹
- **图片** v1 不渲染,留给 v2
- **目录 (TOC)** 不实现
- **数学公式** 不实现
- **生成失败** LLM 偶尔返回空,需 retry
- **缓存** 同一周多次生成会浪费配额,M3b 有缓存机制

---

## 7. 自检清单

```
□ 5 个组件 + 1 个 composable 按 §3 布局
□ markdown 渲染安全 (html: false, target=_blank, rel=noopener)
□ CategoryBreakdown 5 分类全显示
□ ?debug=M6 时能看到 generate 流程
□ 单测覆盖各种渲染 case
□ docs/handoff/M6-ui-weekly.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/components/weekly/*.vue` (5 个) + `composables/useWeekly.ts` + `lib/utils/markdown.ts` |
| 测试 | `tests/unit/components/weekly/*.test.ts` |
| Handoff | `docs/handoff/M6-ui-weekly.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.4 Weekly Insight 展示
>
> **下一步**: M5 + M6 + M7 都完成后,才能开 M9 (views)