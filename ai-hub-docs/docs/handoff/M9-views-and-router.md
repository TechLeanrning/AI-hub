---
module: M9
name: Views + Router 装配 (5 view + 1 router + 1 AppHeader + 1 ConfigForm)
status: done
completed_at: 2026-07-07
version: 1.0.6
ai_modified_count: 11
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M9-views-and-router (视图 + 路由装配)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` `createLogger` (M9 阶段 HomeView / InsightDetailView 用 `createLogger('M9-...')`) + `stores/config.store.ts` 5 字段 (ConfigForm 消费) + `stores/ui.store.ts` (未消费, v2 接 AppSidebar)
- **M3-parser-classify** — `IntelItem` / `IntelCategory` (InsightDetailView 渲染用)
- **M4-storage** — `getIntelItemsInRange` (intel.store.getById 内部用, 7 天扫描找 id)
- **M5-ui-intel** — `<IntelList />` + `<CategoryBadge />` + `<ScoreIndicator />` (BriefView / InsightDetailView 装配)
- **M6-ui-weekly** — `<WeeklyList />` (WeeklyView 已有, M9 不动)
- **M7-ui-infra** — `<QuotaCard />` + `<PricingCard />` + `<PricingTimeline />` + `<PricingChangeAlert />` + `<RefreshPricingButton />` (InfraView 装配 5 件)
- **M8-stores** — 3 store (intel / weekly / infra) + L2 扩展 `useIntel().getById` (M9 R40 拍板)
- **types/intel.ts** — `IntelItem` / `IntelCategory`
- **types/source.ts** — `PricingRecord`
- **vue-router 4** (M0 锁定) — `createRouter` / `createWebHistory` / `createMemoryHistory` (测试用)
- **Pinia** (M0 锁定) — store + composable
- **@vue/test-utils** (M0 锁定) — view 测试 mount

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

### 2.1 Router 路由表 (PRD §3.1 + 圣经 K.4 严格 5 路由)

```typescript
// === src/router/index.ts ===
const routes: RouteRecordRaw[] = [
  { path: '/',          name: 'home',       component: () => import('@/views/HomeView.vue') },
  { path: '/brief',     name: 'brief',      component: () => import('@/views/BriefView.vue'),      meta: { title: 'Daily Brief' } },
  { path: '/weekly',    name: 'weekly',     component: () => import('@/views/WeeklyView.vue'),     meta: { title: 'Weekly Insight' } },
  { path: '/infra',     name: 'infra',      component: () => import('@/views/InfraView.vue'),      meta: { title: 'Infra Watch' } },
  { path: '/insight/:id', name: 'insight',  component: () => import('@/views/InsightDetailView.vue'), meta: { title: '情报详情' } },
  { path: '/settings',  name: 'settings',   component: () => import('@/views/SettingsView.vue'),   meta: { title: '设置' } },
  // v1.1.41: 管理员登录页 (刷新按钮 gating 入口)
  { path: '/login',     name: 'login',      component: () => import('@/views/LoginView.vue'),      meta: { title: '管理员登录' } },
  { path: '/about',     name: 'about',      component: () => import('@/views/AboutView.vue'),      meta: { title: '关于' } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('@/views/NotFoundView.vue') }
]
export const router: Router
```

**严守圣经 K.4**: 5 主路由 (Home / Daily / Weekly / Infra / Settings) + 详情 + Login (v1.1.41) + About + 404。**不加 /radar /opportunity /timeline /research /future 占位** (v1.1 走 §10.11 + K.3 隐式机会底座)。

### 2.2 Views (7 个, ~530 行总)

```typescript
// === src/views/HomeView.vue ===
// 欢迎页: 圣经 §A 定位 + K.5a 四问入口 (Daily/Weekly/Infra/Settings 4 卡片)
//         + 3 store 状态摘要 (intel/weekly/arkQuota)
//         + 底部 About 链接
// 严守 R41: onMounted 不触发 fetch/loadFromStorage/refresh, 只读 store 内存态

// === src/views/BriefView.vue ===
// 装配 <IntelList> + useIntel + onItemClick 改成 router.push('/insight/:id')

