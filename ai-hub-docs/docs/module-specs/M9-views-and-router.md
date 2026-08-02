# 模块规格: M9-views-and-router (视图 + 路由装配)

> **模块**: M9-views-and-router
> **依赖**: M5 + M6 + M7 + M8 (装配层)
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §3.1 §6.1

---

## 1. 输入依赖

- **M5-ui-intel** — `<IntelList />` 等组件
- **M6-ui-weekly** — `<WeeklyList />` 等组件
- **M7-ui-infra** — `<QuotaCard />` 等组件
- **M8-stores** — 所有 store
- **Vue Router 4** (M0 锁定)
- **AppHeader / AppSidebar** 公共布局组件 (M0 提供)

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/router/index.ts ===
export const router: Router

// 路由表 (PRD §3.1)
const routes: RouteRecordRaw[] = [
  { path: '/',         name: 'home',     component: () => import('@/views/HomeView.vue') },
  { path: '/brief',    name: 'brief',    component: () => import('@/views/BriefView.vue') },
  { path: '/weekly',   name: 'weekly',   component: () => import('@/views/WeeklyView.vue') },
  { path: '/infra',    name: 'infra',    component: () => import('@/views/InfraView.vue') },
  { path: '/insight/:id', name: 'insight', component: () => import('@/views/InsightDetailView.vue') },
  { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
  // v1.1.41: 管理员登录页 (刷新按钮 gating 入口)
  { path: '/login',    name: 'login',    component: () => import('@/views/LoginView.vue') },
  { path: '/about',    name: 'about',    component: () => import('@/views/AboutView.vue') }
]
```

```typescript
// === src/views/HomeView.vue (默认首页 = BriefView 重定向) ===
// 简单包装 BriefView + 欢迎语

// === src/views/BriefView.vue ===
// 装配 IntelList + RefreshButton + FilterBar

// === src/views/WeeklyView.vue ===
// 装配 WeeklyList + Generate 按钮

// === src/views/InfraView.vue ===
// 装配 QuotaCard x2 + PricingCard 列表 + Timeline

// === src/views/InsightDetailView.vue ===
// 单条情报详情,使用 IntelCard 展开模式

// === src/views/SettingsView.vue ===
// 装配 ConfigForm + DebugPanel (M0 已建)

// === src/views/AboutView.vue ===
// 静态页面,介绍项目
```

---

## 3. 文件结构

```
src/router/
└── index.ts

src/views/
├── HomeView.vue              # 默认重定向到 /brief
├── BriefView.vue
├── WeeklyView.vue
├── InfraView.vue
├── InsightDetailView.vue
├── SettingsView.vue
└── AboutView.vue
```

---

## 4. 关键实现细节

### 4.1 router/index.ts (完整配置)

```typescript
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('@/views/HomeView.vue')
  },
  {
    path: '/brief',
    name: 'brief',
    component: () => import('@/views/BriefView.vue'),
    meta: { title: 'Daily Brief' }
  },
  {
    path: '/weekly',
    name: 'weekly',
    component: () => import('@/views/WeeklyView.vue'),
    meta: { title: 'Weekly Insight' }
  },
  {
    path: '/infra',
    name: 'infra',
    component: () => import('@/views/InfraView.vue'),
    meta: { title: 'Infra Watch' }
  },
  {
    path: '/insight/:id',
    name: 'insight',
    component: () => import('@/views/InsightDetailView.vue'),
    meta: { title: '情报详情' }
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/views/SettingsView.vue'),
    meta: { title: '设置' }
  },
  {
    path: '/about',
    name: 'about',
    component: () => import('@/views/AboutView.vue'),
    meta: { title: '关于' }
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundView.vue')
  }
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    return { top: 0 }
  }
})

// 全局标题更新
router.afterEach((to) => {
  const baseTitle = 'AI Hub'
  document.title = to.meta.title ? `${to.meta.title} · ${baseTitle}` : baseTitle
})
```

### 4.2 App.vue (根布局)

```vue
<template>
  <div :class="['min-h-screen', themeClass]">
    <AppHeader />
    <div class="flex">
      <AppSidebar v-if="!isMobile" />
      <main class="flex-1 container mx-auto px-4 py-6 max-w-5xl">
        <router-view v-slot="{ Component }">
          <component :is="Component" />
        </router-view>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useConfigStore } from '@/stores/config.store'
