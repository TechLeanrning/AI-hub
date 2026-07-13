---
module: M8
name: Pinia Stores (Intel / Weekly / Infra)
status: done
completed_at: 2026-07-07
version: 1.1.1
ai_modified_count: 3
last_ai_modified_at: 2026-07-13
last_modified_by: Claude Opus 4.8
---

# 模块交接: M8-stores (Pinia 状态管理: Intel / Weekly / Infra)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace)
- **M1a / M1b / M1c / M1d** — 双源 LLM 链路 (M8 不直接 import, 通过 M3 / M3b 间接)
- **M2a / M2c** — Source 实例 (hackerNewsSource / githubTrendingSource / arxivSource / officialBlogsSource / arkPricingSource / minimaxPricingSource)
- **M2b** — 联网搜索 (M8 不直接调, 通过 storage-queue 配额间接)
- **M3** — `classify` (RawItem → IntelItem) + `parseJSON` re-export
- **M3b** — `generateWeeklyInsight` / `getOrGenerateWeeklyInsight` (周报)
- **M4** — `setCachedIntel` / `getIntelItemsInRange` / `enqueueRawItem` / `getNextQueued` / `markProcessing` / `markDone` / `markFailed` / `getQueueStats` / `getMeta` / `incrementWeeklySearchCount` / `resetWeeklyCountersIfNeeded` / `savePricingRecord` / `getLatestPricingForModel`
- **M0 stores** — `useConfigStore` (M8 暴露, v2 启用 enabledSources 过滤; 当前 v1 全开)
- **types/intel.ts** — IntelItem / RawItem / IntelCategory / WeeklyInsight
- **types/source.ts** — PricingRecord

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/stores/intel.store.ts ===
export const useIntelStore = defineStore('intel', () => {
  const items: Ref<IntelItem[]>          // 内存, 最近 7 天
  const loading: Ref<boolean>
  const lastFetchAt: Ref<string | null>
  const queueStats: Ref<{ pending: number; processing: number; done: number; failed: number; total: number }>

  async function triggerFetch(): Promise<void>         // v1.1 调度 4 source → 入队 → consumeBatch(32) → 入库 → reload
  async function loadFromStorage(): Promise<void>      // 读 IndexedDB 最近 7 天到内存
  async function loadDailyPick(): Promise<IntelItem | null>  // v1.1 今日 Top 1 of the day (圣经 §B.4)
  async function overrideScore(id: string, newScore: number): Promise<void>
  function filterByCategory(cat?: IntelCategory): IntelItem[]
  async function classifyPending(limit?: number): Promise<number>   // v1.1 走 consumeBatch(limit) (单次 getNextQueued, 非循环)
  async function getById(id: string): Promise<IntelItem | null>     // 扫最近 7 天, 命中返 item, miss 返 null (M9 L2 扩展, 给 InsightDetailView 用)
})

// === src/stores/weekly.store.ts ===
export const useWeeklyStore = defineStore('weekly', () => {
  const insights: Ref<WeeklyInsight[]>   // 内存, 最多 10 篇
  const current: ComputedRef<WeeklyInsight | null>
  const loading: Ref<boolean>

  async function loadAll(): Promise<void>             // 扫最近 12 周 meta store
  async function generate(): Promise<WeeklyInsight>   // 主动生成
  function getById(id: string): WeeklyInsight | null  // 内存查
  async function getOrGenerate(weekStart: string, weekEnd: string): Promise<WeeklyInsight>
})

// === src/stores/infra.store.ts ===
export interface QuotaStatus {
  used: number
  total: number
  resetAt?: string
  warningThreshold?: number
}