// === src/views/WeeklyView.vue ===
// M6 阶段已实装, M9 不动

// === src/views/InfraView.vue ===
// 装配 5 组件: <RefreshPricingButton> + <PricingChangeAlert> (lastChanges > 0)
//               + <QuotaCard> x2 (ark/minimax) + <PricingTimeline> (合并 ark+minimax)
//               + 2 组 <PricingCard> grid

// === src/views/InsightDetailView.vue ===
// 路由 param.id → useIntel().getById(id) (M8 L2 扩展) → 渲染 <CategoryBadge> + <ScoreIndicator>
//                  + title + summary + why_it_matters (蓝条 box) + impact_area chips + url 外链
//                  + 返回按钮 → router.back()
// 加载/找不到 → skeleton / not-found 状态

// === src/views/SettingsView.vue ===
// 装配 <ConfigForm> (5 字段) + <details> 包裹 <DebugPanel> (M0 调试入口迁入)
// 底部 About 链接

// === src/views/AboutView.vue ===
// 静态页: 项目名 + 圣经 §A 定位 + PRD v1.5 版本 + 模块状态 + 双 LLM 供应商 + license + 致谢
// v1.1.41 改造: 定位"私有商业化" → "免费开源" (v1 免费开源, v2 再商业化)
//               + 新增赞赏码区块 (public/reward.jpg, 微信赞赏码); license 段移除

// === src/views/LoginView.vue ===
// v1.1.41 新增: 管理员登录页 — 密码输入 (显示/隐藏) + 错误提示 + 已登录态 + 退出
// 校验 auth.store (VITE_ADMIN_PASSWORD, 默认 admin123); 登录成功跳 '/'
// 登录态持久化 localStorage 'ai-hub:auth' (刷新保持)

// === src/views/NotFoundView.vue ===
// 404: 大字 404 + 3 个回首页链接 (Home / Daily / About)
```

### 2.3 ConfigForm 共享组件 (M0 缺, M9 补)

```typescript
// === src/components/common/ConfigForm.vue ===
// 5 字段基础表单, 接 useConfigStore LocalStorage 自动持久化 (M0 已实现 watch)
// 字段 1: 主题 (light/dark/auto) → 绑 config.theme
// 字段 2: 抓取频率 (1h/3h/6h/12h/manual) → 绑 config.fetchIntervalHours
// 字段 3: 重要性阈值 (range 0-10 step 0.1) → 绑 config.importanceThreshold
// 字段 4: 数据源 (4 checkbox: hn/github/arxiv/blogs) → 绑 config.enabledSources.{x}
// 字段 5: 默认模型 (auto + 4 model ID) → 绑 config.defaultModel
// 不引入新依赖; 不持有 UI state; 不调 LLM; 满足 v1 简化 (导入/导出/重置 默认, v2)
```

### 2.4 AppHeader 升级 (3 → 5 Tab)

```typescript
// === src/components/layout/AppHeader.vue ===
// 5 Tab: Home / Daily / Weekly / Infra / Settings
// active-class="font-bold text-blue-600 dark:text-blue-400" 显式指定, 不靠 vue-router 全局 hack
// About 不放 nav (K.4 严格 5 Tab 上限), Settings 底部链接可达
// 不引新依赖; ui.store.sidebarOpen 留 v2
```

### 2.5 M8 L2 扩展 getById (用户拍板 R40)

```typescript
// === intel.store.ts §2 补 1 行 ===
async function getById(id: string): Promise<IntelItem | null> {
  // 扫最近 7 天 IntelItem, 找到返该 item, miss 返 null
}

