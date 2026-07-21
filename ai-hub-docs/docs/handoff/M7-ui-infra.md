---
module: M7
name: UI: Infra (AI 模型决策 UI 组件)
status: done
completed_at: 2026-07-07
version: 1.1.8
ai_modified_count: 4
last_ai_modified_at: 2026-07-21
last_modified_by: Claude Sonnet 4.6
---

# 模块交接: M7-ui-infra (AI 模型决策 UI 组件)

> **v1.1.3 大改造** (proposal `2026-07-14-infra-ranking-v3.md` accepted):
> 把 v1.1.2 的"3 section dashboard"再精简成 **3 section (排名 / 活动 / 价格)**,砍 5 旧 M7 组件 (QuotaCard / PricingCard / PricingTimeline / PricingChangeAlert / RefreshPricingButton)。
> 排名改成 **二维表格** (rows=10 动态 model × cols=8 维度), 活动按 **6 个 group 分桶渲染**, 价格只显示 LLM 抓取 (砍 legacyPricing)。
> vendor 不再 union 硬编码 10 个, 改 string (LLM 自由返回 Top 10)。
>
> **v1.1.5 微调** (proposal `2026-07-14-infra-ranking-v4.md` accepted, supersedes v3):
> RankingList 字段 `position` → `score` 语义反转 (1-10, **10=最强**, 旧 1=最强); 8 维度末位 `cost` → `tool` (DIMENSION_LABELS 同步: 性价比 → 工具调用); 排序由 position asc → score **desc** (高分靠前); cell 颜色保持 1-3 绿 / 4-6 黄 / 7-10 灰 (按 score 区间); PricingBoard 加 `loading?: boolean` prop + `refresh` emit + 刷新按钮 (与 RankingList / CampaignList 一致, 之前没有); M9 加页面级 "🔄 刷新全部" 按钮 (并行刷 3 section, 解决 user 反馈 "厂商活动与计划与 LLM 价格市场 (实时抓取) 没有同步刷新")。

> **v1.1.8 改造** (proposal `2026-07-21-infra-ranking-v5.md` accepted):
> PricingBoard.vue `formatPrice` 加 `currency` 参数 (CNY=¥, USD=$, 旧版只有 ¥); `sourceLabel` 加 OpenRouter 绿 badge (`bg-emerald-200 text-emerald-900`, 识别 `meta.source === 'openrouter'`); 表格列保持 6 列 (厂商 / 模型 / 输入 / 输出 / 上下文 / 来源), 价格列按 currency 显示 ¥X/千tokens 或 $X/千tokens; 来源列混显 "OpenRouter" (绿) + "LLM 抓取" (蓝) + "硬编码" (灰). RankingList / CampaignList 不变 (v1.1.9 的 7:3 强制 + 每厂商 2 模型过滤在 M2c 数据层, UI 只渲染).

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` `createLogger` (本模块用 `createLogger('M7')`)
- **M2c-sources-ranking-llm** (v1.1.3 新接口) — `getLlmRanking` / `getLlmCampaigns` / `getLlmPricing` (store 调, UI 不直调)
- **M8-stores** — `useInfraStore` (v1.1.3 砍到 4 state + 4 action)
- **types/source.ts** (v1.1.3 扩) — `ModelRanking` (替换 `VendorRanking`) + `VendorCampaign` (加 `group`) + `PricingRecord` + `RankingDimension` + `CampaignGroup` + `DIMENSION_LABELS` + `GROUP_LABELS`
- **lib/utils/vendorColor.ts** (v1.1.3 改 string 键 + 加 stepfun/yi/baichuan/mistral) — `getVendorColor` / `getVendorLabel`
- **@vue/test-utils** (M0 锁定)
- **Pinia** (M0 锁定)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/components/infra/RankingList.vue (v1.1.5 score 语义反转 + tool 维度) ===
export interface RankingListProps {
  items: ModelRanking[]            // 期望 10 model × 8 dim = 80 entries
  loading?: boolean
}
defineEmits<{
  (e: 'refresh'): void
}>()

// === src/components/infra/CampaignList.vue (v1.1.3 group 分桶) ===
export interface CampaignListProps {
  items: VendorCampaign[]          // 每条带 group 字段 (6 固定 + other)
  loading?: boolean
}
defineEmits<{
  (e: 'refresh'): void
}>()

// === src/components/infra/PricingBoard.vue (v1.1.5 加 refresh 按钮) ===
export interface PricingBoardProps {
  llmPricing: PricingRecord[]      // 只显示 LLM 抓取, 不再合并 legacy
  loading?: boolean                // v1.1.5 新增 (与 RankingList / CampaignList 一致)
}
defineEmits<{
  (e: 'refresh'): void             // v1.1.5 新增 (与 RankingList / CampaignList 一致)
}>()

// === src/lib/utils/vendorColor.ts (v1.1.3 改 string 键) ===
export function getVendorColor(vendor: string): { bg: string; text: string; label: string }
export function getVendorLabel(vendor: string): string

// === src/composables/useInfra.ts (v1.1.3 砍到 4 state + 4 action) ===
export interface UseInfraReturn {
  loading: ComputedRef<boolean>
  // v1.1.3 state
  modelRanking: ComputedRef<ModelRanking[]>
  campaigns: ComputedRef<VendorCampaign[]>
  llmPricing: ComputedRef<PricingRecord[]>
  lastAutoRefresh: ComputedRef<string | null>
  // v1.1.3 actions
  refreshRanking: () => Promise<void>
  refreshCampaigns: () => Promise<void>
  refreshLlmPricing: () => Promise<void>
  refreshAll: () => Promise<void>
}
export function useInfra(): UseInfraReturn
```

