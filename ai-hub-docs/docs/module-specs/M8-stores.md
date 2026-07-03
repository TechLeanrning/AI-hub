# 模块规格: M8-stores (Pinia 状态管理)

> **模块**: M8-stores
> **依赖**: M3 + M4 + M5/M6/M7 (循环) + Pinia
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §1.4 §6.1

---

## 1. 输入依赖

- **M3-parser** — `classify`
- **M4-storage** — 所有 storage 函数
- **M2a/M2b** — Source 实例 (供 fetch 调度)
- **M1d** — `llm` (供 weekly 触发)
- **types/intel.ts**
- **Pinia** (M0 锁定依赖)

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/stores/intel.store.ts ===
export const useIntelStore = defineStore('intel', () => {
  // state
  const items = ref<IntelItem[]>([])
  const loading = ref(false)
  const lastFetchAt = ref<string | null>(null)
  
  // actions
  async function triggerFetch(): Promise<void>          // 调所有 source → 入队
  async function loadFromStorage(): Promise<void>      // 从 IndexedDB 加载
  async function overrideScore(id: string, newScore: number): Promise<void>
  async function classifyPending(limit?: number): Promise<number>   // 从队列消费
  function filterByCategory(cat?: IntelCategory): IntelItem[]
  
  return { items, loading, lastFetchAt, triggerFetch, loadFromStorage, overrideScore, classifyPending, filterByCategory }
})

// === src/stores/weekly.store.ts ===
export const useWeeklyStore = defineStore('weekly', () => {
  const insights = ref<WeeklyInsight[]>([])
  const current = computed(() => insights.value[0] ?? null)
  const loading = ref(false)
  
  async function loadAll(): Promise<void>
  async function generate(): Promise<WeeklyInsight>
  async function getById(id: string): Promise<WeeklyInsight | null>
  
  return { insights, current, loading, loadAll, generate, getById }
})

// === src/stores/infra.store.ts ===
export const useInfraStore = defineStore('infra', () => {
  const arkPricing = ref<PricingRecord[]>([])
  const minimaxPricing = ref<PricingRecord[]>([])
  const arkQuota = ref({ used: 0, total: 20000, resetAt: undefined as string | undefined })
  const minimaxQuota = ref({ used: 0, total: 100 })
  const loading = ref(false)
  
  async function refresh(): Promise<void>
  function getPriceChanges(days?: number): PricingRecord[]
  
  return { arkPricing, minimaxPricing, arkQuota, minimaxQuota, loading, refresh, getPriceChanges }
})

// === src/stores/config.store.ts ===
export const useConfigStore = defineStore('config', () => {
  // 用户配置 (主题 / 抓取频率 / 重要性阈值)
  const theme = ref<'light' | 'dark' | 'auto'>('auto')
  const fetchInterval = ref<1 | 3 | 6 | 12 | 'manual'>(3)
  const importanceThreshold = ref(6.0)
  const enabledSources = ref<Record<string, boolean>>({...})
  const defaultModel = ref<'auto' | string>('auto')
  
  // 持久化到 LocalStorage
  watch(theme, () => saveToLocalStorage(), { deep: true })
  // ... 其他
  
  return { theme, fetchInterval, importanceThreshold, enabledSources, defaultModel }
})

// === src/stores/ui.store.ts ===
export const useUIStore = defineStore('ui', () => {
  const sidebarOpen = ref(false)
  const debugPanelOpen = ref(false)
  const theme = computed(() => useConfigStore().theme)
  function toggleSidebar(): void
  function toggleDebugPanel(): void
  return { sidebarOpen, debugPanelOpen, theme, toggleSidebar, toggleDebugPanel }
})

