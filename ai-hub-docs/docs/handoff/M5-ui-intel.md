---
module: M5
name: UI: Intel (Today's Pick)
status: done
completed_at: 2026-07-07
version: 1.1.3
ai_modified_count: 4
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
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
  lowPriority?: boolean      // v1.1 默认 false; true → 顶部加灰色"低优先级"徽章 + 卡片 opacity-75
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
  // v1.1.14: 不再接受 dailyPick prop, 组件内部计算 (今日 ai_processed_at 最高分 1 条)
}
defineEmits<{
  (e: 'fetch'): void
  (e: 'item-click', id: string): void
  (e: 'classify-pending'): void
}>()

// === src/components/intel/EventCard.vue (v2, 2026-07-21 新增) ===
export interface EventCardProps {
  event: Event
  expanded?: boolean          // 默认 false
  showActions?: boolean       // 默认 false
  lowPriority?: boolean       // v1.1.14 默认 false; true → 顶部灰色"低优先级"徽章 + 卡片 opacity-75
}
defineEmits<{
  (e: 'open-detail', id: string): void
}>()

// === src/components/intel/EventList.vue (v2, 2026-07-21 新增; v1.1.14 改 Today's Pick) ===
export interface EventListProps {
  events: Event[]                                   // 7 天缓存 (BriefView 默认渲染)
  loading: boolean
  emptyMessage?: string                            // 默认 "今日暂无 AI 情报, 点上方"抓取最新"试试"
  showFilter?: boolean                              // 默认 true (对 Top 1 是装饰性 UI)
  queueStats?: QueueStats                            // 默认空 stats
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
- **useIntel composable 是 store 的薄包装**: 方法全透传, 未来可加埋点/防抖而不改 store
- **TOP_N=1 硬编码在组件内** (圣经 §B.4 5 分钟仪式): IntelList + EventList 严格显示今日最高分 1 条 (v1.1.14 回归, 07-13 曾短暂回退 Top 10 未留痕)
- **`user_score_override ?? score` / `final_score` 优先** (spec §4.3): 排序 + 显示都用这个
- **永远显示 Top 1**: 今日 0 条显示空状态; 有但 score < 6 → 低优先级灰徽章 (不丢弃)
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

- **TOP_N=1 (v1.1 改; v1.0 是 10; v1.1.14 回归)**: 圣经 §B.4 Daily Pick 硬上限 1 条; "展开全部" 按钮移除 (Top 1 不需要展开); 标题 "Daily Brief" → "Today's Pick"
- **dailyPick 组件内部计算 (v1.1.14; v1.1 是 store.loadDailyPick 透传 prop, 07-13 随回退删除)**: IntelList / EventList 各自从 props 计算今日 Top 1 (今天 = 本地时区 0:00 起; IntelItem 按 ai_processed_at, Event 按 evaluated_at), 排序取最高分 1 条
- **lowPriority prop (v1.1 加, v1.1.14 补到 EventCard)**: IntelCard + EventCard 接受 `lowPriority?: boolean`, true 时显示 "低优先级 · 今日最高分 X.X" 徽章 + 卡片透明度降为 75%; 永远显示 Top 1 (产品决策 D3), score < 6 不丢弃, UI 降级提示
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
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.14 Today's Pick 回归 (v2 事件层 + v1 legacy 双层)**: 1) EventList.vue (v2 默认): TOP_N=10 → Today's Pick Top 1 (标题 "Daily Brief" → "⭐ Today's Pick"); 删除 SCORE_THRESHOLD=5 过滤 + showAll/"展开全部" 按钮; loading 骨架 3→1; emptyMessage → "今日暂无 AI 情报"; 新增内部计算: 今日 (本地 0:00 起, evaluated_at >= startOfToday) final_score 最高 1 条 = dailyPick; score < 6 → lowPriority=true 永远显示. 2) EventCard.vue 新增 `lowPriority?: boolean` prop: true → 顶部灰色 "低优先级 · 今日最高分 X.X" 徽章 + 卡片 opacity-75. 3) IntelList.vue (v1 legacy) 同款改造: 今日 (ai_processed_at >= startOfToday) effectiveScore 最高 1 条, 删 SCORE_THRESHOLD/showAll, dailyPick 改组件内部计算 (不再需要 M8 loadDailyPick, 该 action 07-13 已随回退删除). 4) IntelCard.vue 新增 `lowPriority?: boolean` prop (同 EventCard). 5) HomeView.vue "每天 10 条" → "每天 1 条 Top Pick", Daily Brief 卡 → Today's Pick 卡 (⭐), 系统状态改 "Today's Pick". 6) AboutView.vue 日限流文案 → "每天 1 条 Top Pick". 7) 测试: 新建 EventList.test.ts (13 case: Top 1 选取 / 昨日不选 / 低优先级永远显示 / 空状态 / 事件转发), EventCard.test.ts +3 case lowPriority, IntelList.test.ts 重写 (13 case: 删 Top 10 + 门槛 describes, 加 Today's Pick + 低优先级), IntelCard.test.ts +4 case lowPriority. 8) handoff frontmatter v1.1.0 → v1.1.1, §2 接口同步 (删 dailyPick/loadDailyPick, 加 EventList/EventCard), §6 加本行 | 用户 2026-08-01 拍板 "回归 Today's Pick Top 1" (P0-1): 圣经 v1.2 §B.4 宪法是 Top 1, 但 07-13 commit 5a72e2b (update_daily) 无拍板记录地把 IntelList 回退成 Top 10, 07-21 v2 EventList 也是 Top 10 (proposal 2026-07-21-intelligence-pipeline-v2 原文写 "BriefView 渲染 Today's Pick Top 1" 但实现没做), 与宪法冲突. 本次恢复宪法一致性 | 待用户跑 vitest (EventList 13 + EventCard 17 + IntelList 13 + IntelCard 16) + typecheck + dev 端到端 | 否 (L1 组件内部改 + L2 新 prop lowPriority 可选参数; 删除 IntelList.dailyPick prop 属 L3 接口变化但当前无任何调用方 (BriefView 07-13 已随回退不传), 实际无破坏) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.15 决策卡 UI (proposal 2026-08-01-decision-card.md accepted)**: 1) 新建共享组件 `components/common/DecisionCard.vue` (纯展示, props 归一化: recommendation/impactLevel/actionItems/risks/timeframe; "🤖 AI 建议" 标题 + 色码徽章 + impact_level 星标 ★1-5 + 行动 ✔ 列表 + 风险 ⚠ 列表 + 时间窗口; 全部 optional, 无内容整卡不渲染); 2) EventCard.vue 展开态装配 DecisionCard (删旧 "时间窗口" 行 + TIMEFRAME_LABEL 常量, 决策卡接管); 3) EventCard.test.ts +3 case (展开态渲染决策卡 / 旧数据降级 / 折叠不渲染). | 用户 2026-08-01 拍板 P0-2 "v1 + v2 都做": 决策卡展示层复用共享组件, 避免 EventCard/EventDetailView/InsightDetailView 三处重复代码 | 待用户跑 vitest (EventCard 20 case) + typecheck + lint | 否 (L2: DecisionCard 新建组件无既有调用方; EventCard 删私有 TIMEFRAME_LABEL 是 L1 内部清理, 对外 props 不变) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.18 低优先级阈值接入 Settings (审计 A2)**: EventList/IntelList 新增 `lowPriorityThreshold?: number` prop (默认 6), 删除硬编码 `LOW_PRIORITY_THRESHOLD=6` 常量; BriefView 传 `config.importanceThreshold` (Settings 重要性阈值 slider 从死配置变活, 控制"低优先级"徽章判定). 测试: EventList.test.ts +2 case (自定义阈值 7.0 显示徽章 / 4.0 不显示), IntelList.test.ts +1 case (7.0 → 6.5 显示徽章). | 审计发现 config.importanceThreshold 无消费方 (死配置), 而低优先级徽章阈值硬编码 6 — 两处本该是同一个值. PRD §4.3 "阈值默认 6.0, 可在 Settings 调整" | vitest 877 passed + typecheck + lint 全绿 | 否 (L2 新 prop 可选参数, 默认值兼容旧调用方) |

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

> **本模块版本**: v1.1.1 (2026-08-01)
>
> **下一步**: P1 待办 (Daily 自动抓取调度 + 收藏/关注投资端 + Settings 源开关接入 v2)
>
> **关联**: PRD v1.5 §4.4 信息展示 · 圣经 v1.2 §B.4 Daily Pick · M2a/M4/M8 handoff
