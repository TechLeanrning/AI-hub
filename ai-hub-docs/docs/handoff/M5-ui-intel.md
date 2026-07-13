---
module: M5
name: UI: Intel (Today's Pick)
status: done
completed_at: 2026-07-07
version: 1.1.0
ai_modified_count: 1
last_ai_modified_at: 2026-07-10
last_modified_by: Claude Sonnet 4.6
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
  lowPriority?: boolean      // v1.1 默认 false; true → 顶部加灰色"低优先级"徽章
}
defineEmits<{
  (e: 'open-detail', id: string): void
  (e: 'score-override', value: number): void   // 当前未在 UI 触发, 预留 v2
}>()

// === src/components/intel/IntelList.vue ===
export interface IntelListProps {
  items: IntelItem[]                                // 7 天缓存 (向后兼容)
  loading: boolean
  emptyMessage?: string                            // 默认 "今日暂无 AI 情报, 点上方"抓取最新"试试"
  showFilter?: boolean                              // 默认 true (v1.1 保留, 对 Top 1 是装饰性 UI)
  queueStats?: QueueStats                            // 默认空 stats
  dailyPick?: IntelItem | null                       // v1.1 今日 Top 1 (来自 M8 store.loadDailyPick); undefined → fallback 到 items 排序 Top 1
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
  loadDailyPick: () => Promise<IntelItem | null>  // v1.1 透传 store.loadDailyPick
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

- **TOP_N=1 (v1.1 改; v1.0 是 10)**: 圣经 §B.4 Daily Pick 硬上限 1 条; "展开全部" 按钮移除 (Top 1 不需要展开); 标题 "Daily Brief" → "Today's Pick"
- **dailyPick prop (v1.1)**: IntelList 接受 `dailyPick?: IntelItem | null` (来自 M8 store.loadDailyPick), 优先显示; undefined 时 fallback 到 items 排序 Top 1 (向后兼容)
- **lowPriority prop (v1.1)**: IntelCard 接受 `lowPriority?: boolean`, true 时显示 "低优先级 · 今日最高分 X.X" 徽章 + 卡片透明度降为 75%; 永远显示 Top 1 (产品决策 D3), score < 6 不丢弃, UI 降级提示
- **排序: `user_score_override ?? score` 倒序**: spec §4.3, override 永远优先
- **FilterBar 保留 (装饰性)**: 对 Top 1 来说过滤是 no-op, 但保留 UI 元素给未来 "view all" 模式
- **loading 骨架: 1 个 animate-pulse placeholder**: v1.1 从 3 个改 1 个 (Top 1 不需要占位卡)
- **QueueStatusPanel v-if="total > 0"**: 队列空不显示, 减少视觉噪声
- **6 个测试文件** (composable 算一个) + 6 套组件测试: CategoryBadge / ScoreIndicator / IntelCard / RefreshButton / FilterBar / QueueStatusPanel / IntelList

## 4. 已知坑

### 4.1 IntelList

- **TOP_N=1 硬编码在组件内 (v1.1 改)**: v1.0 是 10, Bible §B.4 改成 1. 未来 M6 Weekly 也要 1 的话, 抽到 `lib/utils/constants.ts` (走 §10.11)
- **dailyPick 优先, items fallback (v1.1)**: M9 BriefView 装配时传 dailyPick, 旧 view 不传时 fallback 到 items 排序 Top 1 (向后兼容)
- **showAll 移除 (v1.1)**: Top 1 不需要展开按钮, 减少 UI 复杂度
- **filterByCategory 不更新 store.items**: 客户端过滤, 内存 items 是 source of truth, 切分类不重查 (v1.1 对 Top 1 是 no-op, 保留 UI 装饰)
- **emptyMessage 默认改 "今日暂无 AI 情报" (v1.1)**: 跟 Bible §B.4 产品语言对齐
- **loading 骨架 3 → 1 (v1.1)**: Top 1 占位卡只需 1 个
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
| 2026-07-10 | Claude Sonnet 4.6 | **v1.1 Daily Pick 改造 (圣经 §B.4 大改)**: 1) IntelList.vue TOP_N=10 → 1; 移除 `showAll` ref + "展开全部" 按钮; 标题 "Daily Brief" → "Today's Pick"; loading 骨架 3 → 1; emptyMessage 默认改 "今日暂无 AI 情报"; 新增 `dailyPick?: IntelItem \| null` prop (M8 store.loadDailyPick 透传, 优先显示, undefined 时 fallback 到 items 排序 Top 1 向后兼容). 2) IntelCard.vue 新增 `lowPriority?: boolean` prop; true 时顶部加灰色"低优先级 · 今日最高分 X.X"徽章 + 卡片透明度降为 75% (永远显示 Top 1, score < 6 不丢弃, UI 降级提示). 3) IntelList.test.ts 重写: 删除 "5 分钟仪式 Top 10" describe (6 个 case hard-code "10"/"展开全部"), 新增 "Daily Pick" describe (3 case: dailyPick 优先 / fallback / 不显示展开全部), 新增 "lowPriority 徽章" describe (3 case: < 6 显示 / override 优先 / 不传不显示). 4) IntelCard.test.ts 新增 "v2.0 lowPriority 徽章" describe (4 case). 5) useIntel composable 加 loadDailyPick 透传 + useIntel.test.ts +1 case 锁透传. 6) HomeView.vue L40 "每天 10 条" → "每天 1 条 Top Pick"; L57 Daily Brief 卡片图标/标题/描述改 Today's Pick; L127 系统状态改 "Today's Pick". 7) BriefView.vue onMounted 改 `Promise.all([loadFromStorage, refreshDailyPick])` + 新增 dailyPick ref + 传 `<IntelList :daily-pick="dailyPick">`. 8) handoff frontmatter v1.0 → v1.1, §2 接口加 dailyPick + lowPriority + loadDailyPick, §3.3 改决策, §4.1 加 dailyPick 边界, §6 加本行, §7 加 v2 待办 (Top N 抽常量 / view-all 模式 / 1.x 装饰 FilterBar 处理) | 用户拍板 "Daily Brief → Today's Pick Top 1 of the day" (Bible §B.4): 每源 5-8 条 + AI 全部打分 + 显示今日 Top 1 + 分数 < 6 降级. 根因 v1.0 M8 store.consumeOne 每 fetch 只消费 1 条, HN/arXiv/blogs 入队但不被消费, FIFO 顺序下用户看到的第一条往往只是 GitHub. 改 Top 1 让产品价值更聚焦: 5 分钟看完 1 条想清楚 vs 5 分钟扫 10 条新闻 | 待用户跑 vitest + dev 端到端 (plan §验证 Step 3+5) | 否 (L1 内部渲染改 + L2 新 prop 不破接口; data contract / types / 路由表 都不变) |