// === src/stores/debug.store.ts (M0 已建) ===
export const useDebugStore = defineStore('debug', () => {
  const flags = ref<DebugFlags>(parseDebugFlags(window.location.search))
  const shouldLog = (m: string) => /* ... */
  return { flags, shouldLog }
})
```

---

## 3. 文件结构

```
src/stores/
├── intel.store.ts
├── weekly.store.ts
├── infra.store.ts
├── config.store.ts
├── ui.store.ts
└── debug.store.ts         (M0 已建)
```

---

## 4. 关键实现细节

### 4.1 intel.store.ts (核心)

**关键方法: triggerFetch** (调度所有 source → 入队):

```typescript
import { hackerNewsSource, githubTrendingSource, arxivSource, officialBlogsSource } from '@/lib/sources-direct'
import { searchTemplates, searchByTemplate } from '@/lib/sources-llm-search'
import { enqueueRawItem, getNextQueued, markProcessing, markDone, markFailed, getQueueStats } from '@/lib/storage-queue'
import { setCachedIntel } from '@/lib/storage-cache'
import { classify } from '@/lib/parser-classify'
import { useDebugStore } from './debug.store'
import { useConfigStore } from './config.store'
import { createLogger } from '@/lib/debug-logger'
import { withTrace, newTraceId } from '@/lib/debug-trace'

const log = createLogger('M8-intel')

export const useIntelStore = defineStore('intel', () => {
  const items = ref<IntelItem[]>([])
  const loading = ref(false)
  const lastFetchAt = ref<string | null>(null)
  
  const config = useConfigStore()
  
  async function triggerFetch(): Promise<void> {
    const traceId = newTraceId()
    loading.value = true
    
    await withTrace(traceId, async () => {
      log.info('triggerFetch start', { traceId })
      
      // 1. 拉取所有 enabled 的 source
      const sources = [
        config.enabledSources.hn ? hackerNewsSource : null,
        config.enabledSources.github ? githubTrendingSource : null,
        config.enabledSources.arxiv ? arxivSource : null,
        config.enabledSources.blogs ? officialBlogsSource : null
      ].filter(Boolean)
      
      const since = new Date(Date.now() - config.fetchInterval * 60 * 60 * 1000)
      const allRaw: RawItem[] = []
      
      for (const source of sources) {
        try {
          const raw = await source!.fetch(since)
          allRaw.push(...raw)
          log.info(`source ${source!.id} done`, { count: raw.length, traceId })
        } catch (err) {
          log.error(`source ${source!.id} failed`, { err: String(err), traceId })
        }
      }
      
      log.info('all sources done', { totalRaw: allRaw.length, traceId })
      
      // 2. 入队 (日限流,M4 自动处理)
      for (const raw of allRaw) {
        // 优先级:score 高优先 (但这里没 score,先默认 5)
        await enqueueRawItem(raw, 5)
      }
      
      // 3. 消费 1 条 (日限流)
      const consumed = await consumeOne(traceId)
      
      // 4. 加载
      await loadFromStorage()
      
      lastFetchAt.value = new Date().toISOString()
      log.info('triggerFetch done', { 
        enqueued: allRaw.length, 
        consumed, 
        traceId 
      })
    })
    
    loading.value = false
  }
  
  async function consumeOne(traceId: string): Promise<number> {
    const queue = await getNextQueued(1)
    if (queue.length === 0) return 0
    
    const item = queue[0]
    await markProcessing(item.id)
    
    try {
      const { intelItems, failed } = await classify([item.raw], { traceId })
      
      for (const intel of intelItems) {
        await setCachedIntel(intel)
      }
      for (const f of failed) {
        await markFailed(item.id, 'classify failed')
        return 0
      }
      
      await markDone(item.id)
      log.info('consumed one', { id: item.id, traceId })
      return 1
    } catch (err) {
      await markFailed(item.id, String(err))
      log.error('consume failed', { err: String(err), traceId })
      return 0
    }
  }
  
  async function loadFromStorage(): Promise<void> {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const cached = await getIntelItemsInRange(since, new Date().toISOString())
    items.value = cached
  }
  
  async function overrideScore(id: string, newScore: number): Promise<void> {
    const item = items.value.find(i => i.id === id)
    if (!item) return
    item.user_score_override = newScore
    await setCachedIntel(item)  // 持久化
  }
  
  function filterByCategory(cat?: IntelCategory): IntelItem[] {
    if (!cat) return items.value
    return items.value.filter(i => i.category === cat)
  }
  
  async function classifyPending(limit = 1): Promise<number> {
    // 用于"补处理"按钮
    const queue = await getNextQueued(limit)
    let count = 0
    for (const item of queue) {
      const ok = await consumeOne(newTraceId())
      if (ok) count++
    }
    return count
  }
  
  return {
    items, loading, lastFetchAt,
    triggerFetch, loadFromStorage, overrideScore, classifyPending, filterByCategory
  }
})
```

### 4.2 config.store.ts (用户配置)

```typescript
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

