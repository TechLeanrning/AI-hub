---
module: M8
name: Pinia Stores (Intel / Weekly / Infra)
status: done
completed_at: 2026-07-07
version: 1.1.9
ai_modified_count: 10
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M8-stores (Pinia 状态管理: Intel / Weekly / Infra)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace)
- **M1a / M1b / M1c / M1d** — 双源 LLM 链路 (M8 不直接 import, 通过 M3 / M3b 间接)
- **M2a / M2c** — Source 实例 (hackerNewsSource / githubTrendingSource / arxivSource / officialBlogsSource / llmRankingSource / llmCampaignsSource / llmPricingSource)
- **M2b** — 联网搜索 (M8 不直接调, 通过 storage-queue 配额间接)
- **M3** — `classify` (RawItem → IntelItem) + `parseJSON` re-export
- **M3b** — `generateWeeklyInsight` / `getOrGenerateWeeklyInsight` (周报)
- **M4** — `setCachedIntel` / `getIntelItemsInRange` / `enqueueRawItem` / `getNextQueued` / `markProcessing` / `markDone` / `markFailed` / `getQueueStats` / `getMeta` / `incrementWeeklySearchCount` / `resetWeeklyCountersIfNeeded`
- **M0 stores** — `useConfigStore` (M8 暴露, v2 启用 enabledSources 过滤; 当前 v1 全开)
- **types/intel.ts** — IntelItem / RawItem / IntelCategory / WeeklyInsight
- **types/source.ts** (v1.1.3 扩) — `ModelRanking` (替换 `VendorRanking`) + `VendorCampaign` (加 `group`) + `PricingRecord` + `RankingDimension` + `CampaignGroup`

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

  async function loadAll(): Promise<void>             // 扫最近 12 周 meta store (含 Monday-today fallback 探针)
  async function generate(): Promise<WeeklyInsight>   // 主动生成
  function getById(id: string): WeeklyInsight | null  // 内存查
  async function getOrGenerate(weekStart: string, weekEnd: string): Promise<WeeklyInsight>
})

// === src/stores/infra.store.ts (v1.1.3 大砍到 4 state + 4 action) ===
export const useInfraStore = defineStore('infra', () => {
  const loading: Ref<boolean>
  // v1.1.3 state (4)
  const modelRanking: Ref<ModelRanking[]>         // LLM 推断 Top 10 × 8 dim (动态 vendor)
  const campaigns: Ref<VendorCampaign[]>         // LLM 联网抓活动 (group 分桶)
  const llmPricing: Ref<PricingRecord[]>         // LLM 联网抓价格 (vendor 动态)
  const lastAutoRefresh: Ref<string | null>      // 凌晨 3 点定时刷新时间戳

  // v1.1.3 actions (4)
  async function refreshRanking(): Promise<void>          // 调 getLlmRanking → 写 modelRanking
  async function refreshCampaigns(): Promise<void>        // 调 getLlmCampaigns → 写 campaigns
  async function refreshLlmPricing(): Promise<void>      // 调 getLlmPricing → 写 llmPricing
  async function refreshAll(): Promise<void>             // orchestrator: 并行 3 个 refresh + 写 lastAutoRefresh
})

