# 模块规格: M8-stores (Pinia 状态管理, v1.1.5)

> **模块**: M8-stores
> **依赖**: M3 + M4 + M5/M6/M7 (循环) + Pinia
> **预估工期**: 0.5 天 (v1.1.5 微调 ~10 行注释, 接口稳定)
> **关联**: PRD v1.4 §1.4 §6.1 · proposal `2026-07-14-infra-ranking-v4.md` v1.1.5 (supersedes v3)

---

## 1. 输入依赖

- **M3-parser** — `classify`
- **M4-storage** — 所有 storage 函数
- **M2a/M2b/M2c** — Source 实例 (hackerNewsSource / githubTrendingSource / arxivSource / officialBlogsSource / llmRankingSource / llmCampaignsSource / llmPricingSource)
- **M1d** — `llm` (供 weekly 触发)
- **types/intel.ts**
- **types/source.ts** (v1.1.5) — `ModelRanking` (字段 `score` 替代 `position`) + `VendorCampaign` (link 校验放宽) + `PricingRecord` (meta.source v1.1.5)
- **Pinia** (M0 锁定依赖)

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/stores/intel.store.ts ===
export const useIntelStore = defineStore('intel', () => {
  const items: Ref<IntelItem[]>
  const loading: Ref<boolean>
  const lastFetchAt: Ref<string | null>
  const queueStats: Ref<{ ... }>

  async function triggerFetch(): Promise<void>
  async function loadFromStorage(): Promise<void>
  async function loadDailyPick(): Promise<IntelItem | null>
  async function overrideScore(id: string, newScore: number): Promise<void>
  function filterByCategory(cat?: IntelCategory): IntelItem[]
  async function classifyPending(limit?: number): Promise<number>
  async function getById(id: string): Promise<IntelItem | null>
})

// === src/stores/weekly.store.ts ===
export const useWeeklyStore = defineStore('weekly', () => {
  const insights: Ref<WeeklyInsight[]>
  const current: ComputedRef<WeeklyInsight | null>
  const loading: Ref<boolean>

  async function loadAll(): Promise<void>
  async function generate(): Promise<WeeklyInsight>
  function getById(id: string): WeeklyInsight | null
  async function getOrGenerate(weekStart: string, weekEnd: string): Promise<WeeklyInsight>
})

// === src/stores/infra.store.ts (v1.1.5 接口稳定, 仅行为变化) ===
export const useInfraStore = defineStore('infra', () => {
  const loading: Ref<boolean>
  // v1.1.5 state (4, 不变)
  const modelRanking: Ref<ModelRanking[]>
  const campaigns: Ref<VendorCampaign[]>
  const llmPricing: Ref<PricingRecord[]>
  const lastAutoRefresh: Ref<string | null>

  // v1.1.5 actions (4, 不变)
  async function refreshRanking(): Promise<void>
  async function refreshCampaigns(): Promise<void>
  async function refreshLlmPricing(): Promise<void>
  async function refreshAll(): Promise<void>
})

// === src/stores/config.store.ts ===
export const useConfigStore = defineStore('config', () => {
  const theme: Ref<'light' | 'dark' | 'auto'>
  const fetchInterval: Ref<1 | 3 | 6 | 12 | 'manual'>
  const importanceThreshold: Ref<number>
  const enabledSources: Ref<Record<string, boolean>>
  const defaultModel: Ref<'auto' | string>
})

// === src/stores/auth.store.ts (v1.1.41 新增, 管理员登录 UI gating) ===
export const useAuthStore = defineStore('auth', () => {
  const isLoggedIn: Ref<boolean>            // 初始化读 localStorage 'ai-hub:auth'
  function login(password: string): boolean // 密码 = VITE_ADMIN_PASSWORD ?? 'admin123'
  function logout(): void
})

// === src/stores/ui.store.ts ===
export const useUIStore = defineStore('ui', () => {
  const sidebarOpen: Ref<boolean>
  const debugPanelOpen: Ref<boolean>
  const theme: ComputedRef<...>
  function toggleSidebar(): void
  function toggleDebugPanel(): void
})