const STORAGE_KEY = 'ai-hub:config'

export const useConfigStore = defineStore('config', () => {
  const theme = ref<'light' | 'dark' | 'auto'>('auto')
  const fetchInterval = ref<1 | 3 | 6 | 12 | 'manual'>(3)
  const importanceThreshold = ref(6.0)
  const enabledSources = ref<Record<string, boolean>>({
    hn: true,
    github: true,
    arxiv: true,
    blogs: true
  })
  const defaultModel = ref<'auto' | string>('auto')
  
  // 从 LocalStorage 加载
  const saved = localStorage.getItem(STORAGE_KEY)
  if (saved) {
    try {
      const parsed = JSON.parse(saved)
      Object.assign(theme.value, parsed.theme)
      // ...
    } catch { /* ignore */ }
  }
  
  // 自动持久化
  watch([theme, fetchInterval, importanceThreshold, enabledSources, defaultModel], 
    () => saveToLocalStorage(), { deep: true })
  
  function saveToLocalStorage() {
    const data = {
      theme: theme.value,
      fetchInterval: fetchInterval.value,
      importanceThreshold: importanceThreshold.value,
      enabledSources: enabledSources.value,
      defaultModel: defaultModel.value
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  }
  
  return {
    theme, fetchInterval, importanceThreshold, enabledSources, defaultModel
  }
})
```

### 4.3 debug.store.ts (M0 已建,这里补细节)

```typescript
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { parseDebugFlags, type DebugFlags } from '@/lib/debug-url'

export const useDebugStore = defineStore('debug', () => {
  const flags = ref<DebugFlags>(parseDebugFlags(window.location.search))
  
  // 监听 popstate
  window.addEventListener('popstate', () => {
    flags.value = parseDebugFlags(window.location.search)
  })
  
  // 包装 history.pushState / replaceState
  // (vue-router 调用时同步)
  const originalPush = history.pushState.bind(history)
  history.pushState = function(...args) {
    originalPush(...args)
    flags.value = parseDebugFlags(window.location.search)
  }
  
  function shouldLog(module: string): boolean {
    return shouldLogModule(module, flags.value)
  }
  
  return { flags, shouldLog }
})
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `intel.store.test.ts` | triggerFetch 顺序 / 失败降级 / overrideScore 持久化 |
| `weekly.store.test.ts` | generate 调用 M3b / loadAll |
| `infra.store.test.ts` | refresh 拉价格 + 检测变化 |
| `config.store.test.ts` | 默认值 / LocalStorage 读写 / watch 触发 |
| `ui.store.test.ts` | toggle 状态 |
| `debug.store.test.ts` | URL 变化同步 / shouldLog 通配 |

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **循环依赖** M8 ↔ M5/M6/M7 → M8 只 import lib/* 和 types/*,不 import components
- **Pinia setup syntax** 用 `defineStore('id', () => {...})` 而非 options 风格
- **watch + deep: true** 性能开销,小数据 OK
- **localStorage 容量** 5-10MB 上限,配置数据小,够用
- **SSR** v1 不做 SSR,localStorage 存在
- **Store 类型导出** `defineStore` 不会自动 export type,需要时手动 `export type`

---

## 7. 自检清单

```
□ 5 个新 store (intel / weekly / infra / config / ui) + 1 个 M0 已建 (debug)
□ triggerFetch 单测覆盖:多 source / 失败降级 / 入队 / 消费
□ config.store LocalStorage 持久化生效
□ ?debug=M8 时能看到 triggerFetch 完整流程
□ docs/handoff/M8-stores.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/stores/*.ts` (5 个) |
| 测试 | `tests/unit/stores/*.test.ts` (5 个) |
| Handoff | `docs/handoff/M8-stores.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §6.1 技术栈 (Pinia)
>
> **下一步**: M8 完成后,才能开 M9 (views) — views 用 store