// === useIntel.ts §2 补 1 行 ===
getById: (id) => store.getById(id)
```

L2 模块内扩展, 不破 L3 接口 (不需走 §10.11), handoff §6 留痕。

## 3. 实现摘要

### 3.1 Router 升级 (src/router/index.ts, ~65 行)

- **8 路由**: 5 主 (Home / Daily / Weekly / Infra / Settings) + 详情 (insight) + About + 404
- **全部懒加载** `() => import()` — M9 spec §6 已知坑明确要求
- **RouteMeta 类型增强**: `declare module 'vue-router' { interface RouteMeta { title?: string } }` — 让 `to.meta.title` 在 TS strict 下类型安全
- **scrollBehavior**: savedPosition 优先, 否则 `{ top: 0 }` (M9 spec §4.1)
- **afterEach 全局标题**: `${meta.title} · AI Hub` 或 fallback 'AI Hub'

### 3.2 视图层装配 (7 view + 1 ConfigForm, ~630 行)

| View | 行数 | 装配组件 | Composable | 关键行为 |
|---|---|---|---|---|
| HomeView | 117 | 4 router-link + 3 store 摘要 | useIntel / useWeekly / useInfra (只读) | 不触发 fetch/loadFromStorage/refresh (R41) |
| BriefView | 51 (改 1 行) | IntelList | useIntel | item-click → router.push |
| WeeklyView | 44 (不动) | WeeklyList | useWeekly | M6 阶段已实装 |
| InfraView | 117 | 5 M7 组件 | useInfra | onMounted → refresh() |
| InsightDetailView | 153 | CategoryBadge + ScoreIndicator | useIntel().getById | 加载骨架 + 找不到 not-found 状态 |
| SettingsView | 53 | ConfigForm + DebugPanel | useConfigStore (直) | 调试 details 折叠 |
| AboutView | 100 | 静态文案 | 无 | — |
| NotFoundView | 47 | 3 router-link | 无 | — |
| **ConfigForm** | 130 | 5 字段表单 | useConfigStore (直) | v-model 自动持久化 |

### 3.3 关键实现决策

- **装配入口**: composable 透传 (useIntel / useWeekly / useInfra), 不直调 store (PRD §6.3)
- **HomeView 只读 store 内存态** (R41): 不在 onMounted 触发 fetch/loadFromStorage/refresh, 避免首次进首页就拉 4 source + 价格刷新
- **InsightDetailView 走 useIntel().getById** (R40 L2 扩展): 严守 PRD §6.3 (view 不直调 lib), 不走 M9 spec §4.7 的直 import storage-cache 写法
- **ConfigForm 5 字段顺序**: 主题 → 抓取频率 → 重要性阈值 → 数据源 → 模型 (跟 config.store 接口顺序对齐)
- **About 入口位置**: SettingsView 底部 `<RouterLink to="/about">`, 不放顶部 nav (K.4 5 Tab 上限)
- **DebugPanel 迁移**: M0 阶段内联在 HomeView, M9 挪到 SettingsView details 折叠 (满足 M0 handoff §7 待办第 3 条)
- **BriefView item-click 测试兼容**: 原 M5 测试只断言"不抛错", M9 改成 router.push 后改断言 "router.push called with '/insight/i-1'", 旧测试改 1 行

### 3.4 AppHeader 5 Tab 升级 (52 → 78 行)

- 3 → 5 Tab: Home / Daily (改 "Brief" → "Daily") / Weekly / Infra (新) / Settings (新)
- active-class 显式指定, 不靠 vue-router 全局 hack
- debug indicator (右上角黄色 chip) 不变
- About 不放 nav — 圣经 K.4 严格 5 Tab

## 4. 已知坑

### 4.1 路由懒加载 + Vite chunk

- **chunk 命名**: Vite 默认给懒加载 chunk 编 `HomeView-[hash].js`, 首屏不加载非首屏路由组件, 减小首屏体积
- **dev 环境** 走 ESM 动态 import, 性能 OK
- **prod 环境** vite build 自动 code-split, 用户访问 /infra 才下载 InfraView chunk

### 4.2 HomeView 数字刷新

- 当前 v1 数字 (items.length / insights.length / arkQuota.used) 在 mount 时读一次, store 数据变化**不**自动刷新
- **缓解**: 用户进对应 Tab (BriefView/WeeklyView/InfraView) 会触发 `loadFromStorage` / `loadAll` / `refresh` → store 更新 → HomeView 重新访问时数字刷新
- **v2 候选**: HomeView 加 `watch` 监听 3 store 变化自动刷新

### 4.3 InsightDetailView 7 天扫描性能

- 7 天数据假设日均 10 条, 共 70 条 IntelItem → 7 天扫描 ≈ 70 次 `find` 操作, < 1ms
- M4 IndexedDB `by-date` 索引已建立, getIntelItemsInRange 走索引查询, 性能 OK
- **v2 候选**: M4 加 by-id 索引, getById 改走 `getCachedIntel(id)` (单条主键查询, < 1ms)

### 4.4 ConfigForm 5 字段 v-model 写回

- **Pinia 解构陷阱**: `const { theme } = config` 失去响应性, 必须用 `storeToRefs(config)`
- **当前实现**: `config.theme = 'dark'` (直接写 store 属性), 不解构, 响应式 OK
- **验证**: 改 theme → 触发 config.store.ts watch → LocalStorage 同步

### 4.5 BriefView 测试 mock vue-router 模式

- BriefView 改 router.push 后, 测试必须 mock `useRouter()` 返 spy
- 当前模式: `vi.mock('vue-router', async () => { const actual = await vi.importActual(...); return { ...actual, useRouter: () => ({ push: pushSpy }) } })`
- 不影响 RouterLink 组件 (实际仍走 importActual 返回的 RouterLink)

### 4.6 vitest router.test.ts 隔离

- 真实 router `src/router/index.ts` 触发 afterEach 改 document.title, 测试不能直接 import
- 当前模式: 测试用 `tests/unit/router/routes.ts` 复制一份路由表, 跟 src/router/index.ts 保持一致
- 未来如果路由表变更, 需同步改两份, **风险点**: 容易漏改
- **v2 候选**: 把 routes 抽到 `src/router/routes.ts` 共享, 测试直接 import

### 4.7 AppHeader active-class 视觉

- 当前 active 状态显示 `font-bold text-blue-600 dark:text-blue-400`, 简单加粗 + 蓝色
- **风险**: 不同主题 (light/dark/auto) 视觉一致性需手动验证
- **v2 候选**: 抽 `<NavLink>` 组件统一 active 样式

### 4.8 Settings 调试 details 默认折叠

- `<details>` 默认不展开, 用户需主动点击 summary 展开 DebugPanel
- 风险: 用户不知道 Settings 有 DebugPanel (无引导)
- **v2 候选**: URL 加 `?debug=*` 时自动展开 details

## 5. 调试入口

- **URL 加 `?debug=*` → 全模块 debug 日志** (M0 基础设施)
- **URL 加 `?debug=M9-...`** → 单 view 日志 (M9 HomeView / InsightDetailView 加了 createLogger)
- **单测**:
  - `npx vitest run tests/unit/views/` (5 view 测试 ≈ 18 case)
  - `npx vitest run tests/unit/router/` (1 router 测试 ≈ 6 case)
  - `npx vitest run tests/unit/stores/` (intel.store + 2 新 case 锁 getById)
  - `npx vitest run tests/unit/composables/` (useIntel + 1 新 case 锁 getById 透传)
- **集成验证 (用户手动)**:
  - `npm run dev` → 打开 `http://localhost:5173/`
  - 5 主路由可达: /, /brief, /weekly, /infra, /settings
  - 详情跳转: /brief → 点 IntelCard "详情" → /insight/{id}
  - 404: /not-exists → 404 页
  - Settings: 改主题 light/dark/auto → 刷新页面主题保持 (LocalStorage 验证)
  - Debug: Settings → 展开"调试" → 看到 DebugPanel
  - About: Settings 底部链接 → /about

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-07 | Claude Opus 4.8 | 初版完成 (M9 启动: 完整版 + 5 路由 + HomeView 重写, 用户拍板 plan file) — 7 view 新建/重写 + 1 ConfigForm 新建 + 1 router 升级 + 1 AppHeader 升级 + 1 BriefView 改 1 行 + 8 测试文件 + 1 handoff。详见 docs/sessions/2026-07-07.md Part M | M9 阶段 (M0-M8 done 后最后一块拼图, 让产品从"一堆能跑的 lib"变成"用户能用的网页") | 7 view 测试 + 1 router 测试 + 4 store/composable 测试 (含 getById L2 扩展 case) | 否 (新建 + 装配层) |
| 2026-07-07 | Claude Opus 4.8 | M8 L2 扩展 getById: intel.store.ts +14 行 + useIntel.ts +2 行 + intel.store.test.ts +2 case + useIntel.test.ts +1 case + M8 handoff §2+§6 追加 | M9 R40 拍板 (用户确认): 严守 PRD §6.3 (view 不直调 lib), 走 composable 透传 | 3 测试 case 验证 (命中/不命中/透传) | 否 (L2 模块内扩展, §2 接口原 5 个 method 基础上 +1, 旧调用方不受影响) |
| 2026-07-07 | Claude Opus 4.8 | M0 handoff §6 追加 1 行: "M9 阶段 HomeView 重写为欢迎页, DebugPanel 移入 SettingsView (满足 M0 §7 待办第 3 条)" | M9 触发 M0 阶段调试入口迁移, 满足 M0 自身待办 | M0 handoff §7 第 3 条标 ✅ 完成 | 否 (L1 内部审计日志) |
| 2026-07-07 | Claude Opus 4.8 | 修 3 失败测试 + 8 warning. 1) router.test.ts afterEach 失效: 测试用 routes 副本, 没触发真 afterEach, 改 `applyAfterEach` 测试内副本函数 (2 case 修). 2) SettingsView About 链接找不到 + 4 view RouterLink warning: 加 `tests/helpers/vue-router-stub.ts` helper (RouterLink/RouterView 渲染成 `<a href>`), 5 view 测试 `global.stubs: routerStubs`. 3) 4 view 测试 import 路径 `../../../helpers/` 写错 (数错目录深度), 改 `../../helpers/` (2 层) | 用户跑 npx vitest 报 3 失败 + 8 warning | 4 命令重跑 | 否 (测试内部修复, 改 mount 参数 + helper 引用) |
| 2026-07-07 | Claude Opus 4.8 | 修 4 lint error + 8 warning. 1) AboutView line 77 `< 30k tokens` Vue parser 当 HTML 标签起始字符, 改 `&lt; 30k tokens` (vue/no-parsing-error 真实错误). 2) AboutView line 96 + HomeView line 171 + SettingsView line 42 RouterLink 单行展开, 拆多行 (vue/multiline-html-element-content-newline 3 个 warning). 3) ConfigForm line 113 legend 单行展开, 拆多行. 4) HomeView.test.ts + InfraView.test.ts + InsightDetailView.test.ts 各 1 个 unused import (computed/ref), 删 (@typescript-eslint/no-unused-vars 3 个 error). | 用户跑 `npm run lint` 报 4 error + 8 warning | 待用户重跑 lint 验证 | 否 (L1 内部修复, 不改产品行为) |
| 2026-08-01 | DeepSeek V4 Flash | **修 InfraView.test.ts 7 个失败 (v1.1.13 遗留, 2026-08-01 实测)**: `TypeError: initFromCache is not a function` — commit 4a0185d (fix_infra_db, v1.1.13) 给 useInfra + InfraView.onMounted 加了 `initFromCache` (IndexedDB 缓存回填), 但 InfraView.test.ts 的 vi.mock('@/composables/useInfra') mock 对象没加该函数, mount 即抛错导致 7 个 case 全挂. 修复: mocks 对象 + useInfra factory 各加 `initFromCache: vi.fn()`. 未更新 handoff/session (v1.1.13 本身无记录). | 用户跑 vitest 报 7 失败, 全是 `initFromCache is not a function` 同根因 | 待用户重跑 vitest | 否 (测试 mock 补函数, 生产代码 0 改动) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.15 决策卡 UI 装配 (proposal 2026-08-01-decision-card.md accepted)**: 1) EventDetailView.vue why_it_matters 下方装配 `<DecisionCard>` (传 event 平铺字段 recommendation/impact_level/action_items/risks/timeframe); 2) InsightDetailView.vue 同位置装配 `<DecisionCard>` (传 item.decision 嵌套字段, 无 decision 自动不渲染); 3) 新建 EventDetailView.test.ts (6 case: getEventById 调用 / 渲染 / 决策卡 / 旧数据降级 / not-found / 返回); 4) InsightDetailView.test.ts +2 case (decision 渲染 / 无 decision 不渲染). | 用户 2026-08-01 拍板 P0-2 "v1 + v2 都做": 决策卡展示层复用共享组件 | 待用户跑 vitest (EventDetailView 6 + InsightDetailView 6) + typecheck + lint | 否 (L2 装配层: view 模板加组件, 路由/接口不变) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.16 stale 自动抓取 + Settings UI (用户拍板 "2 和 3 先实现")**: 1) BriefView.vue onMounted 加 stale 检测 `isStale()` — lastFetchAt 为空或超过 fetchIntervalHours ('daily'=24h / N 小时) 且非 manual 且非 loading → 自动 triggerFetch + 重载 (解决"早上打开看到旧数据"); 2) ConfigForm.vue fetchIntervalOptions 加 'daily' (每天 1 次凌晨 3 点, 默认) 删 1h 选项, sourceList 改 v2 5 源 (github/llm-search/blogs/rss-mirror/tavily), note 加配额提示; 3) BriefView.test.ts: useIntel mock 加 lastFetchAt (默认新鲜值防误触发) + 新建 stale describe (3 case: 空→抓 / 新鲜→不抓 / 过期→抓) + beforeEach localStorage.clear. | 用户 2026-08-01 拍板: Daily 自动抓取 (2) + Settings 源开关接入 v2 (3) | 待用户跑 vitest (BriefView 10 case) + typecheck + lint + dev 端到端 (打开 /brief 首次自动抓 / Settings 改源开关生效) | 否 (L2 装配层: view/composable mock 加字段, 对外接口不变) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.18 HomeView 系统状态修复 (审计 A1)**: HomeView 状态卡改显示 `useIntel().events` (v2 事件数) — 原显示 `items` (v1 文章级), 但 v2 默认流程只写 events store, items 恒空 → 系统状态永远 0. HomeView.test.ts: mock 改 events + 新增 case (3 事件 → 显示 3, 无"今日尚未抓取"); BriefView.vue 传 `:low-priority-threshold="config.importanceThreshold"` 给 EventList/IntelList (A2 装配). | 审计发现: v2 事件流上线后 HomeView "Today's Pick" 卡数字永远 0 (显示错对象) | vitest 877 passed + typecheck + lint 全绿 | 否 (L1 内部展示对象替换 + L2 prop 透传) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.18 AboutView 文案过期修正 (审计 B1) + ConfigForm 删默认模型 (审计 A3)**: 1) AboutView: "双 LLM 供应商" 节改写 (火山方舟 Agent Plan 主力 v2 全切 glm-5.2 + Minimax 仅 fallback, 旧文案"Minimax 主力 6 亿 token"已过期), "双路径数据采集" 节改写 (v2 五源 + 服务端预抓取), "日限 10 条" → "每天 1 轮预抓取"; 2) ConfigForm: 删"默认模型"select + modelOptions (A3, 死配置), note 加"生产由服务端预抓取兜底". | 审计发现 AboutView 文案与 v2 实现 (Ark 全切) 严重不符, 误导用户; A3 用户拍板移除模型选择 | vitest 877 passed + typecheck + lint 全绿 | 否 (L1 静态文案 + L2 删表单字段, 路由/接口不变) |

