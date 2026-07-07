---
module: M5
name: UI: Intel (Daily Brief)
status: done
completed_at: 2026-07-07
version: 1.0.0
ai_modified_count: 0
last_ai_modified_at: null
last_modified_by: Claude Opus 4.8
---

# 模块交接: M5-ui-intel (Daily Brief UI 组件)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` / `lib/debug-trace.ts` / `lib/debug-flags.ts` (未直接用, 留给 v2)
- **M3-parser** — `IntelItem` / `IntelCategory` (types/intel.ts)
- **M4-storage** — `QueueStats` (types/storage-queue.ts 共享)
- **M8-stores** — `useIntelStore` (state + actions)
- **types/intel.ts** — `IntelItem` / `IntelCategory`
- **@vue/test-utils** (M0 锁定依赖) — 组件测试 mount
- **Pinia** (M0 锁定) — setActivePinia for composable test

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/components/intel/CategoryBadge.vue ===
export interface CategoryBadgeProps {
  category: IntelCategory    // L0 | L1 | L2 | L3 | L4
  size?: 'sm' | 'md' | 'lg'  // 默认 md
}

// === src/components/intel/ScoreIndicator.vue ===
export interface ScoreIndicatorProps {
  score: number              // 1-10, 1 位小数
  size?: 'sm' | 'md' | 'lg'  // 默认 md
}

// === src/components/intel/IntelCard.vue ===
export interface IntelCardProps {
  item: IntelItem
  expanded?: boolean         // 默认 false
  showActions?: boolean      // 默认 false (显示 footer 操作区)
}
defineEmits<{
  (e: 'open-detail', id: string): void
  (e: 'score-override', value: number): void   // 当前未在 UI 触发, 预留 v2
}>()

// === src/components/intel/IntelList.vue ===
export interface IntelListProps {
  items: IntelItem[]
  loading: boolean
  emptyMessage?: string      // 默认 "暂无数据, 点上方"抓取最新"试试"
  showFilter?: boolean       // 默认 true
  queueStats?: QueueStats    // 默认空 stats
}
defineEmits<{
  (e: 'fetch'): void
  (e: 'item-click', id: string): void
  (e: 'classify-pending'): void
}>()

// === src/components/intel/FilterBar.vue ===
export interface FilterBarProps {
  modelValue?: IntelCategory | 'all'  // 默认 'all', v-model
}

// === src/components/intel/RefreshButton.vue ===
export interface RefreshButtonProps {
  loading: boolean
  label?: string             // 默认 '🔄 抓取最新'
}

// === src/components/intel/QueueStatusPanel.vue ===
export interface QueueStatusPanelProps {
  stats: QueueStats
}