import { useUIStore } from '@/stores/ui.store'

const config = useConfigStore()
const ui = useUIStore()

const themeClass = computed(() => {
  if (config.theme === 'auto') {
    return 'bg-white text-gray-900 dark:bg-gray-900 dark:text-gray-100'
  }
  return config.theme === 'dark' 
    ? 'dark bg-gray-900 text-gray-100' 
    : 'bg-white text-gray-900'
})

const isMobile = ref(false)
onMounted(() => {
  isMobile.value = window.innerWidth < 768
})
</script>
```

### 4.3 HomeView.vue (重定向到 brief)

```vue
<template>
  <div>
    <h1 class="text-3xl font-bold mb-2">AI Hub</h1>
    <p class="text-gray-600 mb-6">精选 AI 行业情报,每天 10 条</p>
    <router-link 
      to="/brief" 
      class="inline-block px-4 py-2 bg-blue-500 text-white rounded-md hover:bg-blue-600"
    >
      进入 Daily Brief →
    </router-link>
  </div>
</template>
```

### 4.4 BriefView.vue (核心装配)

```vue
<template>
  <div>
    <IntelList 
      :items="store.items"
      :loading="store.loading"
      empty-message="暂无情报,点上方'刷新'按钮触发抓取"
      :show-filter="true"
      @fetch="handleFetch"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useIntelStore } from '@/stores/intel.store'
import { createLogger } from '@/lib/debug-logger'

const store = useIntelStore()
const log = createLogger('M9-brief')

async function handleFetch() {
  log.info('fetch triggered from UI')
  await store.triggerFetch()
}

onMounted(async () => {
  await store.loadFromStorage()
})
</script>
```

### 4.5 WeeklyView.vue

```vue
<template>
  <div class="space-y-4">
    <header class="flex items-center justify-between">
      <h1 class="text-2xl font-bold">Weekly Insight</h1>
      <button 
        @click="generate" 
        :disabled="store.loading"
        class="px-3 py-1 bg-blue-500 text-white rounded-md hover:bg-blue-600 disabled:opacity-50"
      >
        {{ store.loading ? '生成中…' : '🪄 生成本周' }}
      </button>
    </header>
    
    <WeeklyList :insights="store.insights" :loading="store.loading" />
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useWeeklyStore } from '@/stores/weekly.store'

const store = useWeeklyStore()

async function generate() {
  await store.generate()
}

onMounted(() => store.loadAll())
</script>
```

### 4.6 InfraView.vue

```vue
<template>
  <div class="space-y-6">
    <header class="flex items-center justify-between">
      <h1 class="text-2xl font-bold">Infra Watch</h1>
      <RefreshPricingButton @refresh="store.refresh" />
    </header>
    
    <section class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <QuotaCard provider="ark" :used="store.arkQuota.used" :total="store.arkQuota.total" :reset-at="store.arkQuota.resetAt" />
      <QuotaCard provider="minimax" :used="store.minimaxQuota.used" :total="store.minimaxQuota.total" />
    </section>
    
    <section>
      <h2 class="text-lg font-semibold mb-3">火山方舟 价格</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        <PricingCard 
          v-for="p in store.arkPricing" 
          :key="`${p.vendor}:${p.model}`" 
          :record="p" 
        />
      </div>
    </section>
    
    <section>
      <h2 class="text-lg font-semibold mb-3">Minimax Plus 价格</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        <PricingCard 
          v-for="p in store.minimaxPricing" 
          :key="`${p.vendor}:${p.model}`" 
          :record="p" 
        />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useInfraStore } from '@/stores/infra.store'