// === src/stores/debug.store.ts (M0 已建) ===
export const useDebugStore = defineStore('debug', () => {
  const flags: Ref<DebugFlags>
  function shouldLog(m: string): boolean
})
```

**v1.1.5 关键变化**:
- `useInfraStore` 内部接口签名不变 (4 state + 4 action)
- 依赖的 M2c constants 变 (`DAILY_LLM_CALL_LIMIT` 30 → 60, 因 v1.1.5 查询数翻倍 + maxResults 升 15)
- 行为变化: 3 个 refresh action 仍 1:1 透传 M2c LLM-driven source 数据
- 3 个 store (intel / weekly / infra), M0 已建 debug/config/ui 不动
- Infra store v1.1.3 大砍: 4 state + 4 action (vs v1.1.2 9 state + 7 action)
  - 砍 5 state: arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges
  - 砍 4 action: refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch
  - 重命名: ranking → modelRanking (类型从 VendorRanking[] → ModelRanking[])

---

## 3. 文件结构 (v1.1.5)

```
src/stores/
├── intel.store.ts          # v1.1 改造 (consumeBatch(32) + loadDailyPick)
├── weekly.store.ts         # v1.1.1.2 修 Monday-today 探针
├── infra.store.ts          # v1.1.3 大砍, v1.1.5 接口稳定
├── config.store.ts
├── ui.store.ts
└── debug.store.ts          # M0 已建
```

---

## 4. 关键实现细节 (v1.1.5)

### 4.1 intel.store.ts (~240 行, v1.1)

- **triggerFetch** 5 步走 (withTrace 包裹, v1.1 改):
  1. 4 source 并行 fetch (用 `for...of` 顺序 await, 但每个 source 失败用 try/catch 吞, 不阻塞)
  2. enqueueRawItem 入队 (M4 内部去重 + 30 条上限 + priority=5)
  3. **consumeBatch(traceId, 32)** 拉最多 32 条 → 串行 classify → 成功 setCachedIntel + markDone, 失败 markFailed
  4. loadFromStorage 重读 IndexedDB 最近 7 天
  5. lastFetchAt 记时间戳
- **loadDailyPick** (v1.1 新增): `startOfToday.setHours(0,0,0,0)` → `getTopIntelByScore(startISO, now, 1)` → 返 top[0] ?? null

### 4.2 weekly.store.ts (~101 行)

- **loadAll** 扫最近 12 周 meta store key (M3b cacheWeeklyInsight 写 'weekly:ws__we')
- **v1.1.1.2 loadAll 本周 also probes Monday-today** (per bug 2026-07-13)
- **generate** 主动生成 (M3b 默认上周), 头插, 去重同 id
- **getById** 内存中查 (v1 简化, 不重查 IndexedDB; M9 WeeklyDetailView 调用频次低)

### 4.3 infra.store.ts (~125 行, v1.1.3 大砍 + v1.1.5 接口稳定)

- **v1.1.3 砍 5 旧 state + 4 旧 action**: arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges + refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch
- **v1.1.3 state (4)**: modelRanking (Ref<ModelRanking[]>) / campaigns (Ref<VendorCampaign[]>) / llmPricing (Ref<PricingRecord[]>) / lastAutoRefresh (Ref<string | null>)
- **v1.1.3 actions (4)**:
  - `refreshRanking`: `getLlmRanking()` → `modelRanking.value = fresh`, try/catch 吞错 (不抛)
  - `refreshCampaigns`: `getLlmCampaigns()` → `campaigns.value = fresh`, try/catch
  - `refreshLlmPricing`: `getLlmPricing()` → `llmPricing.value = fresh`, try/catch
  - `refreshAll`: `Promise.all([refreshRanking, refreshCampaigns, refreshLlmPricing])` + 写 `lastAutoRefresh.value = new Date().toISOString()`, finally 设 loading=false
- **v1.1.5 行为变化 (不破坏接口)**:
  - 依赖的 M2c `DAILY_LLM_CALL_LIMIT` 30 → 60 (v1.1.5 因查询数翻倍)
  - `modelRanking` 数据 shape 变: `position` → `score` (1-10, 10=最强, 旧 1=最强)
  - 3 个 refresh action 仍 1:1 透传, 行为不变
- **失败隔离**: 各 refresh 内部 try/catch, 失败 → state 保持上次, log.warn (不抛给 orchestrator)
- **QuotaStatus 类型删除**: arkQuota / minimaxQuota 已砍, QuotaStatus 类型不再导出 (M7 v1.1.3 也砍了 QuotaCard 组件)

### 4.4 v1.1.5 模型 schema 变化 (从 M2c 透传)

```typescript
// v1.1.3 (旧)
interface ModelRanking {
  vendor: string
  model: string
  dimension: 'coding' | 'agent' | 'reasoning' | 'math' | 'multimodal' | 'general' | 'speed' | 'cost'
  position: number  // 1-10, 1=最强
  reason: string
  confidence: number
  source: 'llm' | 'arena' | 'manual'
  generated_at: string
}