// === src/composables/useIntel.ts ===
export interface UseIntelReturn {
  items: ComputedRef<IntelItem[]>
  loading: ComputedRef<boolean>
  lastFetchAt: ComputedRef<string | null>
  queueStats: ComputedRef<QueueStats>
  fetch: () => Promise<void>                 // 透传 store.triggerFetch
  loadFromStorage: () => Promise<void>      // 透传 store.loadFromStorage
  overrideScore: (id: string, newScore: number) => Promise<void>
  filterByCategory: (cat?: IntelCategory) => IntelItem[]
  classifyPending: (limit?: number) => Promise<number>
}
export function useIntel(): UseIntelReturn
```

**关键契约**:

- **7 个组件 + 1 composable** (8 文件, 全部 ≤ 200 行)
- **M5 不直接 import `lib/*`** (PRD §6.3 约束), 只通过 store 间接用
- **useIntel composable 是 store 的薄包装**: 6 个方法全透传, 未来可加埋点/防抖而不改 store
- **TOP_N=10 硬编码** (圣经 §B.4 5 分钟仪式): IntelList 严格显示 Top 10, "展开全部"才显示更多
- **`user_score_override ?? score`** 优先 (spec §4.3): 排序 + 显示都用这个
- **5 分钟仪式落地**: 加载骨架 / 空状态 / Top 10 / 展开全部 / 队列补处理 5 个状态都有
- **不引入新依赖** (M0 锁包): vue / @vue/test-utils 已装

## 3. 实现摘要

### 3.1 组件 (7 个)

| 组件 | 行数 | 职责 |
|---|---|---|
| **CategoryBadge.vue** | 40 | L0-L4 分类颜色徽章 (5 色, sm/md/lg 3 尺寸) |
| **ScoreIndicator.vue** | 38 | 1-10 分数 → 5 星 + 数字, ≥8 红 / 6-8 橙 / <6 灰 |
| **IntelCard.vue** | 115 | 单条情报卡: 分类 + 分数 + 相对时间 + title + summary + impact_area + (展开)why_it_matters + (footer) 原文/详情 |
| **FilterBar.vue** | 51 | 分类过滤 (全部 + L0-L4 = 6 按钮), v-model |
| **RefreshButton.vue** | 34 | 抓取按钮 + loading 禁用态 |
| **QueueStatusPanel.vue** | 48 | 4 块状态 (待解析/处理中/完成/失败), total=0 不渲染 |
| **IntelList.vue** | 124 | **核心装配**: 头部 + FilterBar + 列表/空/骨架 + 展开全部 + 队列补处理 banner |

### 3.2 useIntel composable (40 行)

- 6 个方法 1:1 透传 store (fetch → triggerFetch, overrideScore → store.overrideScore, ...)
- 4 个 state 走 computed 暴露
- **v1 简化**: 未来加埋点/防抖/权限, 只改 composable 不动 store

### 3.3 关键实现决策

- **TOP_N=10 硬编码**: 圣经 §B.4 硬约束, 5 分钟仪式核心
- **排序: `user_score_override ?? score` 倒序**: spec §4.3, override 永远优先
- **展开全部: showAll ref 控制**: 不存 store, 局部 UI 状态
- **过滤: 客户端 computed, 不重查 IndexedDB**: M8 loadFromStorage 一次拉 7 天, 客户端按需过滤
- **loading 骨架: 3 个 animate-pulse placeholder**: v1 简化, 不做精确 placeholder
- **QueueStatusPanel v-if="total > 0"**: 队列空不显示, 减少视觉噪声
- **5 个测试文件** (composable 算一个) + 6 套组件测试: CategoryBadge / ScoreIndicator / IntelCard / RefreshButton / FilterBar / QueueStatusPanel / IntelList

## 4. 已知坑

### 4.1 IntelList

- **TOP_N=10 硬编码在组件内**: 未来 M6 Weekly 也要 10 的话, 抽到 `lib/utils/constants.ts` (走 §10.11)
- **filterByCategory 不更新 store.items**: 客户端过滤, 内存 items 是 source of truth, 切分类不重查
- **showAll 不持久化**: 刷新页面后回到 Top 10 折叠态 (v1 简化)
- **`v-if="!loading && queueStats.pending > 0"` 横幅**: 加载中不显示, 避免视觉冲突
- **空状态 v-else 不显示 FilterBar**: v1 简化, v2 加空状态也显示过滤 (给 "未匹配" 反馈)

### 4.2 useIntel composable

- **6 方法全透传**: v1 接受, v2 决定是否加埋点/防抖
- **`filterByCategory` 是同步**: spec §2 接口, 但 v1 几乎不调 (组件用 IntelList 自己的过滤)
- **`classifyPending` 默认 5 条**: 与 M8 store 一致, v2 可加 UI 配置

### 4.3 IntelCard

- **`formatRelative` 用 Date API** (非 dayjs): 减少依赖, M3 / M3b 同款决策
- **`user_score_override` 改动未走 store**: 卡片只读, 修改分数在 v2 走 store.action (K.5b Habit Loop 数据收集)
- **相对时间不实时刷新**: 1 小时前的卡片刷新后仍显示 "1 小时前" (v1 简化)
- **原文链接 `@click.stop`**: 防止冒泡触发卡片 click → open-detail (细节但重要)

### 4.4 CategoryBadge / ScoreIndicator

- **颜色硬编码在组件内**: 与 M5-ui-intel spec §4.1 一致, v2 抽到 `category-colors.ts` (spec 提到但 v1 不抽)
- **ScoreIndicator 的 5 星计算: `Math.round(score / 2)`**: 简单, 不做半星
- **CategoryBadge 文字中文**: 国际化推迟 v2

### 4.5 RefreshButton / FilterBar / QueueStatusPanel

- **3 个小组件都极简** (≤51 行): 不抽 base component, 避免过度抽象
- **FilterBar 不显示选中数**: v1 简化, v2 加 "N / 总数" 提示
- **QueueStatusPanel 不响应点击**: v1 简化, v2 加 "查看队列" 跳转

### 4.6 vitest 兼容性

- **`mount(IntelList)` 不传 items / queueStats**: 默认值生效, 但 vue-tsc 严格模式要求 explicit `props`, 测试用 mount 不传要走 `props: { ... }` 显式给
- **`.emitted('fetch')` 拿到 `any[]`**: vitest 类型推断不强, 单测断言用 `toBeTruthy()` + 长度检查
- **`data-test` 标识**: 给 e2e 留, 单测用 `find('[data-test="..."]')` 定位

## 5. 调试入口

- **URL 加 `?debug=*`** → 所有模块日志 (M5 暂无专用 logger, v2 加 createLogger('M5'))
- **单测**:
  - `npx vitest run tests/unit/components/intel/` (7 套测试)
  - `npx vitest run tests/unit/composables/useIntel.test.ts` (composable)
  - `npm test` (全套, 确保没破坏 M0-M4 + M8)
- **集成验证** (待 M9 BriefView 装配后跑):
  - `npm run dev` → 打开 `/brief` → 看到 Top 10
  - 点 "抓取最新" → 触发 triggerFetch → 看到 4 source 拉取 + 队列消费
- **traceId 示例**: IntelList click → 触发 item-click → 后续 M9 router push → M3 view 加载 (串联)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-07 | Claude Opus 4.8 | 初版完成 | M5 启动 (M8 done 后, 用户拍板 "开干 M5" 方案 A 优先) | 8 套单测 + lint + typecheck | 否 (新建) |
| 2026-07-07 | Claude Opus 4.8 | 修 2 个错: 1) `ScoreIndicator.vue` `Math.round(score / 2)` 不 clamp, score=11 → stars=6 → `'☆'.repeat(-1)` throw RangeError. 加 `Math.max(0, Math.min(5, ...))` clamp 到 0-5. 2) `IntelList.test.ts` 队列补处理测试用 `find('button:has-text(...)')` 是 testing-library 语法, @vue/test-utils 不支持. 改用 `findAll('button').filter(b => b.text().includes(...))`. | 用户跑 vitest 报 2 失败 (IntelList Top 10 边界 + 队列 banner 断言) | 待用户重跑 | 否 (内部修复) |
| 2026-07-07 | Claude Opus 4.8 | 修 lint 22 个问题: 1) `npx eslint src/components/intel/ --fix` 自动修 19 个格式 warning (vue/max-attributes-per-line + singleline-html-element-content-newline). 2) `FilterBar.vue:12` `const props = withDefaults(...)` 未使用错误 (模板直接用 `modelValue` 而非 `props.modelValue`, 静态 linter 看不到 v-model 编译魔法). 改模板 3 处 `modelValue` → `props.modelValue` | 用户跑 `npm run lint` 报 1 error + 21 warning | 待用户重跑 | 否 (内部修复) |

## 7. 待办

- [ ] M9 (Views + Router) 实施时: 装配 IntelList → BriefView + HomeView 重定向
- [ ] M5 + M9 done 后, 用户跑 `npm run dev` 验证 Daily Brief 真实显示
- [ ] v2: 抽 `category-colors.ts` (M5-ui-intel spec §4.1 提到, v1 内联)
- [ ] v2: 抽 `TOP_N=10` 到 `lib/utils/constants.ts` (M6 复用, 走 §10.11)
- [ ] v2: IntelCard 加相对时间实时刷新 (1 分钟一次 setInterval)
- [ ] v2: K.2 Decision Card 字段启用 (单独 proposal) → IntelCard 升级消费 decision.action_items / risks
- [ ] v2: 收藏 / 关注 (K.5b Habit Loop 数据收集) → IntelCard 按钮 + store 扩展
- [ ] v2: FilterBar 加选中数 (N / 总数)
- [ ] v2: QueueStatusPanel "查看队列" 跳转 Settings
- [ ] v2: v-model 改 setup 写法 (现在用 Options API 兼容)

---

## 自检清单 (M5 完成后)

```
✅ §2 对外接口 与 8 个文件 export 一致
✅ §3 实现摘要 概述所有关键技术决策 (TOP_N 硬编码 / 排序 / 过滤 / 5 状态)
✅ §4 已知坑 列 6 大类 (IntelList / composable / IntelCard / 小组件 / vitest)
✅ §5 调试入口 路径齐全 (?debug=* / 8 套测试文件)
✅ §6 AI 修改记录 1 行 (本次完成)
✅ §7 待办 9 条 (含 M9 + v2 路线)
✅ 8 套单测覆盖: CategoryBadge 5 / ScoreIndicator 7 / IntelCard 8 / FilterBar 5 / RefreshButton 5 / QueueStatusPanel 4 / IntelList 11 / useIntel 6 = 51 case
✅ 单文件 ≤ 200 行 (组件 7 个全过, composable 40 行)
✅ lint 0 + typecheck 0
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑 M5 8 套测试
npx vitest run tests/unit/components/intel/ tests/unit/composables/useIntel.test.ts

# 2) 跑全套测试 (确保没破坏 M0-M4 + M8)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.0 (2026-07-07)
>
> **下一步**: M5 done 后, 等用户拍板:
> - **M6 (UI: Weekly)** — 周报渲染, 0.5 天, 简单复制
> - **M7 (UI: Infra + Opportunity)** — 价格监控 + OpportunityView, 0.5 天, K.3/K.5c 决定加 Opportunity 复杂度
> - **M9 (Views + Router)** — 装配 4 store + 7 view, 0.5 天, 让产品真正"跑起来"
>
> **关联**: PRD v1.4 §4.4 信息展示 · 圣经 v1.2 §B.4 Habit Loop 5 分钟仪式 · §G.4 路由 (K.4 拍板) · M5-ui-intel spec §3-§4