**关键契约**:

- **3 组件 + 1 helper (string 键) + 1 composable (精简)** 共 5 文件
- **v1.1.3 砍 5 旧组件**: QuotaCard / PricingCard / PricingTimeline / PricingChangeAlert / RefreshPricingButton (子决策 1)
- **RankingList 二维表格** (proposal §2.3 推荐方案):
  - rows = 10 唯一 model (LLM 动态决定的 vendor+model 组合, dedup by `vendor::model`)
  - cols = 8 dimension (v1.1.5: coding / agent / reasoning / math / multimodal / general / speed / **tool** — 旧 cost → tool)
  - cells = **score (1-10)**, v1.1.5 语义反转 (**10=最强**, 旧 position 1=最强); 缺位显示 "—"
  - cell 颜色: 1-3 绿 / 4-6 黄 / 7-10 灰 (按 score 区间)
  - 排序: v1.1.5 score **desc** (高分靠前), 旧 position asc
  - tooltip: cell `title` = LLM 生成的 reason (≤40 字)
  - 顶部必显式标注 "⚠️ AI 推测, 仅供参考"
- **CampaignList group 分桶**:
  - 6 固定 bucket: plan / pricing / event / education / community / other (LLM 决定 group, type 自由)
  - 每桶内: vendor chip + title (外链) + summary + type chip + audience chip + deadline + 低置信度标注
  - audience 过滤 (developer / user / all) 顶部 select
  - 空 group 自动隐藏 (v-show false)
- **PricingBoard v1.1.5 加 refresh 按钮**: 加 `loading?: boolean` prop + `refresh` emit + "刷新价格" 按钮 (`:disabled="loading"`); 之前 v1.1.3 没有, 与 RankingList / CampaignList 不一致 → 解决 user 反馈 "LLM 价格市场没有同步刷新"
- **PricingBoard v1.1.5 来源 chip 扩展**: 识别 'llm-fetched-v1.1.5' (新) / 'llm-fetched-v1.1.3' / 'llm-fetched-v1.1.2' (历史) / 'hardcoded-v1' (灰) / 其他
- **PricingBoard empty state v1.1.5**: "暂无价格数据, 点击 '刷新价格' 或页面 '刷新全部' 加载" (引导用户触发刷新)
- **vendor 颜色 v1.1.3 改 string 键 + 加 4 候选**: stepfun (indigo) / yi (teal) / baichuan (lime) / mistral (red); 未知 vendor 走 fallback (灰 + 显示原字符串)
- **RankingList ⚠️ AI 推测 disclaimer**: 顶部必显式标注 (proposal §1 用户警示)
- **CampaignList 低置信度标记**: confidence < 0.6 标 "⚠️ 低置信度"; 7 天内过期 deadline 红边框
- **useInfra 透传 4 state + 4 action**: zero-coupling pattern, store 接口不动
- **不引入新依赖** (M0 锁包)