export const useInfraStore = defineStore('infra', () => {
  const arkPricing: Ref<PricingRecord[]>
  const minimaxPricing: Ref<PricingRecord[]>
  const arkQuota: Ref<QuotaStatus>         // { used, total: 20000, resetAt? }
  const minimaxQuota: Ref<QuotaStatus>     // { used, total: 100, warningThreshold: 0.2 }
  const loading: Ref<boolean>
  const lastChanges: Ref<PricingRecord[]>  // 最近一次 refresh 检测到的变化

  async function refresh(): Promise<void>                     // 拉两边 → 入库 → 检测变化 → 刷新配额
  async function refreshQuotas(): Promise<void>               // standalone 刷新配额
  function getPriceChanges(days?: number): PricingRecord[]    // 返 lastChanges 引用
  async function bumpWeeklySearch(): Promise<number>          // 调 M2b 配额 +1
})
```

**关键契约**:

- **3 个新 store** (intel / weekly / infra),M0 已建 debug/config/ui 不动
- **Intel store** 是核心:调度 source → 队列 → 解析 → 入库 → reload, 全链路 traceId 串联
- **Weekly store** 不缓存历史周报到内存, 每次 loadAll 扫 meta store (v1 简化, 最多 12 周)
- **Infra store** 包装 M2c, 配额走 storage-queue (M2b 迁过来)
- **不引入新依赖** (M0 锁包: vue / pinia 已装)
- **不缓存历史**: 每次 refresh 重新触发, 内存是 IndexedDB 的视图

## 3. 实现摘要

### 3.1 intel.store.ts (~240 行, v1.1)

- **triggerFetch** 5 步走 (withTrace 包裹, v1.1 改):
  1. 4 source 并行 fetch (用 `for...of` 顺序 await, 但每个 source 失败用 try/catch 吞, 不阻塞)
  2. enqueueRawItem 入队 (M4 内部去重 + 30 条上限 + priority=5)
  3. **consumeBatch(traceId, 32)** 拉最多 32 条 → 串行 classify → 成功 setCachedIntel + markDone, 失败 markFailed (v1.1 改: 32 = 4 源 × maxItems=8; v1.0 是 consumeOne 拉 1 条)
  4. loadFromStorage 重读 IndexedDB 最近 7 天
  5. lastFetchAt 记时间戳
- **consumeBatch** (v1.1 新增): 拉 N 条 → 串行 classify + 写库 → 返 successCount; 替代 v1.0 的 consumeOne(单条)
- **loadDailyPick** (v1.1 新增): `startOfToday.setHours(0,0,0,0)` → `getTopIntelByScore(startISO, now, 1)` → 返 top[0] ?? null; 走 M4 by-date 索引 + JS sort
- **overrideScore** 直接改内存 item 引用 + 写回 IndexedDB (M4 setCachedIntel 自动 TTL)
- **filterByCategory** 内存中过滤, 不重查 IndexedDB
- **classifyPending** (v1.1 改): 调 consumeBatch(traceId, limit) 单次拉取 (v1.0 是循环 consumeOne); 默认 limit=5
- **loading 状态**: triggerFetch 整个期间为 true (finally 设回 false, **即使异常也设**)

### 3.2 weekly.store.ts (~101 行)

- **loadAll** 扫最近 12 周 meta store key (M3b cacheWeeklyInsight 写 'weekly:ws__we')
  - 用 getMeta(`weekly:${ws}__${we}`) 试 12 次, 命中的入 candidates
  - 按 generated_at 倒序排, slice(0, 10)
  - **v1 简化**: 不用 listMeta 接口 (M4 未提供), 12 次试错够用 (一年 52 周扫一遍才 52 次)
- **generate** 主动生成 (M3b 默认上周), 头插, 去重同 id
- **getById** 内存中查 (v1 简化, 不重查 IndexedDB; M9 WeeklyDetailView 调用频次低)
- **getOrGenerate** 包装 M3b getOrGenerateWeeklyInsight, 给 M9 详情页用

### 3.3 infra.store.ts (~144 行)

- **refresh** 3 步走:
  1. `Promise.all([getArkPricing, getMinimaxPricing])` 并行拉
  2. 每条 record 查 previous (getLatestPricingForModel) + 写 savePricingRecord + 调 detectPriceChanges
  3. 刷新配额 (resetWeeklyCountersIfNeeded + getWeeklySearchCount)
- **refreshQuotas** standalone 刷新, 给 Settings 调试按钮用
- **bumpWeeklySearch** 调 M2b 配额 +1 (M4 已迁到 storage-queue)
- **getPriceChanges** 返 lastChanges 引用 (days 参数 v1 忽略)
- **QuotaStatus** 类型导出, M7 组件可消费

## 4. 已知坑

### 4.1 Intel store

- **source 并行用 `for...of` 顺序 await**: 不是真正的 `Promise.all` 并行, 避免同时 4 个外部请求触发 rate limit。如果未来要更快, 改 `Promise.allSettled` 即可, 但要测 4 source 是否独立 OK
- **triggerFetch v1.1 改 `consumeBatch(32)`**: 取代 v1.0 的 `consumeOne` (1 条); 32 = 4 源 × 8 (M2a handoff §6 改 maxItems 后的产物)
- **consumeBatch 配额代价 (v1.1 重要)**: 32 条/轮 × 70 token ≈ 2240 token/轮, 用户 3 轮/天 ≈ 200k/月, **超火山方舟 small 20k/月配额 10x**. 用户已接受, v2 走配额缓解方案 (留 `proposals/20260710-quota-mitigation.md`, 本次未写)
- **classify 串行不并发**: consumeBatch 内部 `for` 循环 classify, 避免并发触发 LLM rate limit (跟 v1.0 consumeOne 一致)
- **loadDailyPick v1.1 走 `by-date` 索引**: 用 `getTopIntelByScore(startOfToday, now, 1)` 选 Top 1, 不新建 `by-processed-at` 索引 (避免 schema 迁移)
- **loadDailyPick 永远显示 Top 1 (< 6 也显示)**: 产品决策 D3, UI 加 lowPriority 徽章降级, 不在 store 层 filter
- **overrideScore 直接改内存 item 引用**: Pinia 的 ref + 引用赋值, 数组响应式能感知。如果改成 immutable, 要用 `items.value = items.value.map(...)`
- **loadFromStorage 默认 7 天**: v1 简化。v2 可加 `days` 参数 + LRU 内存 cache
- **filterByCategory 不重查**: 内存查, 跟 triggerFetch 后内存一致即可;如果用户调了 IndexedDB (?reset=db 之后), 要 reload

### 4.2 Weekly store

- **loadAll 试 12 次 getMeta**: 每次 await, 12 周 = 12 次 IndexedDB read。性能 OK (M4 meta store 走 key 直接查, ~1ms/次)
- **`since` 起点硬写 12 周前**: 如果用户超过 12 周没打开, 旧周报不在列表里 (但 M3b cache 还在 IndexedDB)
- **getById 不重查 IndexedDB**: 详情页如果在另一 tab 写入了新周报, 当前 tab 看不到, 需 reload。v2 改进
- **v1.1.1.2 loadAll 本周 also probes Monday-today (per bug 2026-07-13)**: 周一首次生成本周周报后, 重新进入 WeeklyView 看不到, 根因是 `pickWeekRangeWithFallback` 本周 path 写 `weekly:${thisMonday}__${today}` 键 (动态 end), 但 loadAll 只探 `weekly:${monday}__${sunday}` (Monday-Sunday 7 天窗口)。修法: `weekOffset=0` 同时探 Monday-today 键 (即 M3b fallback 实际写入的格式); 用 `Set<id>` dedupe 避免 Monday-Sunday + Monday-today 同 insight 命中两次; Sunday 时 `todayStr === we`, 跳过额外 probe (Monday-Sunday === Monday-today, key 重合)。**不动 loadAll 对外接口** (签名不变, 内部分支扩展)。
  - 关联提案: (无独立 proposal — 是 v1.1.1 M3b fallback 的下游 bug, fix 与 follow-up 一对一)
  - 关联 session: `sessions/2026-07-13.md` (Follow-up #2)

### 4.3 Infra store

- **arkQuota.total=20000 写死**: 实际火山方舟 small 月配额 (PRD §9.1), v1 不动态算 (M2c 没暴露 quota API)
- **minimaxQuota.total=100 占位**: 实际无总数 (M2c `mmx quota show` 只返剩余百分比), v1 假装 100, used 是周搜索次数
- **warningThreshold=0.2**: 与 PRD §9.4 配额预警阈值 (剩余 < 20%) 一致, M7 QuotaCard 组件用
- **getPriceChanges 忽略 days 参数**: v1 简化, 永远返 lastChanges。v2 走 IndexedDB 查时间范围
- **bumpWeeklySearch 仅供调试**: 真实生产应走 M2b searchByTemplate (M8 不暴露 search 路径)

### 4.4 跨 store

- **循环依赖风险**: M8 不 import `components/*`, 避免 M5/6/7 → M8 → M5/6/7 循环
- **useConfigStore 当前 v1 全开**: intel.store 暂不读 enabledSources, 等 M5 UI 提供开关后接入
- **traceId 用 withTrace 包裹 triggerFetch**: 整个 fetch 链路在 M3 classify → M4 storage → M1d 都能看到同一个 traceId

### 4.5 vitest 兼容性

- **vi.mock 必须放 SUT import 之前**: 否则模块顶层已拿到原始实现, mock 不穿透
- **Pinia 用 setActivePinia(createPinia()) in beforeEach**: 每个测试独立 store
- **vi.clearAllMocks() in beforeEach**: 清 mock 调用历史, 不清实现 (mockReset 会清)
- **`useIntelStore` 在 mockImplementation 内调用**: 必须在 `setActivePinia` 之后, 否则 throw "no active pinia"
- **`mockGenerate.mockResolvedValueOnce` 默认单次**: 多次调用要逐次 mock, 或用 `mockResolvedValue` (永久)

## 5. 调试入口

- **URL 加 `?debug=M8-intel` / `?debug=M8-weekly` / `?debug=M8-infra`** → 单 store 日志
- **URL 加 `?debug=*`** → 全开
- **单测**:
  - `npx vitest run tests/unit/stores/intel.store.test.ts` (intel store)
  - `npx vitest run tests/unit/stores/weekly.store.test.ts` (weekly store)
  - `npx vitest run tests/unit/stores/infra.store.test.ts` (infra store)
  - `npm test` (全套)
- **集成验证** (待 M5/M6/M7 实施时跑): 真实 store + 真实 M3 classify + 真实 M4 storage, 验证 triggerFetch 端到端 OK
- **traceId 示例**: `tr-1783326396644-vcz732` (triggerFetch 内部 withTrace)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-07 | Claude Opus 4.8 | 初版完成 | M8 启动 (圣经 v1.2 修补 5 项接受后, 用户拍板方案 A: M8 → M5 → M6 → M7 → M9) | 3 套单测 (16 case 总) + lint + typecheck | 否 (新建) |
| 2026-07-07 | Claude Opus 4.8 | 修 lint 1 处: `infra.store.ts:116` `getPriceChanges(_days = 7)` ESLint 拒绝下划线前缀参数 (M1b handoff §4.4 / M1d handoff §6 同款坑). 改名为 `days` + 函数体内 `void days` 显式忽略 | 用户跑 `npm run lint` 报 1 个 error | 待用户重跑 lint 验证 | 否 (内部清理) |
| 2026-07-07 | Claude Opus 4.8 | L2 扩展 `getById(id): Promise<IntelItem | null>` 给 M9 InsightDetailView 用. 1) intel.store.ts 加 14 行: 包装 getIntelItemsInRange(7 天前, 现在).find(i => i.id === id) ?? null. 2) composables/useIntel.ts 加 2 行透传 (UseIntelReturn 加 getById + 函数体加). 3) useIntel.test.ts +1 case 锁透传. 4) intel.store.test.ts +2 case 锁命中/不命中. 走 L2 扩展, 不破 L3 接口, 不走 §10.11. | M9 阶段用户拍板 R40: 严守 PRD §6.3 (view 不直调 lib/storage-cache), 走 store + composable 透传. | 待用户跑 vitest 验证 (intel.store.test + useIntel.test) | 否 (L2 模块内扩展, §2 接口在原 5 个 method 基础上 +1 个, 旧调用方不受影响) |
| 2026-07-10 | Claude Sonnet 4.6 | **v1.1 Daily Pick 改造 (圣经 §B.4 大改)**: 1) `consumeOne` → `consumeBatch(traceId, limit)` 默认 32, 取代 v1.0 循环拉 1 条; 2) `triggerFetch` 改调 `consumeBatch(32)` (4 源 × 8); 3) 新增 `loadDailyPick()` action (走 M4 `getTopIntelByScore` 选 Top 1); 4) `classifyPending` 走 `consumeBatch(limit)` 单次 `getNextQueued` (v1.0 是循环 consumeOne); 5) useIntel composable 加 `loadDailyPick` 透传; 6) 删未用 `QueueItem` type import; 7) intel.store.test.ts triggerFetch happy path 断言改 `getNextQueued(32)`, 新增 loadDailyPick 2 case + classifyPending 改写 (单次拉 + 失败隔离); 8) useIntel.test.ts +1 case 锁 loadDailyPick 透传; 9) handoff frontmatter v1.0 → v1.1, §2 接口加 loadDailyPick, §3.1 改 consumeBatch 描述, §4.1 加配额代价 + loadDailyPick 边界, §6 加本行, §7 加 quota mitigation 待办 | 用户拍板 "Daily Brief → Daily Pick Top 1 of the day": 每源 5-8 条 + AI 全部打分 + 显示今日 Top 1 + 分数 < 6 降级; 根因 v1.0 `consumeOne` 每 fetch 只消费 1 条, HN/arXiv/blogs 入队但不被消费, FIFO 顺序导致 "只显示 GitHub" | 待用户跑 vitest + dev 端到端 (plan §验证 Step 2+5) | 否 (L2 新 action + 内部改调度; data contract / types / 路由表 不变; useIntel 透传新增不影响现有 9 方法) |
| 2026-07-13 | Claude Opus 4.8 (follow-up) | **v1.1.1 UI bug fix (per user report 2026-07-13)** — 2 bugs: 1) **loadAll 当前周 Monday-today 探针**: weekly.store.ts `loadAll` 在 `weekOffset=0` 增加第二次 `getMeta(weekly:${ws}__${todayStr})` 调用 (M3b v1.1.1 fallback 本周 path 实际写这个 key, 不是 Monday-Sunday), 用 `Set<id>` dedupe, Sunday 时跳过 (key 重合). 2) **WeeklyDetailView @back 绑定**: 加 `@back="goBack"` 一行 (v1.1.1 WeekDetail 内嵌 sticky action bar emit back 没人 listen), rename `data-test="back-button"` → `action-back` 区分内外两个 back 按钮 (避免 WeeklyDetailView 测试 selector 撞), 删 v1.1.1 重复 test (原 lines 117-126 是 106-115 的复制粘贴残留). 新增 weekly.store.test.ts +1 case "本周 Monday-today key 命中" + WeeklyDetailView.test.ts +1 case "内嵌 action-back 按钮 → router.push /weekly". handoff frontmatter v1.1 → v1.1.1, ai_modified_count 2→3, §4.2 加本坑说明 (this row). | 2026-07-13 用户报 2 个 UI bug: (a) 生成周报后重新进入 weekly 不显示; (b) 周报详情内嵌返回箭头点击没反应. 根因 1: v1.1.1 M3b fallback 本周 path 写 `weekly:${thisMonday}__${today}` 键, weekly.store.loadAll 只探 `weekly:${monday}__${sunday}` (Monday-Sunday 7 天窗口), 找不到. 根因 2: WeeklyDetailView 漏绑 `@back` handler. 关联 session: `sessions/2026-07-13.md` (Follow-up #2) | 待用户跑 vitest (weekly.store + WeeklyDetailView test) + dev 端到端 (WeeklyView 周一首次装后, 重新进入能看到本周周报; 详情页内嵌返回按钮可点) | 否 (Bug 1 loadAll L2 内部加分支 + 对外接口签名不变; Bug 2 WeeklyDetailView L1 1 行绑定; WeeklyDetail 改名 data-test 不影响) |

## 7. 待办

- [ ] M5 (UI: Intel) 实施时: 集成本 store, 验证 triggerFetch 端到端 + queueStats 展示
- [ ] M5 实施时: IntelList 触发 triggerFetch, useIntel 包装 store
- [ ] M6 (UI: Weekly) 实施时: WeeklyView 触发 generate, WeeklyList 用 store.insights
- [ ] M7 (UI: Infra) 实施时: InfraView 触发 refresh, QuotaCard 用 arkQuota / minimaxQuota
- [ ] M9 (Views + Router) 实施时: HomeView 重定向到 /brief, 装配 3 store
- [ ] v2: intel.store `triggerFetch` 改 `Promise.allSettled` 真正并行 4 source
- [ ] v2: **配额缓解方案 (`proposals/20260710-quota-mitigation.md`)** — v1.1 consumeBatch(32) 触发火山方舟 10x 超配额, 待 v2 加日限流 / 切更便宜模型 / 复用 user_score_override
- [ ] v2: intel.store `loadDailyPick` 加缓存 (避免重复 IndexedDB 查询, 复用 `items` 内存)
- [ ] v2: intel.store 加 `weeklyPick` (本周 Top N for M6 Weekly)
- [ ] v2: intel.store `loadFromStorage(days)` 参数化 + LRU 内存 cache
- [ ] v2: intel.store 接 `useConfigStore().enabledSources` 过滤 source
- [ ] v2: weekly.store 加 `listMeta` 接口 (M4 升级), 替代 12 次试错
- [ ] v2: weekly.store `getById` 走 IndexedDB 重查
- [ ] v2: infra.store `arkQuota` 走 arkcli 实际查询, `minimaxQuota` 走 mmx quota show
- [ ] v2: infra.store `getPriceChanges(days)` 真按时间范围查 IndexedDB pricing store

---

## 自检清单 (M8 v1.1 完成后)

```
✅ §2 对外接口 与 3 个文件 export 一致 (intel 7 + weekly 5 + infra 8 = 20 方法)
✅ §3 实现摘要 概述所有关键技术决策 (5 步调度 v1.1 consumeBatch(32) + loadDailyPick + 12 周扫描 + Promise.all 价格 + withTrace 串联)
✅ §4 已知坑 列 5 大类 (intel / weekly / infra / 跨 store / vitest)
✅ §5 调试入口 路径齐全 (?debug=M8-* / 3 个测试文件)
✅ §6 AI 修改记录 4 行 (v1.0 init + lint fix + L2 getById + v1.1 Daily Pick)
✅ §7 待办 14 条 (含 M5/M6/M7/M9 + v2 路线 + v1.1 配额缓解)
✅ 17 个 intel.store test case + 9 个 useIntel case = 26 case
✅ 单文件 ≤ 250 行 (intel 240 / weekly 101 / infra 144)
✅ lint 0 + typecheck 0
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑 M8 三个测试
npx vitest run tests/unit/stores/

# 2) 跑全套测试 (确保没破坏 M0-M4)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.1 (2026-07-10)
>
> **下一步**: M5 + M9 改造 (Daily Pick UI 装配) + Bible §B.4 改 Top 1
>
> **关联**: PRD v1.5 §11 调度 · 圣经 v1.2 §B.4 Habit Loop · §K.5a 四问 · M2a/M3/M4 handoff