const store = useInfraStore()
onMounted(() => store.refresh())
</script>
```

### 4.7 InsightDetailView.vue

```vue
<template>
  <div v-if="item">
    <button @click="$router.back()" class="text-sm text-gray-600 hover:underline mb-4">
      ← 返回
    </button>
    
    <article class="prose max-w-none">
      <header class="mb-4">
        <div class="flex items-center gap-2 mb-2">
          <CategoryBadge :category="item.category" />
          <ScoreIndicator :score="item.user_score_override ?? item.score" />
        </div>
        <h1 class="text-2xl font-bold">{{ item.title }}</h1>
        <p class="text-sm text-gray-500">
          {{ formatDate(item.published_at) }} · {{ item.source }}
        </p>
      </header>
      
      <p class="text-base">{{ item.summary }}</p>
      
      <div class="my-6 p-4 bg-blue-50 border-l-4 border-blue-500 rounded">
        <h3 class="font-semibold text-sm mb-2">为什么重要</h3>
        <p class="text-sm">{{ item.why_it_matters }}</p>
      </div>
      
      <div class="my-4">
        <h3 class="text-sm font-semibold mb-2">影响领域</h3>
        <div class="flex gap-2">
          <span 
            v-for="area in item.impact_area" 
            :key="area"
            class="px-2 py-1 bg-gray-100 text-xs rounded"
          >{{ area }}</span>
        </div>
      </div>
      
      <a :href="item.url" target="_blank" rel="noopener noreferrer" 
         class="text-blue-600 hover:underline">
        查看原文 ↗
      </a>
    </article>
  </div>
  <div v-else class="text-center py-8 text-gray-500">
    加载中...
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { getIntelItemsInRange } from '@/lib/storage-cache'
import type { IntelItem } from '@/types/intel'

const route = useRoute()
const item = ref<IntelItem | null>(null)

onMounted(async () => {
  const id = route.params.id as string
  // 简化:从最近 7 天数据里找
  const all = await getIntelItemsInRange(
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    new Date().toISOString()
  )
  item.value = all.find(i => i.id === id) ?? null
})
</script>
```

### 4.8 SettingsView.vue

```vue
<template>
  <div class="space-y-6">
    <h1 class="text-2xl font-bold">设置</h1>
    
    <ConfigForm />           <!-- 来自 M-debug -->
    
    <details class="border rounded-lg p-4">
      <summary class="cursor-pointer font-semibold">🐛 调试</summary>
      <DebugPanel class="mt-4" />
    </details>
  </div>
</template>
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `router.test.ts` | 路由表 / 懒加载 / 404 / 标题 |
| `BriefView.test.ts` | 装配正确 / fetch 触发 |
| `WeeklyView.test.ts` | 装配正确 / generate 触发 |
| `InfraView.test.ts` | 装配正确 / 2 个 QuotaCard + 2 组 PricingCard |
| `InsightDetailView.test.ts` | 路由 param → 加载 → 渲染 |
| `App.test.ts` | 主题切换 / sidebar 折叠 |

**覆盖目标**: views ≥ 60% (UI 测试重渲染而非行为),router ≥ 80%

---

## 6. 已知坑

- **路由懒加载** 必须用 `() => import()`,首屏体积才小
- **App.vue 主题** `dark:` 前缀需要 Tailwind 配合 (M0 已配)
- **InsightDetailView v1 简化** 实际是全表扫描找 ID,v2 加索引
- **404 页面** 必须有 (PRD 没列,加上保险)
- **scrollBehavior** 切换页面自动滚到顶
- **router meta** title 字段在 PRD 路由设计里有,实现时严格遵守
- **首次加载** 路由前要把 store 初始化好,否则 view 拿到空数据

---

## 7. 自检清单

```
□ 7 个 view + 1 个 router 文件按 §3 布局
□ 路由懒加载
□ 404 兜底
□ ?debug=* 全链路贯通
□ HomeView 引导到 /brief
□ Settings 接入 DebugPanel
□ docs/handoff/M9-views-and-router.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/router/index.ts` + `src/views/*.vue` (7 个) |
| 测试 | `tests/unit/views/*.test.ts` |
| Handoff | `docs/handoff/M9-views-and-router.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §3.1 Sitemap
>
> **完成标志**: 全部 M0-M9 实施完,产品可以跑通 "刷新 → 分类 → 评分 → 展示" 完整链路