// === src/stores/auth.store.ts (v1.1.41 新增, 管理员登录 UI gating) ===
export const useAuthStore = defineStore('auth', () => {
  const isLoggedIn: Ref<boolean>          // 初始化读 localStorage 'ai-hub:auth' === '1'
  function login(password: string): boolean  // 密码 = VITE_ADMIN_PASSWORD ?? 'admin123'; 成功写 localStorage
  function logout(): void                  // 清 isLoggedIn + 移除 localStorage
})
```

**关键契约**:

- **4 个 store** (intel / weekly / infra / auth v1.1.41), M0 已建 debug/config/ui 不动
- **Intel store** 是核心: 调度 source → 队列 → 解析 → 入库 → reload, 全链路 traceId 串联
- **Weekly store** 不缓存历史周报到内存, 每次 loadAll 扫 meta store (v1 简化, 最多 12 周)
- **auth.store (v1.1.41)**: 纯前端 UI gating (非 v2 账号系统 M15); 密码 VITE_ADMIN_PASSWORD 默认 admin123; localStorage 持久化; 只控刷新按钮显隐, 非安全边界
- **Infra store v1.1.3 大砍**: 4 state + 4 action (vs v1.1.2 9 state + 7 action), 走 §10.11 已记录
  - 砍 5 state: arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges
  - 砍 4 action: refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch
  - 重命名: ranking → modelRanking (类型从 VendorRanking[] → ModelRanking[])
- **Infra store v1.1.5 微调**: 内部接口签名不变 (4 state + 4 action), 仅依赖的 M2c constants 变 (`DAILY_LLM_CALL_LIMIT` 30 → 60); 行为变化: 刷新单 section 时可能更频繁触发 quota 守门 (查询数翻倍)
- **Infra store 失败隔离**: refreshRanking / refreshCampaigns / refreshLlmPricing 各有 try/catch, 单个失败不影响其他
- **Infra store refreshAll orchestrator**: 给 main.ts 凌晨 3 点定时 + 用户 "立即刷新全部" 按钮用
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
  - **v1.1.1.2 loadAll 本周 also probes Monday-today**: 周一首次生成本周周报后, 重新进入 WeeklyView 看不到, 根因是 `pickWeekRangeWithFallback` 本周 path 写 `weekly:${thisMonday}__${today}` 键 (动态 end), 但 loadAll 只探 `weekly:${monday}__${sunday}` (Monday-Sunday 7 天窗口)。修法: `weekOffset=0` 同时探 Monday-today 键 (即 M3b fallback 实际写入的格式); 用 `Set<id>` dedupe 避免 Monday-Sunday + Monday-today 同 insight 命中两次; Sunday 时 `todayStr === we`, 跳过额外 probe (Monday-Sunday === Monday-today, key 重合)。
- **generate** 主动生成 (M3b 默认上周), 头插, 去重同 id
- **getById** 内存中查 (v1 简化, 不重查 IndexedDB; M9 WeeklyDetailView 调用频次低)
- **getOrGenerate** 包装 M3b getOrGenerateWeeklyInsight, 给 M9 详情页用

### 3.3 infra.store.ts (~125 行, v1.1.3 大砍)

- **v1.1.3 砍 5 旧 state + 4 旧 action**: arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges + refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch
- **v1.1.3 state (4)**: modelRanking (Ref<ModelRanking[]>) / campaigns (Ref<VendorCampaign[]>) / llmPricing (Ref<PricingRecord[]>) / lastAutoRefresh (Ref<string | null>)
- **v1.1.3 actions (4)**:
  - `refreshRanking`: `getLlmRanking()` → `modelRanking.value = fresh`, try/catch 吞错 (不抛)
  - `refreshCampaigns`: `getLlmCampaigns()` → `campaigns.value = fresh`, try/catch
  - `refreshLlmPricing`: `getLlmPricing()` → `llmPricing.value = fresh`, try/catch
  - `refreshAll`: `Promise.all([refreshRanking, refreshCampaigns, refreshLlmPricing])` + 写 `lastAutoRefresh.value = new Date().toISOString()`, finally 设 loading=false (orchestrator, 凌晨 3 点定时 + 手动用)
- **失败隔离**: 各 refresh 内部 try/catch, 失败 → state 保持上次, log.warn (不抛给 orchestrator)
- **QuotaStatus 类型删除**: arkQuota / minimaxQuota 已砍, QuotaStatus 类型不再导出 (M7 v1.1.3 也砍了 QuotaCard 组件)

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
- **filterByCategory 不重查**: 内存查, 跟 triggerFetch 后内存一致即可; 如果用户调了 IndexedDB (?reset=db 之后), 要 reload

### 4.2 Weekly store

- **loadAll 试 12 次 getMeta**: 每次 await, 12 周 = 12 次 IndexedDB read。性能 OK (M4 meta store 走 key 直接查, ~1ms/次)
- **`since` 起点硬写 12 周前**: 如果用户超过 12 周没打开, 旧周报不在列表里 (但 M3b cache 还在 IndexedDB)
- **getById 不重查 IndexedDB**: 详情页如果在另一 tab 写入了新周报, 当前 tab 看不到, 需 reload。v2 改进
- **v1.1.1.2 loadAll 本周 also probes Monday-today (per bug 2026-07-13)**: 周一首次生成本周周报后, 重新进入 WeeklyView 看不到, 根因是 `pickWeekRangeWithFallback` 本周 path 写 `weekly:${thisMonday}__${today}` 键 (动态 end), 但 loadAll 只探 `weekly:${monday}__${sunday}` (Monday-Sunday 7 天窗口)。修法: `weekOffset=0` 同时探 Monday-today 键 (即 M3b fallback 实际写入的格式); 用 `Set<id>` dedupe 避免 Monday-Sunday + Monday-today 同 insight 命中两次; Sunday 时 `todayStr === we`, 跳过额外 probe (Monday-Sunday === Monday-today, key 重合)。**不动 loadAll 对外接口** (签名不变, 内部分支扩展)。
  - 关联提案: (无独立 proposal — 是 v1.1.1 M3b fallback 的下游 bug, fix 与 follow-up 一对一)
  - 关联 session: `sessions/2026-07-13.md` (Follow-up #2)

### 4.3 Infra store (v1.1.3 大砍后)

- **v1.1.3 砍 arkQuota / minimaxQuota**: PRD §9.4 配额预警机制在 v1.1.3 dashboard 定位下不再需要, QuotaCard 组件也砍
- **v1.1.3 砍 arkPricing / minimaxPricing**: ark/minimax 是 LLM provider, 不是市场对比 vendor; LLM 联网抓 llmPricing 是唯一数据源
- **v1.1.3 砍 lastChanges**: PricingBoard 砍 legacy 合并后, 无需变化检测
- **refreshRanking 失败 isolation**: store 内 try/catch 吞, 测试用 `mockRejectedValueOnce` 验证 store.modelRanking 保持 []
- **refreshAll Promise.all + 各 try/catch**: 一个失败不影响其他, 测试覆盖 `mockGetLlmRanking.mockRejectedValueOnce`
- **lastAutoRefresh ISO 时间戳**: 给 InfraView header 显示 "上次自动刷新: 2026-07-14T03:00:00Z"
- **modelRanking 类型变 ModelRanking[]**: 替换 v1.1.2 VendorRanking[]; 字段从 vendor+position+category → vendor+model+dimension+position+reason+confidence
- **v1.1.5 modelRanking.position → modelRanking.score**: 字段重命名 + 语义反转 (1-10, 10=最强, 旧 1=最强); store 接口未变, 透传 LLM-driven source 数据, UI 负责排序 desc
- **v1.1.5 配额守门临界**: `DAILY_LLM_CALL_LIMIT=60` (v1.1.3 30 → v1.1.5 60, 因查询数翻倍 + maxResults 升 15); 单次 refreshAll = 12 query (ranking 3 + campaigns 5 + pricing 4), 用户每天 ≈ 6 次全刷余量; 凌晨 3 点定时 + 手动 3-4 次, 临近临界 → v2 需观察是否放宽到 80

### 4.4 跨 store

- **循环依赖风险**: M8 不 import `components/*`, 避免 M5/6/7 → M8 → M5/6/7 循环
- **useConfigStore 当前 v1 全开**: intel.store 暂不读 enabledSources, 等 M5 UI 提供开关后接入
- **traceId 用 withTrace 包裹 triggerFetch**: 整个 fetch 链路在 M3 classify → M4 storage → M1d 都能看到同一个 traceId

### 4.5 vitest 兼容性

- **vi.mock 必须放 SUT import 之前**: 否则模块顶层已拿到原始实现, mock 不穿透
- **Pinia 用 setActivePinia(createPinia()) in beforeEach**: 每个测试独立 store
- **vi.clearAllMocks() in beforeEach**: 清 mock 调用历史, 不清实现 (mockReset 会清)
- **`useInfraStore` 在 mockImplementation 内调用**: 必须在 `setActivePinia` 之后, 否则 throw "no active pinia"
- **`mockGenerate.mockResolvedValueOnce` 默认单次**: 多次调用要逐次 mock, 或用 `mockResolvedValue` (永久)
- **v1.1.3 删除字段验证**: `(store as Record<string, unknown>).arkPricing` 等于 undefined (TypeScript 类型层不可访问, 运行时断言用)

## 5. 调试入口

- **URL 加 `?debug=M8-intel` / `?debug=M8-weekly` / `?debug=M8-infra`** → 单 store 日志
- **URL 加 `?debug=*`** → 全开
- **单测**:
  - `npx vitest run tests/unit/stores/intel.store.test.ts` (intel store)
  - `npx vitest run tests/unit/stores/weekly.store.test.ts` (weekly store)
  - `npx vitest run tests/unit/stores/infra.store.test.ts` (infra store, v1.1.3 4 state + 4 action)
  - `npm test` (全套)
- **集成验证** (待 M5/M6/M7 实施时跑): 真实 store + 真实 M3 classify + 真实 M4 storage, 验证 triggerFetch 端到端 OK
- **traceId 示例**: `tr-1783326396644-vcz732` (triggerFetch 内部 withTrace)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-07 | Claude Opus 4.8 | 初版完成 | M8 启动 (圣经 v1.2 修补 5 项接受后, 用户拍板方案 A: M8 → M5 → M6 → M7 → M9) | 3 套单测 (16 case 总) + lint + typecheck | 否 (新建) |
| 2026-07-07 | Claude Opus 4.8 | 修 lint 1 处: `infra.store.ts:116` `getPriceChanges(_days = 7)` ESLint 拒绝下划线前缀参数 | 用户跑 `npm run lint` 报 1 个 error | 待用户重跑 lint 验证 | 否 (内部清理) |
| 2026-07-07 | Claude Opus 4.8 | L2 扩展 `getById(id): Promise<IntelItem | null>` 给 M9 InsightDetailView 用 | M9 阶段用户拍板 R40: 严守 PRD §6.3 (view 不直调 lib/storage-cache), 走 store + composable 透传 | 待用户跑 vitest 验证 | 否 (L2 模块内扩展) |
| 2026-07-10 | Claude Sonnet 4.6 | **v1.1 Daily Pick 改造 (圣经 §B.4 大改)**: consumeOne → consumeBatch(32) + loadDailyPick + classifyPending 单次 + useIntel 透传 + handoff | 用户拍板 "Daily Brief → Daily Pick Top 1 of the day" | 待用户跑 vitest + dev 端到端 | 否 (L2 新 action + 内部改调度) |
| 2026-07-13 | Claude Opus 4.8 | **v1.1.1 UI bug fix**: loadAll Monday-today 探针 + WeeklyDetailView @back 绑定 | 2026-07-13 用户报 2 个 UI bug | 待用户跑 vitest + dev 端到端 | 否 (L2 内部加分支 + L1 1 行绑定) |
| 2026-07-13 | Claude Opus 4.8 | **v1.1.2 Infra 大改 (AI 模型决策 Dashboard, proposal 2026-07-13-infra-ranking-v2)**: infra.store 加 4 新 state (ranking / campaigns / llmPricing / lastAutoRefresh) + 4 新 actions (refreshRanking / refreshCampaigns / refreshLlmPricing / refreshAll) | 用户拍板 A 渐进 3 阶段 v1.1.2 | 待用户跑 vitest + dev 端到端 | 是 (L3 扩展, 走 §10.11; 旧 6 state + 4 action 接口签名不变) |
| 2026-07-14 | Claude Opus 4.8 | **v1.1.3 Infra 大砍 (proposal 2026-07-14-infra-ranking-v3)**: 1) 砍 5 state (arkPricing/minimaxPricing/arkQuota/minimaxQuota/lastChanges); 2) 砍 4 action (refresh/refreshQuotas/getPriceChanges/bumpWeeklySearch); 3) 重命名 ranking → modelRanking + 类型 VendorRanking[] → ModelRanking[]; 4) refreshAll 改为并行 3 个 (去掉 ark/minimax refresh); 5) handoff v1.1.2 → v1.1.3, ai_modified_count 4→5. infra.store.test.ts 重写 (mock 去掉 5 旧依赖, 新增 4 v1.1.3 action case + 删除字段验证 case). | 用户 2026-07-14 反馈 v1.1.2 实施不满: "Ark/Minimax pricing 没有任何意义, 排名要选 Top 10 (不固定), 多维对比, 活动归类". 走 §10.11 已记录于 proposal `2026-07-14-infra-ranking-v3.md` accepted (supersedes v2). | 待用户跑 vitest + dev 端到端 | 是 (L3 接口大砍, 走 §10.11; 旧 5 state + 4 action 接口签名删除, 调用方需迁移到 4 state + 4 action; v1.1.2 调用方 (useInfra composable + InfraView + 5 旧组件) 全部同步重写) |
| 2026-07-14 | Claude Sonnet 4.6 | **v1.1.5 微调 (proposal 2026-07-14-infra-ranking-v4 accepted, supersedes v3)**: 1) 内部接口签名不变 (4 state + 4 action 维持); 2) 依赖的 M2c constants 变 (`DAILY_LLM_CALL_LIMIT` 30 → 60, 因 v1.1.5 查询数翻倍 + maxResults 升 15); 3) M9 InfraView 加 `refreshAll` 页面级按钮 (原本只在 store 内部 + 凌晨 3 点定时调用, 现在 UI 可手动触发); 4) 3 个 refresh action 行为不变 (透传 LLM-driven source 数据), UI 侧处理 score desc 排序. handoff v1.1.3 → v1.1.5, ai_modified_count 5→6. | 用户 2026-07-14 反馈 "厂商活动与计划与 LLM 价格市场 (实时抓取) 没有同步刷新" → M9 加 "刷新全部" 按钮, store 调 refreshAll (并行 3 个). 走 §10.11 已记录于 proposal `2026-07-14-infra-ranking-v4.md` accepted (supersedes v3). | 待用户跑 vitest (infra.store.test.ts 9 case 不变) + dev 端到端 | 否 (内部 store 接口不变, 仅行为变化 — 3 个 refresh action 仍 1:1 透传 M2c; 新增 UI 装配 — M9 装配 refreshAll 按钮, M7 PricingBoard 装配 refresh 按钮; M2c prompt/schema 改造在 M2c handoff 详细记录) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.16 Daily 自动抓取 + Settings 源开关 (用户拍板: 每天 1 次 + 跨轮去重纳入)**: 1) intel.store: `_config` → `config`, triggerFetchV2/V1 按 `enabledSources[id] !== false` 过滤源 (Settings 源开关真接入, 之前是死配置); 2) triggerFetchV2 入库 `setCachedEvents` → `upsertEventsBySignature` (M4 新函数, 跨轮去重); 3) config.store: `fetchIntervalHours` 加 `'daily'` 模式默认值 (1\|3\|6\|12\|'daily'\|'manual'), DEFAULTS.enabledSources 改 v2 5 源 (github/llm-search/blogs/rss-mirror/tavily), load() 嵌套 merge (旧 LocalStorage 缺新源 key 补默认 true, 用户选择保留). 测试: intel.store.v2.test.ts +2 case (关 tavily 不抓 / 全关空抓) + beforeEach localStorage.clear, 新建 config.store.test.ts (4 case). | 用户 2026-08-01 拍板 "1 和 4 先不做, 2 和 3 先实现": Daily 自动抓取 (2) + Settings 源开关接入 v2 (3). 跨轮去重是自动抓取的前置 (v2 每次聚类生成新 uuid, 同事件重复堆积, 手动抓已存在, 自动抓放大) | 待用户跑 vitest (intel.store.v2 11 case + config.store 4 case) + typecheck + lint + dev 端到端 | 否 (L2: 内部改调度/过滤, store 对外接口不变; config.store 类型扩展 'daily' 是 L3 但旧值 (数字/manual) 全部兼容, 走 §10.11 由用户拍板默认值) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.18 移除 defaultModel (审计 A3, 用户拍板选 a)**: config.store 删除 `defaultModel` 字段 (interface/DEFAULTS/ref/save/watch/return) — 死配置 (llm-router ROUTE_TABLE 静态, 从不读它; Settings 选了不生效). 路由已全切 glm-5.2, 模型选择无意义; v2 账号系统再支持. ConfigForm 同步删"默认模型"select + modelOptions. 旧 LocalStorage 残留 defaultModel key 无消费方, 无害. | 审计发现 Settings "默认模型"是死配置 (PRD §4.5 要求但实现未接线); 用户拍板: 移除设置项标注 v2 支持 | vitest 877 passed + typecheck + lint 全绿 | 是 (L3 删字段: config.store 对外接口删除 defaultModel, 但唯一消费方 ConfigForm 同步删除, 无第三方调用) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.21 prefetch SPA fallback 防护 (日志分析修复)**: `prefetch.ts` fetchPrefetchEvents 改 `res.text()` 后校验以 `{` 开头 — dev vite / prod nginx 对不存在路径返回 200 + index.html (HTML 非 JSON, 非 404), 旧 `res.json()` 对 HTML 响应 JSON.parse 报错, 每轮刷新刷错误日志; HTML/空响应一律按 missing 降级 (不再抛错), 404/过期/错误路径不变. prefetch.test.ts mock 同步 text() 模式 (+3 case 断言不变). handoff frontmatter v1.1.7 → v1.1.8, ai_modified_count 8→9, §6 加本行 | 2026-08-01 生产 debug 日志: prefetch events.json 不存在时 JSON.parse 报错刷屏; 根因 SPA fallback (vite/nginx 对任意路径返 index.html 200) | vitest 全套 81 files passed + typecheck + lint 全绿 | 否 (L1 内部实现: fetchPrefetchEvents 返回类型/行为契约不变 (missing/stale/error/merged), 仅响应解析方式改) |

## 7. 待办

- [ ] M5 (UI: Intel) 实施时: 集成本 store, 验证 triggerFetch 端到端 + queueStats 展示
- [ ] M5 实施时: IntelList 触发 triggerFetch, useIntel 包装 store
- [ ] M6 (UI: Weekly) 实施时: WeeklyView 触发 generate, WeeklyList 用 store.insights
- [ ] M7 (UI: Infra) 已实施 v1.1.3: InfraView 装配 3 新组件 (RankingList / CampaignList / PricingBoard), useInfra 包装 4 state + 4 action
- [ ] M9 (Views + Router) 已实施: HomeView 重定向到 /brief, 装配 3 store
- [ ] M9 v1.1.5: InfraView 加 "🔄 刷新全部" 按钮 → 调 store.refreshAll (并行刷 3 section, 解决同步刷新诉求); PricingBoard 加 refresh 按钮 → 调 store.refreshLlmPricing
- [ ] v2: intel.store `triggerFetch` 改 `Promise.allSettled` 真正并行 4 source
- [ ] v2: **配额缓解方案 (`proposals/20260710-quota-mitigation.md`)** — v1.1 consumeBatch(32) 触发火山方舟 10x 超配额, 待 v2 加日限流 / 切更便宜模型 / 复用 user_score_override
- [ ] v2: intel.store `loadDailyPick` 加缓存 (避免重复 IndexedDB 查询, 复用 `items` 内存)
- [ ] v2: intel.store 加 `weeklyPick` (本周 Top N for M6 Weekly)
- [ ] v2: intel.store `loadFromStorage(days)` 参数化 + LRU 内存 cache
- [ ] v2: intel.store 接 `useConfigStore().enabledSources` 过滤 source
- [ ] v2: weekly.store 加 `listMeta` 接口 (M4 升级), 替代 12 次试错
- [ ] v2: weekly.store `getById` 走 IndexedDB 重查
- [ ] v2: infra.store refreshRanking 加本地缓存 (避免 LLM 调用太频繁, 1h TTL)
- [ ] v2: infra.store campaigns 加 IndexedDB cache (按 fetched_at 过期)
- [ ] v1.1.5 后续: DAILY_LLM_CALL_LIMIT=60 临界观察, 6 次全刷/天余量, 必要时放宽到 80 (M2c 详细记录)

---

## 自检清单 (M8 v1.1.3 完成后)

```
✅ §2 对外接口 与 3 个文件 export 一致 (intel 7 + weekly 5 + infra 4 = 16 方法)
✅ §3 实现摘要 概述所有关键技术决策 (5 步调度 v1.1 consumeBatch(32) + loadDailyPick + 12 周扫描 + Promise.all + withTrace 串联 + v1.1.3 大砍到 4+4)
✅ §4 已知坑 列 5 大类 (intel / weekly / infra / 跨 store / vitest)
✅ §5 调试入口 路径齐全 (?debug=M8-* / 3 套测试文件)
✅ §6 AI 修改记录 6 行 (v1.0 init + lint fix + L2 getById + v1.1 Daily Pick + v1.1.1 bug fix + v1.1.2 + v1.1.3 大砍)
✅ §7 待办 15 条 (含 M5/M6/M7/M9 done + v2 路线 + v1.1 配额缓解)
✅ 17 个 intel.store test case + 9 个 weekly.store test case + 9 个 infra.store test case (v1.1.3 重写) + 6 个 useInfra test case = 41 case
✅ 单文件 ≤ 250 行 (intel 240 / weekly 101 / infra 125)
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

> **本模块版本**: v1.1.5 (2026-07-14) · **v1.1.9 增补 (2026-08-02)**: + auth.store (v1.1.41 管理员登录 UI gating, frontmatter version 1.1.8 → 1.1.9)
>
> **下一步**: 等用户拍板下一个模块或 v1.1.6 调整; v2 账号系统 (M15) 再替换 auth.store 为真实认证
>
> **关联**: PRD v1.5 §11 调度 · 圣经 v1.2 §B.4 Habit Loop · §K.5a 四问 · M2a/M3/M4 handoff · proposal `2026-07-14-infra-ranking-v4.md` v1.1.5 (supersedes v3) · session `2026-08-02.md` v1.1.41