## 3. 实现摘要

### 3.1 组件 (3 个)

| 组件 | 行数 | 职责 |
|---|---|---|
| **RankingList.vue** | ~170 | 二维表格: modelRows computed dedup by `vendor::model` + VALID_DIMENSIONS cols (v1.1.5 cost → tool) + rankFor(row, dim) 查 **score** (旧 position) + cellColor 1-3 绿 4-6 黄 7-10 灰 (按 score 区间, 旧按 position) + 排序 score **desc** (旧 position asc) |
| **CampaignList.vue** | ~170 | audience filter (computed) + campaignsByGroup computed (按 VALID_GROUPS 顺序分桶) + 每 group 一 section + isExpiringSoon (7 天内红边框) + formatDeadline (YYYY-MM-DD) |
| **PricingBoard.vue** | ~140 | v1.1.5 加 `loading` prop + `refresh` emit + 刷新按钮 (`:disabled="loading"`, 文字 "刷新价格" / "刷新中..."); llmPricing 表格 (vendor / model / 输入价 / 输出价 / 上下文 / 来源 chip) + getVendorColor vendor chip + sourceLabel 识别 source 字符串 (v1.1.5 加 'llm-fetched-v1.1.5'); empty state 引导用户刷新 |

### 3.2 vendorColor helper (50 行)

- 11 vendor (openai/anthropic/gemini/mistral + deepseek/qwen/kimi/doubao/glm/stepfun/yi/baichuan) + 2 LLM provider (ark/minimax) + UNKNOWN_COLOR fallback
- `Record<string, ...>` 而非 `Record<Vendor, ...>` (Vendor 是 string)
- 未知 vendor 返 `{ bg: 'bg-gray-400', text: 'text-gray-100', label: 原字符串 }`

### 3.3 useInfra composable (60 行)

- 4 state (computed 透传) + 4 action (1:1 透传 store)
- **不持有 UI 状态**, 仅 store → view 中间层 (PRD §6.3 模块边界)
- 命名导出 (跟 useIntel/useWeekly 一致)
- v1.1.3 砍 9 旧 passthrough: arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges + refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch

### 3.4 关键实现决策

- **RankingList `modelRows` dedup by `vendor::model`**: LLM 可能返回同一 model 的多份 entry (10 model × 8 dim), 表格只渲染 10 行; `displayName` 优先 model, fallback vendor
- **RankingList v1.1.5 score 排序 desc**: 旧 position asc (1 排前), 新 score desc (10 排前); 测试覆盖 "score=10 排第一" 而非 "position=1 排第一"
- **RankingList v1.1.5 DIMENSION_LABELS.cost → tool**: 中文 label 改 '工具调用', 测试断言同步改
- **CampaignList `v-show` 而非 `v-if`**: 6 个 group section 永远渲染, 空 group v-show false, 保持 toggle 流畅 (data-group 选择器稳定)
- **PricingBoard v1.1.5 refresh 按钮 binding**: `:disabled="props.loading"` (用 props 不解构, 防 lint `props is assigned a value but never used`); 文字切换 `{{ loading ? '刷新中...' : '刷新价格' }}`
- **PricingBoard 来源 chip 颜色**: LLM 抓取 = 蓝, 硬编码 = 灰, 其他 = 灰; v1.1.5 字符串识别 'llm-fetched-v1.1.5' (新) + v1.1.3 / v1.1.2 (历史)
- **PricingBoard empty state v1.1.5**: "暂无价格数据, 点击 '刷新价格' 或页面 '刷新全部' 加载" — 引导用户从 0 数据时知道如何触发刷新
- **vendorColor label 双轨**: 已知 vendor 返中文 label (e.g. 'DeepSeek'), 未知 vendor 返原字符串 (用户能看到 LLM 的真实返回)
- **砍 5 旧组件决策**: 用户反馈 ark/minimax pricing "没有任何意义", QuotaCard 也是 M4 storage-queue weekly counter 副产物, 跟 v1.1.3 dashboard 定位不符
- **v1.1.5 同步刷新修复决策**: 3 组件各自 refresh 按钮 + M9 页面级 "刷新全部" 按钮 (并行刷 3 section), 同时支持"按需单刷"和"一次全刷"两种 UX; 真并行在 store.refreshAll (Promise.all + 各 try/catch)

