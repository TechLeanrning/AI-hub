# 模块规格: M5-ui-intel (Daily Brief UI 组件)

> **模块**: M5-ui-intel
> **依赖**: M3 (parser) + M4 (storage) + Vue 3 + Pinia
> **预估工期**: 1 天
> **关联**: PRD v1.4 §4.4 §14.1

---

## 1. 输入依赖

- **M3-parser** — `classify` (用于触发新的解析)
- **M4-storage** — `getIntelItemsInRange`, `enqueueRawItem`, `getQueueStats`
- **M2a/M2b** — Source 实例 (用于触发抓取)
- **types/intel.ts** — `IntelItem`
- **M8-stores** (循环依赖:本模块用 store,store 用本模块的 setter) — 通过 composable 解决

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/components/intel/IntelCard.vue ===
// 通用 props,可在多处复用
interface IntelCardProps {
  item: IntelItem
  expanded?: boolean
  showActions?: boolean    // 显示 "查看原文 / 调整分数 / 分享" 按钮
}
defineEmits<{
  (e: 'score-override', value: number): void
  (e: 'open-detail', id: string): void
}>()

// === src/components/intel/IntelList.vue ===
interface IntelListProps {
  items: IntelItem[]
  loading?: boolean
  emptyMessage?: string
  showFilter?: boolean     // 显示分类/时间过滤
}
defineEmits<{
  (e: 'fetch'): void       // 触发抓取
  (e: 'item-click', id: string): void
}>()

// === src/components/intel/CategoryBadge.vue ===
interface CategoryBadgeProps {
  category: IntelCategory  // 'L0' | 'L1' | 'L2' | 'L3' | 'L4'
  size?: 'sm' | 'md' | 'lg'
}

// === src/components/intel/RefreshButton.vue ===
defineEmits<{
  (e: 'fetch'): void
  (e: 'queue-stats', stats: QueueStats): void
}>()

// === src/composables/useIntel.ts ===
export interface UseIntelReturn {
  items: Ref<IntelItem[]>
  loading: Ref<boolean>
  fetch: () => Promise<void>
  filter: (cat?: IntelCategory) => IntelItem[]
  overrideScore: (id: string, newScore: number) => Promise<void>
  refresh: () => Promise<void>
}
export function useIntel(): UseIntelReturn
```

---

## 3. 文件结构

```
src/components/intel/
├── IntelCard.vue             # 单条情报卡片
├── IntelList.vue             # 列表 (Daily Brief 主要组件)
├── CategoryBadge.vue         # L0-L4 颜色徽章
├── ScoreIndicator.vue        # 分数可视化 (圆点/星星)
├── RefreshButton.vue         # "抓取"按钮 + 队列状态展示
├── QueueStatusPanel.vue      # 待解析队列状态 (Settings 可见)
└── FilterBar.vue             # 分类/时间/分数过滤
```

`src/composables/useIntel.ts` — 业务逻辑封装 (Pinia store + 调用 M3/M4)

---

## 4. 关键实现细节

### 4.1 颜色系统 (Tailwind)

```typescript
// src/components/intel/category-colors.ts
export const CATEGORY_COLORS: Record<IntelCategory, { bg: string; text: string; ring: string }> = {
  L0: { bg: 'bg-purple-100', text: 'text-purple-900', ring: 'ring-purple-500' },
  L1: { bg: 'bg-blue-100',   text: 'text-blue-900',   ring: 'ring-blue-500' },
  L2: { bg: 'bg-green-100',  text: 'text-green-900',  ring: 'ring-green-500' },
  L3: { bg: 'bg-orange-100', text: 'text-orange-900', ring: 'ring-orange-500' },
  L4: { bg: 'bg-red-100',    text: 'text-red-900',    ring: 'ring-red-500' }
}
```

### 4.2 IntelCard.vue 关键 props

```vue
<template>
  <article 
    :class="['intel-card', 'rounded-lg', 'p-4', 'border', 'hover:shadow-md', 'transition', 'cursor-pointer']"
    @click="$emit('open-detail', item.id)"
  >
    <header class="flex items-center gap-2 mb-2">
      <CategoryBadge :category="item.category" size="sm" />
      <ScoreIndicator :score="displayScore" />
      <time class="text-xs text-gray-500 ml-auto">{{ formatRelative(item.published_at) }}</time>
    </header>
    
    <h3 class="font-semibold text-base mb-1">{{ item.title }}</h3>
    <p class="text-sm text-gray-700 mb-2">{{ item.summary }}</p>
    
    <div v-if="expanded" class="mt-2 pt-2 border-t border-gray-200">
      <p class="text-sm text-gray-600 italic mb-2">{{ item.why_it_matters }}</p>
      <a :href="item.url" target="_blank" class="text-xs text-blue-600 hover:underline">
        原文 ↗
      </a>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { IntelItem } from '@/types/intel'

const props = defineProps<IntelCardProps>()

const displayScore = computed(() => 
  props.item.user_score_override ?? props.item.score
)
</script>
```

### 4.3 IntelList.vue 关键行为

```vue
<script setup lang="ts">
import { useIntel } from '@/composables/useIntel'

const { items, loading, fetch, filter, refresh } = useIntel()

const filtered = computed(() => {
  if (selectedCategory.value) {
    return items.value.filter(i => i.category === selectedCategory.value)
  }
  return items.value
})