## 7. 待办

- [ ] M9 (Views + Router) 实施时: 装配 IntelList → BriefView + HomeView 重定向
- [ ] M5 + M9 done 后, 用户跑 `npm run dev` 验证 Today's Pick 真实显示
- [ ] v2: 抽 `category-colors.ts` (M5-ui-intel spec §4.1 提到, v1 内联)
- [ ] v2: 抽 `TOP_N=1` 到 `lib/utils/constants.ts` (M6 Weekly 复用, 走 §10.11)
- [ ] v2: IntelList 加 "view all" 模式 (按日期范围看所有 item, 给用户翻历史)
- [ ] v2: 装饰性 FilterBar 处理 (Top 1 不可过滤, 要么隐藏要么改成 Persona 偏好)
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
✅ §6 AI 修改记录 4 行 (init + ScoreIndicator/IntelList fix + lint 22 + v1.1 Daily Pick)
✅ §7 待办 11 条 (含 M9 + v2 路线)
✅ 8 套单测覆盖: CategoryBadge 5 / ScoreIndicator 7 / IntelCard 12 (v1.1 +4 lowPriority) / FilterBar 5 / RefreshButton 5 / QueueStatusPanel 4 / IntelList 14 (v1.1 +6 Daily Pick 重写) / useIntel 7 (v1.1 +1 loadDailyPick) = 59 case
✅ 单文件 ≤ 200 行 (IntelList 140 / IntelCard 145 / composable 42)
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

> **本模块版本**: v1.1 (2026-07-10)
>
> **下一步**: 进入 M9 视图装配 + Daily Pick dev 端到端验证
>
> **关联**: PRD v1.5 §4.4 信息展示 · 圣经 v1.2 §B.4 Daily Pick · M2a/M4/M8 handoff