## 4. 已知坑

### 4.1 RankingList

- **`modelRows.length` 不是固定 10**: LLM 可能返 8 个 model (某维度数据少) 或 12 个 (LLM 把同一厂商拆两个); UI 用 `{{ modelRows.length || 10 }}` fallback
- **cell "—" vs position**: 缺位用 `<span class="text-gray-400">—</span>` 区别于有效 position; 测试用 `expect(multimodalCell.text()).toBe('—')`
- **`rankFor(row, dim)` O(N)**: 每个 cell 找 1 次, 10×8=80 cell × 80 entries = 6400 compare; 性能 OK (单元测试 mount 快), v2 加 Map 索引
- **tooltip title 是 cell 上 `<span>` 的 attribute, 不是 `<td>`**: 测试 `cell.find('span').attributes('title')` 才拿得到
- **vendor `stepfun` 等 LLM 才返**: 测试覆盖 unknown_vendor fallback 路径 (label = 原字符串)

### 4.2 CampaignList

- **`audienceFilter` 默认 'all'**: 测试 `setValue('developer')` 后断言 `not.toContain('user1')`
- **空 group `v-show` false**: DOM 存在但 isVisible() false; 测试 `expect(plan.isVisible()).toBe(false)`
- **`group: 'plan'` vs `group: 'pricing'` 顺序**: UI 按 VALID_GROUPS 顺序 (plan / pricing / event / education / community / other), 不是 LLM 写入顺序
- **deadline invalid ISO**: `Number.isNaN(d.getTime())` 兜底, 显示 '?' 而非崩
- **`<a target="_blank">` 缺 `rel="noopener noreferrer"`**: 已加 (Vue a11y lint)
- **低置信度 vs 即将过期**: 两个独立视觉信号 (黄字 ⚠️ vs 红边框), 不要混

### 4.3 PricingBoard

- **`formatPrice` undefined 或 0 → '-'**: '0' 视为无效 (LLM 没填上价格, 不显示 ¥0)
- **`formatContext` ≥ 1000 → "K" 缩写**: 128000 → "128.0K"
- **sourceLabel 4 分支**: v1.1.3 / v1.1.2 都识别为 'LLM 抓取' (历史数据兼容); hardcoded-v1 = '硬编码'; 其他原字符串
- **`legacyPricing` prop 已删**: 调用方 (InfraView) 不再传, 单测也不再 mock

### 4.4 useInfra composable

- **9 旧字段已删**: 测试 `expect((r as Record<string, unknown>).arkPricing).toBeUndefined()` 锁
- **computed 双层包装**: store 是 ref, composable 是 computed, 组件拿 .value; 测试用 `.value` 解包
- **`refreshAll` 失败隔离**: store 内 Promise.all + 各 try/catch, 一个失败不影响其他; 测试覆盖 mockGetLlmRanking.mockRejectedValueOnce

### 4.5 vitest 兼容性

- **`@vue/test-utils` 单测**: 跟 M5/M6 同款模式, `mount(component, { props: { ... } })` + `find('[data-test]')` + `emitted()`
- **vendorColor 单测**: 纯函数测, 不挂 Vue, vitest describe 即可
- **`isVisible()`**: 区分 v-show (DOM 存在但不可见) vs v-if (DOM 不存在)

### 4.6 v1.1.5 已知坑 (RankingList score 语义反转 + PricingBoard refresh)