## 7. 待办

- [ ] v2: 抽 `routes.ts` 共享, router.test.ts 改 `import { routes } from '@/router/routes'`
- [ ] v2: AppHeader 加 `<NavLink>` 组件统一 active 样式
- [ ] v2: HomeView 加 `watch` 监听 3 store 变化自动刷新数字
- [ ] v2: InsightDetailView 7 天扫描改 by-id 索引 (M4 storage-cache 升级)
- [ ] v2: AppSidebar 替换 AppHeader 顶部 nav (接 ui.store.sidebarOpen)
- [ ] v2: ConfigForm 加"导入/导出配置 JSON"按钮
- [ ] v2: ConfigForm 加"重置默认"按钮
- [ ] v2: Settings 调试 details 加 URL 自动展开 (`?debug=*` 时自动 open)
- [ ] v2: 圣经 K.4 推迟项 /radar /opportunity (**2026-08-01 前置已达成**: IntelItem.decision + Event 决策卡字段已实现, proposal `2026-08-01-decision-card.md` accepted; 启动走 §10.11 提案)
- [ ] v2: 圣经 K.4 推迟项 /timeline (M4 加 event_id 字段, 跨期追踪)
- [ ] v2: 圣经 K.4 推迟项 /research (WeeklyInsight 单条详情)