// v1.1.5 (新)
interface ModelRanking {
  vendor: string
  model: string
  dimension: 'coding' | 'agent' | 'reasoning' | 'math' | 'multimodal' | 'general' | 'speed' | 'tool'  // 末位 cost → tool
  score: number  // 1-10, 10=最强
  reason: string
  confidence: number
  source: 'llm' | 'arena' | 'manual'
  generated_at: string
}
```

---

## 5. 测试要求 (v1.1.5)

| 文件 | 测试点 |
|---|---|
| `intel.store.test.ts` (17 case) | triggerFetch 顺序 / 失败降级 / overrideScore 持久化 / loadDailyPick / classifyPending |
| `weekly.store.test.ts` (9 case) | generate 调用 M3b / loadAll / Monday-today 探针 |
| `infra.store.test.ts` (9 case, v1.1.3 重写) | mock 去掉 5 旧依赖, 4 新 action case + 删除字段验证 case + 失败 isolation |
| `config.store.test.ts` | 默认值 / LocalStorage 读写 / watch 触发 |
| `ui.store.test.ts` | toggle 状态 |
| `debug.store.test.ts` | URL 变化同步 / shouldLog 通配 |

**v1.1.5 单测变化**:
- `infra.store.test.ts`: v1.1.3 重写后, v1.1.5 无新增 case (接口稳定), 但 M2c 单测同步改 (17 case vs 11 case)

**覆盖目标**: ≥ 85%

---

## 6. 已知坑 (v1.1.5 新增)

- **v1.1.3 砍 arkQuota / minimaxQuota**: PRD §9.4 配额预警机制在 v1.1.3 dashboard 定位下不再需要, QuotaCard 组件也砍
- **v1.1.3 砍 arkPricing / minimaxPricing**: ark/minimax 是 LLM provider, 不是市场对比 vendor; LLM 联网抓 llmPricing 是唯一数据源
- **v1.1.3 砍 lastChanges**: PricingBoard 砍 legacy 合并后, 无需变化检测
- **v1.1.5 modelRanking.position → modelRanking.score**: 字段重命名 + 语义反转; store 接口未变, 透传 LLM-driven source 数据, UI 负责排序 desc
- **v1.1.5 配额守门临界**: `DAILY_LLM_CALL_LIMIT=60`; 单次 refreshAll = 12 query (ranking 3 + campaigns 5 + pricing 4), 用户每天 ≈ 6 次全刷余量; 凌晨 3 点定时 + 手动 3-4 次, 临近临界
- **refreshRanking 失败 isolation**: store 内 try/catch 吞, 测试用 `mockRejectedValueOnce` 验证 store.modelRanking 保持 []
- **refreshAll Promise.all + 各 try/catch**: 一个失败不影响其他, 测试覆盖 `mockGetLlmRanking.mockRejectedValueOnce`
- **lastAutoRefresh ISO 时间戳**: 给 InfraView header 显示 "上次自动刷新: 2026-07-14T03:00:00Z"

---

## 7. 自检清单 (v1.1.5)

```
✅ §2 对外接口 与 6 个 store (intel / weekly / infra / config / ui / debug) 一致
✅ §3 实现摘要 概述 v1.1.5 关键技术决策 (3 个 store 接口稳定 + 行为变化)
✅ §4 已知坑 列 4 大类 (intel / weekly / infra v1.1.3 + v1.1.5 / 跨 store)
✅ §5 调试入口 路径齐全 (?debug=M8-* / 3 套测试文件)
✅ §6 已知坑 与 §4 同步
✅ 单测覆盖: intel 17 + weekly 9 + infra 9 + config + ui + debug ≈ 41 case
✅ 单文件 ≤ 250 行 (intel 240 / weekly 101 / infra 125)
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/stores/*.ts` (6 个) |
| 测试 | `tests/unit/stores/*.test.ts` (6 个) |
| Handoff | `docs/handoff/M8-stores.md` v1.1.5 |
| Proposal | `docs/proposals/2026-07-14-infra-ranking-v4.md` v1.1.5 (supersedes v3) |

---

> **本规格版本**: v1.1.5 (2026-07-14, supersedes v1.1.3 2026-07-14)
>
> **关联**: PRD v1.4 §1.4 §6.1 技术栈 (Pinia) · §10.11 接口变更协议
>
> **下一步**: v1.1.5 已上线, 等用户拍板下一个模块或 v1.1.6 调整