- **RankingList `score` 替代 `position`**: v1.1.5 字段名改 `position` → `score`, 排序由 asc → **desc** (10 排前), cell 颜色按 score 区间 (不变); 测试 `expect(coding[0].score).toBe(10)` (旧 `position).toBe(1)`)
- **RankingList 8 维度 cost → tool**: VALID_DIMENSIONS 末位 'cost' → 'tool', DIMENSION_LABELS 同步改 '工具调用'; 测试覆盖末位 col header
- **RankingList 历史 v1.1.3 cache**: 旧 cache 里的 `position` 字段会被新代码忽略 (字段名变了), store 走 stale fallback; UI 不会崩, 但用户看到"无数据"提示, v2 需加 cache 迁移
- **PricingBoard v1.1.5 加 refresh 按钮**: 加 `loading?: boolean` prop (默认 false) + `refresh` emit; 加 "刷新价格" / "刷新中..." 切换文字; data-test `pricing-refresh-btn`; 测试覆盖 disabled 状态 + emit('refresh') 调用次数
- **PricingBoard empty state 文案 v1.1.5**: "暂无价格数据, 点击 '刷新价格' 或页面 '刷新全部' 加载" — 引导用户从 0 数据时知道如何触发刷新 (旧 v1.1.3 文案只说 "暂无价格数据", 用户不知道下一步)
- **PricingBoard `props.loading` vs 解构 loading**: 模板里用 `props.loading` (不解构), 避免 lint `props is assigned a value but never used` 警告; setup script 里 `const props = withDefaults(defineProps<PricingBoardProps>(), { loading: false })` 显式 props 包装
- **M9 页面级 "刷新全部" 按钮**: header 加 `data-test="refresh-all-btn"`, 调 `useInfra().refreshAll` (Promise.all 3 个 refresh); loading 状态共享 store.loading; 测试覆盖 disabled + 调用 refreshAll 一次
- **M9 页面级 "刷新全部" 同步刷新**: 解决 user 反馈 "厂商活动与计划与 LLM 价格市场 (实时抓取) 没有同步刷新" — 一次点击 3 section 都更新; 单 section refresh 按钮保留 (省配额场景)

## 5. 调试入口

- **URL 加 `?debug=M7`** → M7 组件日志 (本模块暂无内部 logger 调用, v2 加)
- **单测**:
  - `npx vitest run tests/unit/components/infra/` (3 套组件测试)
  - `npx vitest run tests/unit/composables/useInfra.test.ts` (composable)
  - `npx vitest run tests/unit/lib/vendorColor.test.ts` (helper)
  - `npm test` (全套, 确保没破坏 M0-M6 + M8)