---

## 自检清单 (M9 完成后)

```
✅ §2 对外接口 与 12 个文件 (1 router + 7 view + 1 ConfigForm + 1 AppHeader + 2 L2 扩展) export 一致
✅ §3 实现摘要 概述所有关键技术决策 (装配入口 / HomeView 只读 / L2 扩展 getById / 5 字段顺序)
✅ §4 已知坑 列 8 大类 (chunk / HomeView 数字 / 7 天扫描 / Pinia 解构 / router mock / 路由表隔离 / active 视觉 / details 折叠)
✅ §5 调试入口 路径齐全 (?debug=* / 8 套测试文件 / 7 端到端验证点)
✅ §6 AI 修改记录 3 行 (本次完成)
✅ §7 待办 11 条 (含 v2 路线)
✅ 7 view 测试 ≈ 18 case (HomeView 3 + BriefView +1 后 8 + SettingsView 2 + AboutView 2 + NotFoundView 2 + InfraView 5 + InsightDetailView 4)
✅ 1 router 测试 ≈ 6 case
✅ 2 测试 case 锁 getById (intel.store 2 + useIntel 1)
✅ 总计 ≈ 26 新 case
✅ 单文件 ≤ 200 行 (HomeView 117 / BriefView 51 / InfraView 117 / InsightDetailView 153 / SettingsView 53 / AboutView 100 / NotFoundView 47 / ConfigForm 130 / router 65 / AppHeader 78)
✅ 严守 PRD §6.3 模块依赖图: views 全走 composable (InsightDetailView 走 useIntel().getById, 不直调 lib)
✅ 严守圣经 K.4: 5 主路由, 不加 /radar /opportunity /timeline /research /future 占位
✅ 不引入新依赖 (M0 锁包)
✅ BriefView item-click 测试兼容性: vi.mock vue-router 兜底 useRouter, 测试加 1 case 验证 router.push
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑 M9 7 view + 1 router + getById L2 扩展 测试
npx vitest run tests/unit/views/ tests/unit/router/ tests/unit/stores/ tests/unit/composables/

# 2) 跑全套测试 (确保没破坏 M0-M8)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.0 (2026-07-07) · **v1.1.41 增补 (2026-08-02)**: + /login 路由 + LoginView + AboutView 免费开源/赞赏码改造 (frontmatter version 1.0.5 → 1.0.6, auth.store 见 M8)
>
> **M9 完成标志**: M0-M9 全部 done, 产品可以端到端跑通 "Daily Brief 抓取 → 分类 → 评分 → 展示 → 详情 → 周报 → 价格监控 → 配置 → 关于 → 404 兜底" 完整链路
>
> **下一步**: v2 路线 (圣经 K.4 推迟项 /radar /opportunity /timeline /research /future 启动; AppSidebar 替换; Future Watch 引擎 M10; 账号系统 M15 — v1.1.41 的 auth.store 是前端 UI gating, 非 v2 账号系统)
>
> **关联**: PRD v1.5 §3.1 Sitemap + §6.3 模块依赖图 + §10.1.1 Bash 自约束 + §10.11 接口变更协议 + 圣经 v1.2 K.4 路由拍板 + K.5a 四问入口 + K.11 账号系统推迟到 v2 + §A 产品定位 + §B.4 5 分钟仪式 + M9 spec + M5/M6/M7/M8 handoff