const sorted = computed(() => 
  [...filtered.value].sort((a, b) => 
    (b.user_score_override ?? b.score) - (a.user_score_override ?? a.score)
  )
)

const top10 = computed(() => sorted.value.slice(0, 10))
const showAll = ref(false)
const displayed = computed(() => showAll.value ? sorted.value : top10.value)
</script>

<template>
  <section>
    <header class="flex items-center justify-between mb-4">
      <h2 class="text-2xl font-bold">Daily Brief</h2>
      <RefreshButton @fetch="fetch" />
    </header>
    
    <FilterBar v-model:category="selectedCategory" />
    
    <div v-if="loading" class="space-y-2">
      <IntelCardSkeleton v-for="i in 3" :key="i" />
    </div>
    
    <div v-else-if="displayed.length === 0" class="text-center py-8 text-gray-500">
      {{ emptyMessage ?? '暂无数据,点上方"刷新"试试' }}
    </div>
    
    <div v-else class="space-y-3">
      <IntelCard 
        v-for="item in displayed" 
        :key="item.id" 
        :item="item"
        :show-actions="true"
        @open-detail="(id) => $router.push(`/insight/${id}`)"
      />
    </div>
    
    <button 
      v-if="!showAll && sorted.length > 10"
      @click="showAll = true"
      class="mt-4 w-full py-2 text-sm text-gray-600 hover:text-gray-900"
    >
      展开全部 ({{ sorted.length - 10 }} 条)
    </button>
  </section>
</template>
```

### 4.4 useIntel.ts (composable)

```typescript
import { ref, computed } from 'vue'
import { useIntelStore } from '@/stores/intel.store'
import { classify } from '@/lib/parser-classify'
import { enqueueRawItem, getIntelItemsInRange } from '@/lib/storage-cache'
import { createLogger } from '@/lib/debug-logger'

const log = createLogger('M5')

export function useIntel() {
  const store = useIntelStore()
  const loading = ref(false)
  
  const fetch = async () => {
    loading.value = true
    try {
      // 1. 触发所有 source 抓取 → 入队
      // (具体 source 在 M8 stores 调度)
      await store.triggerFetch()
      
      // 2. 加载已分类的情报
      const items = await getIntelItemsInRange(
        new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        new Date().toISOString()
      )
      store.setItems(items)
    } finally {
      loading.value = false
    }
  }
  
  const filter = (cat?: IntelCategory) => {
    if (!cat) return store.items
    return store.items.filter(i => i.category === cat)
  }
  
  const overrideScore = async (id: string, newScore: number) => {
    await store.overrideScore(id, newScore)
  }
  
  return {
    items: computed(() => store.items),
    loading,
    fetch,
    filter,
    overrideScore,
    refresh: fetch
  }
}
```

### 4.5 RefreshButton 集成队列状态

```vue
<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { getQueueStats } from '@/lib/storage-queue'

const queueStats = ref({ pending: 0, processing: 0, done: 0, failed: 0, total: 0 })

const refresh = async () => {
  await fetchFn()
  queueStats.value = await getQueueStats()
}

onMounted(async () => {
  queueStats.value = await getQueueStats()
})
</script>

<template>
  <div class="flex items-center gap-2">
    <button 
      @click="refresh"
      :disabled="loading"
      class="px-3 py-1 bg-blue-500 text-white rounded-md hover:bg-blue-600 disabled:opacity-50"
    >
      {{ loading ? '抓取中…' : '🔄 刷新' }}
    </button>
    
    <div v-if="queueStats.pending > 0" class="text-xs text-gray-600">
      待解析 {{ queueStats.pending }} 条
    </div>
  </div>
</template>
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `IntelCard.test.ts` | 渲染 / 显示 score / click 事件 / expanded 模式 |
| `CategoryBadge.test.ts` | 5 个分类颜色正确 |
| `useIntel.test.ts` | mock store → fetch / filter / overrideScore |
| `IntelList.test.ts` | 加载/空/Top 10/展开全部 |

**工具**: @vue/test-utils (M0 锁定) + happy-dom (M0 锁定)

**覆盖目标**: 组件 ≥ 70%,composable ≥ 85%

---

## 6. 已知坑

- **响应式数据** Pinia store 修改后组件必须自动更新 (用 ref / computed 包裹)
- **卡片 hover** 不能影响布局,避免抖动
- **空状态** 必显示提示,不能空白
- **长 title** 截断 + 展开,不能溢出
- **时间显示** 用 dayjs relative (例:"3 小时前")
- **分类徽章** 颜色对比度要够 (WCAG AA)
- **performance** 列表 100+ 条时,需用 v-memo 或虚拟滚动 (v2)

---

## 7. 自检清单

```
□ 7 个组件文件按 §3 布局
□ useIntel composable 单测通过
□ ?debug=M5 时能看到 fetch 流程
□ 单测覆盖:渲染 / 交互 / 空状态 / 加载态
□ docs/handoff/M5-ui-intel.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/components/intel/*.vue` (7 个) + `src/composables/useIntel.ts` |
| 测试 | `tests/unit/components/intel/*.test.ts` |
| Handoff | `docs/handoff/M5-ui-intel.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.4 信息展示、§3.1 路由
>
> **下一步**: M5 + M6 + M7 都完成后,才能开 M9 (views)