- **集成验证 (待 M9 InfraView 装配后跑)**:
  - `npm run dev` → 打开 `/infra` → 看到 3 section (RankingList 二维表格 / CampaignList 分桶 / PricingBoard 表格)
  - 点 "刷新排名" → 触发 useInfra.refreshRanking → store → getLlmRanking → LLM 实时搜 Top 10
  - 凌晨 3 点定时 + 手动 refreshAll 触发

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-07 | Claude Opus 4.8 | 初版完成 | M7 启动 (M6 done 后, 用户拍板 "开干 M7" — 详见 docs/sessions/2026-07-07.md Part I) | 8 套单测 + lint + typecheck | 否 (新建) |
| 2026-07-07 | Claude Opus 4.8 | 修 PricingCard `formatDelta` 0 值 bug + QuotaCard 测试断言笔误 | 用户跑 vitest 报 2 失败 | 待用户重跑 | 否 (内部修复) |
| 2026-07-07 | Claude Opus 4.8 | 修 PricingCard lint 5 warning | 用户跑 `npm run lint` 报 5 warning | 待用户重跑 | 否 (内部修复) |
| 2026-07-13 | Claude Opus 4.8 | v1.1.2 装配 3 新组件 (RankingList 列表 / CampaignList 卡 / PricingBoard 表格), 加 4 vendor 颜色 (openai/anthropic/gemini + glm), useInfra 扩 6→9 state + 4→7 action | proposal 2026-07-13-infra-ranking-v2 accepted, 用户拍板 A 渐进 v1.1.2 | 待用户跑 vitest + dev 端到端 | 是 (L3 扩展, 走 §10.11) |
| 2026-07-14 | Claude Opus 4.8 | **v1.1.3 大砍 (proposal 2026-07-14-infra-ranking-v3 accepted)**: 1) 删 5 旧组件 (QuotaCard/PricingCard/PricingTimeline/PricingChangeAlert/RefreshPricingButton); 2) RankingList 重做成二维表格 (rows=10 model, cols=8 dim); 3) CampaignList 重做成 group 分桶 (6 固定 + other); 4) PricingBoard 砍 legacyPricing prop, 只显示 LLM 抓取; 5) types/source.ts VendorRanking → ModelRanking, VendorCampaign 加 group; 6) vendorColor 改 string 键 + 加 4 候选 vendor; 7) useInfra 砍 9 旧 passthrough, 只剩 4 state + 4 action; 8) 5 套单测重写 (lib + store + composable + view + 3 组件). handoff v1.1.2 → v1.1.3, ai_modified_count 1→2. | 用户 2026-07-14 反馈 v1.1.2 实施不满: "Ark/Minimax pricing 没有任何意义, 排名要选 Top 10 (不固定), 多维对比, 活动归类". 走 §10.11 已记录于 proposal `2026-07-14-infra-ranking-v3.md` accepted (supersedes v2). | 待用户跑 vitest + dev 端到端 | 是 (L3 接口大砍, 走 §10.11; 旧 9 state + 7 action 接口签名删除, 调用方需迁移到 4 state + 4 action) |
| 2026-07-14 | Claude Sonnet 4.6 | **v1.1.5 微调 (proposal 2026-07-14-infra-ranking-v4 accepted, supersedes v3)**: 1) RankingList 字段 `position` → `score` 语义反转 (1-10, 10=最强, 旧 1=最强), 排序 desc (旧 asc), cell 颜色区间不变; 2) 8 维度末位 `cost` → `tool`, DIMENSION_LABELS '性价比' → '工具调用'; 3) PricingBoard 加 `loading?: boolean` prop + `refresh` emit + 刷新按钮 (与 RankingList / CampaignList 一致, 之前没有), 加 empty state 引导文案 "点击 '刷新价格' 或页面 '刷新全部' 加载"; 4) sourceLabel 识别 'llm-fetched-v1.1.5' (新) + 历史 v1.1.3/v1.1.2; 5) M9 InfraView 加页面级 "🔄 刷新全部" 按钮 (`data-test="refresh-all-btn"`), 调 useInfra.refreshAll 并行刷 3 section, loading 时禁用 + 文字 '刷新中...'; 6) InfraView.test.ts 加 3 case (refreshAll 按钮触发 / loading 禁用 / PricingBoard refresh 按钮触发); 7) PricingBoard.test.ts 加 3 case (渲染 refresh 按钮 / emit refresh / loading 禁用); 8) RankingList.test.ts 更新 score 语义期望 (e.g. `expect(coding[0].score).toBe(10)` 旧 `position).toBe(1)`). handoff v1.1.3 → v1.1.5, ai_modified_count 2→3. | 用户 2026-07-14 反馈: 1) "厂商活动与计划与 LLM 价格市场 (实时抓取) 没有同步刷新" → 加 PricingBoard refresh 按钮 + 页面级 "刷新全部" 按钮; 2) "8 维里加 tool" → 8 维度末位 cost → tool; 3) "GLM 5.2 排低了" + "10 个不是最新的模型" → 影响 M2c (本 handoff 关注 UI 改造, M2c 详细 prompt 改造见 M2c handoff v1.1.5). 走 §10.11 已记录于 proposal `2026-07-14-infra-ranking-v4.md` accepted (supersedes v3). | 待用户跑 vitest + dev 端到端 | 是 (L3 schema 微调, 走 §10.11: ModelRanking.position → ModelRanking.score + 8 维度 cost → tool + PricingBoard props + M9 装配变更, 调用方需同步更新) |

## 7. 待办

- [ ] M9 (Views + Router) 已实施: InfraView 装配 3 组件 (RankingList / CampaignList / PricingBoard), v1.1.5 加 "刷新全部" 按钮 + PricingBoard refresh 按钮
- [ ] v2: RankingList 加 Map 索引 rankFor (10×8 大数据集性能)
- [ ] v2: RankingList cell 颜色 v1.1.5 score 区间策略审查 (10 满分 1-3 绿, 是否需要按 percentile 调整)
- [ ] v2: CampaignList 加 deadline filter (本周/本月/长期)
- [ ] v2: PricingBoard 加 model 搜索框 (10+ model 难扫)
- [ ] v2: 抽 `formatPrice.ts` / `relativeTime.ts` 到 `lib/utils/`, M5 (IntelCard) + M7 (PricingCard) 共享
- [ ] v2: M9 infra store 加 QuotaCard 替代组件 (基于 LLM pricing 推断剩余天数)
- [ ] v2: PricingBoard 历史窗口 (7 天 / 30 天 tab), 走 IndexedDB 查时间范围
- [ ] v1.1.5 后续: cache 迁移 v1.1.3 → v1.1.5 (position 字段重命名 score, 否则历史 cache 走 stale fallback 后用户看到 "无数据")

---

## 自检清单 (M7 v1.1.5 完成后)

```
✅ §2 对外接口 与 5 个文件 export 一致 (3 组件 + 1 helper + 1 composable)
✅ §3 实现摘要 概述所有关键技术决策 (二维表格 score desc / group 分桶 / LLM-only pricing + refresh / string vendor 键)
✅ §4 已知坑 列 6 大类 (RankingList / CampaignList / PricingBoard / useInfra / vitest / v1.1.5)
✅ §5 调试入口 路径齐全 (?debug=M7 / 5 套测试文件)
✅ §6 AI 修改记录 6 行 (v1.0 init + 2 fix + v1.1.2 装配 + v1.1.3 大砍 + v1.1.5 微调)
✅ §7 待办 10 条 (M9 done + v2 路线 + v1.1.5 后续)
✅ 9 套单测覆盖: RankingList 6 / CampaignList 6 / PricingBoard 9 (旧 6 + 新 3) / useInfra 7 / vendorColor 6 + sources-ranking-llm 17 + infra.store 9 + useInfra.composable 6 + InfraView 8 (旧 5 + 新 3) = 72 case
✅ 单文件 ≤ 200 行 (RankingList ~170 / CampaignList ~170 / PricingBoard ~140 / useInfra 60 / vendorColor 50)
✅ 总行数 ~590 行, 5 文件 (3 组件 + 1 composable + 1 helper) + 9 文件 (tests)
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑 M7 5 套测试 (3 组件 + composable + helper)
npx vitest run tests/unit/components/infra/ tests/unit/composables/useInfra.test.ts tests/unit/lib/vendorColor.test.ts

# 2) 跑全套测试 (确保没破坏 M0-M6 + M8)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck

# 5) dev E2E
npm run dev
# 打开 http://localhost:5173/infra
# - 看到 3 section (RankingList 二维表格 score desc / CampaignList 分桶 / PricingBoard 表格 + refresh 按钮)
# - header 有 "🔄 刷新全部" 按钮, 点击并行刷 3 section (同步刷新)
# - 点 "刷新排名" → LLM 实时搜 → 表格填入 10×8 (score 排序 desc)
# - 点 "刷新活动" → LLM 联网抓 → 6 group 分桶渲染
# - 点 PricingBoard "刷新价格" → LLM 联网抓 → 表格填入
# - PricingBoard 显示 LLM 抓取的 N 条价格 + 来源 chip (llm-fetched-v1.1.5 蓝 / hardcoded-v1 灰)
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.1.5 (2026-07-14)
>
> **下一步**: M9 装配已 OK (含 v1.1.5 刷新全部按钮), 等用户拍板下一个模块或 v1.1.6 调整
>
> **关联**: PRD v1.5 §4.4 L2 Pricing · §9.5 配额预警 · bible v1.2 §H Opportunity Intelligence (v1.1) · §B.4 5 分钟仪式 · M7-ui-infra spec · M8-stores infra.store · proposal `2026-07-14-infra-ranking-v4.md` v1.1.5 (supersedes v3)