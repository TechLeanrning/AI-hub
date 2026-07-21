# 模块规格: M7-ui-infra (Infra Watch UI 组件, v1.1.8)

> **模块**: M7-ui-infra
> **依赖**: M2c (pricing sources v1.1.9) + M4 (storage) + Vue 3
> **预估工期**: 0.5 天 (v1.1.5 微调) + 0.1 天 (v1.1.8 PricingBoard currency)
> **关联**: PRD v1.5 §4.4 §8.3 §9.5 · proposal `2026-07-21-infra-ranking-v5.md` v1.1.8 + v1.1.9 (supersedes v4)

---

## 1. 输入依赖

- **M2c-sources-ranking-llm** (v1.1.5) — `getLlmRanking` / `getLlmCampaigns` / `getLlmPricing`
- **M4-storage** — IndexedDB meta store
- **types/source.ts** (v1.1.5) — `ModelRanking` (字段 `score` 替代 `position`) + `VendorCampaign` (link 校验放宽) + `PricingRecord` (meta.source v1.1.5)
- **M9-views** 提供路由 `/infra`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/components/infra/RankingList.vue (v1.1.5 score 语义反转) ===
interface RankingListProps {
  items: ModelRanking[]            // 期望 10 model × 8 dim = 80 entries
  loading?: boolean
}
defineEmits<{ (e: 'refresh'): void }>()

// === src/components/infra/CampaignList.vue (v1.1.3 group 分桶) ===
interface CampaignListProps {
  items: VendorCampaign[]
  loading?: boolean
}
defineEmits<{ (e: 'refresh'): void }>()

// === src/components/infra/PricingBoard.vue (v1.1.5 加 refresh 按钮) ===
interface PricingBoardProps {
  llmPricing: PricingRecord[]      // 只显示 LLM 抓取
  loading?: boolean                // v1.1.5 新增
}
defineEmits<{ (e: 'refresh'): void }>()  // v1.1.5 新增

// === src/lib/utils/vendorColor.ts ===
export function getVendorColor(vendor: string): { bg: string; text: string; label: string }
export function getVendorLabel(vendor: string): string

// === src/composables/useInfra.ts (v1.1.3 4 state + 4 action) ===
export interface UseInfraReturn {
  loading: ComputedRef<boolean>
  modelRanking: ComputedRef<ModelRanking[]>
  campaigns: ComputedRef<VendorCampaign[]>
  llmPricing: ComputedRef<PricingRecord[]>
  lastAutoRefresh: ComputedRef<string | null>
  refreshRanking: () => Promise<void>
  refreshCampaigns: () => Promise<void>
  refreshLlmPricing: () => Promise<void>
  refreshAll: () => Promise<void>
}
export function useInfra(): UseInfraReturn
```

---

## 3. 文件结构 (v1.1.5)

```
src/components/infra/
├── RankingList.vue           # v1.1.5 score 语义反转 + tool 维度
├── CampaignList.vue          # v1.1.3 group 分桶
└── PricingBoard.vue          # v1.1.5 加 refresh 按钮

src/composables/useInfra.ts
```

v1.1.3 砍的 5 旧组件 (PricingCard / PricingTimeline / PricingChangeAlert / RefreshPricingButton / QuotaCard) 不再存在; v1.0 spec 里 §3 / §4.1 / §4.2 / §4.3 / §4.4 (vendor `union` 10 / arkcli 调用 / delta 字段) 全作废。

---

## 4. 关键实现细节 (v1.1.5)

### 4.1 RankingList.vue 关键改造 (v1.1.5)

**A. `position` → `score` 语义反转**:
- 旧: `position: 1-10, 1=最强, 排序 asc`
- 新: `score: 1-10, 10=最强, 排序 desc`

**B. 8 维度 `cost` → `tool`**:
- `RankingDimension` 末位 `'cost'` → `'tool'`
- `DIMENSION_LABELS.cost` '性价比' → `DIMENSION_LABELS.tool` '工具调用'
- `VALID_DIMENSIONS` 同步更新

**C. cell 颜色按 score 区间** (1-3 绿 / 4-6 黄 / 7-10 灰, 不变):
```typescript
function cellColor(score: number): string {
  if (score >= 8) return 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-200'
  if (score >= 5) return 'bg-yellow-100 text-yellow-900 dark:bg-yellow-900/40 dark:text-yellow-200'
  return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
}
```

**D. 排序 desc**:
```typescript
const sortedRanking = computed(() =>
  [...props.items].sort((a, b) => b.score - a.score)  // v1.1.5: 旧 a.position - b.position
)
```

### 4.2 CampaignList.vue (v1.1.3 不变)

- 6 group 分桶 (plan / pricing / event / education / community / other)
- audience 过滤 (developer / user / all)
- 低置信度 < 0.6 标 "⚠️ 低置信度"
- 7 天内过期 deadline 红边框
- v1.1.5: link 校验只检查 `https://` (放宽), 非法 group 降级 'other'

### 4.3 PricingBoard.vue 关键改造 (v1.1.5)

**A. 加 `loading?: boolean` prop** (默认 false):
```typescript
const props = withDefaults(defineProps<PricingBoardProps>(), { loading: false })
```

**B. 加 `refresh` emit**:
```typescript
const emit = defineEmits<{ (e: 'refresh'): void }>()
```

**C. 加 "刷新价格" / "刷新中..." 按钮**:
```vue
<button
  type="button"
  class="rounded bg-blue-500 px-3 py-1 text-xs text-white hover:bg-blue-600 disabled:opacity-50"
  :disabled="props.loading"
  data-test="pricing-refresh-btn"
  @click="emit('refresh')"
>
  {{ props.loading ? '刷新中...' : '刷新价格' }}
</button>
```

**D. sourceLabel 扩展** (识别 'llm-fetched-v1.1.5'):
```typescript
function sourceLabel(record: PricingRecord): { text: string; cls: string } {
  const src = (record.meta?.source as string | undefined) ?? 'unknown'
  if (src === 'llm-fetched-v1.1.5' || src === 'llm-fetched-v1.1.3' || src === 'llm-fetched-v1.1.2') return { text: 'LLM 抓取', cls: 'bg-blue-200 text-blue-900 ...' }
  if (src === 'hardcoded-v1') return { text: '硬编码', cls: 'bg-gray-200 text-gray-700 ...' }
  return { text: src, cls: 'bg-gray-200 text-gray-700 ...' }
}
```

**E. empty state 引导文案** (v1.1.5):
"暂无价格数据, 点击 '刷新价格' 或页面 '刷新全部' 加载"

### 4.4 useInfra composable (v1.1.3 不变)

- 4 state (computed 透传) + 4 action (1:1 透传 store)
- v1.1.5: 无变化 (接口稳定)
- v1.1.3 砍 9 旧 passthrough: arkPricing / minimaxPricing / arkQuota / minimaxQuota / lastChanges + refresh / refreshQuotas / getPriceChanges / bumpWeeklySearch

### 4.5 M9 InfraView 装配 (v1.1.5 新增 "刷新全部" 按钮)

- header 加 "🔄 刷新全部" 按钮 (`data-test="refresh-all-btn"`, `:disabled="loading"`)
- 调 `useInfra().refreshAll` 并行刷 3 section
- 解决 user 反馈 "厂商活动与计划与 LLM 价格市场 (实时抓取) 没有同步刷新"
- 单 section refresh 按钮保留 (省配额场景)

---

## 4.x v1.1.8 改造 (PricingBoard currency, 2026-07-21)

**A. `PricingBoard.vue` formatPrice 加 currency 参数**:
```typescript
function formatPrice(value: number | undefined, currency: 'CNY' | 'USD' | undefined): string {
  if (value === undefined || value === 0) return '-'
  const symbol = currency === 'USD' ? '$' : '¥'
  return `${symbol}${value}/千tokens`
}
```
- 旧版只有 ¥ (CNY), 新版按 `PricingRecord.currency` 字段显示 ¥ 或 $.
- OpenRouter 数据返 USD, LLM 搜国产返 CNY, UI 混显.

**B. `PricingBoard.vue` sourceLabel 加 OpenRouter 绿 badge**:
```typescript
if (src === 'openrouter') return { text: 'OpenRouter', cls: 'bg-emerald-200 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200' }
```
- 来源列混显: 绿色 "OpenRouter" (OpenRouter 直连) + 蓝色 "LLM 抓取" (LLM 搜) + 灰色 "硬编码" (FALLBACK_PRICING).

**C. 不变的组件**:
- `RankingList.vue`: v1.1.5 score 语义反转 + tool 维度, v1.1.8/v1.1.9 不改 (v1.1.9 的 7:3 强制在 M2c 数据层, UI 只渲染 ModelRanking[])
- `CampaignList.vue`: v1.1.3 group 分桶, 不改
- `useInfra.ts`: 4 state + 4 action, 不改

**D. v1.1.9 数据层过滤对 UI 的影响**:
- `RankingList` 收到的 `ModelRanking[]` 严格 80 entries (7 国内 model + 3 海外 model × 8 dim), UI 不需改, 表格自然显示 10 行
- `PricingBoard` 收到的 `PricingRecord[]` 每厂商最多 2 条 (旗舰 + 性价比), UI 不需改, 表格行数大幅减少 (从 100+ 降到 ~30)

## 5. 测试要求 (v1.1.5)

| 文件 | 测试点 |
|---|---|
| `RankingList.test.ts` (6 case) | 二维表格 (rows/cols/cell color 按 score 区间/tooltip); v1.1.5: 末位 dim header '工具调用' (旧 '性价比') |
| `CampaignList.test.ts` (6 case) | group 分桶 (6 group + 空隐藏 + audience + 低置信度) |
| `PricingBoard.test.ts` (9 case, 旧 6 + 新 3) | 渲染 refresh 按钮 / emit refresh / loading 禁用 + 来源 chip (含 'llm-fetched-v1.1.5') |
| `useInfra.test.ts` (7 case) | 4 state + 4 action 透传 |
| `vendorColor.test.ts` (6 case) | 11 vendor + UNKNOWN_COLOR fallback |
| `InfraView.test.ts` (8 case, 旧 5 + 新 3) | header "刷新全部" 按钮 / loading 禁用 / PricingBoard refresh 按钮触发 refreshLlmPricing |

**覆盖目标**: 组件 ≥ 70%, composable ≥ 85%

---

## 6. 已知坑 (v1.1.5 新增)

- **`position` 改 `score` 语义反转**: 测试期望 `score` 值, 不是 `position`; 历史 v1.1.3 cache 走 stale fallback
- **8 维度 `cost` 改 `tool`**: 旧 v1.1.3 cache 里 `dimension: 'cost'` 会被 filter 掉
- **PricingBoard v1.1.5 `props.loading` vs 解构 loading**: 模板用 `props.loading` (不解构), 避免 lint `props is assigned a value but never used`
- **PricingBoard empty state 文案 v1.1.5**: 引导用户从 0 数据时知道如何触发刷新
- **M9 "刷新全部" 按钮**: 一次点击 3 section 同步; loading 状态共享 store.loading

---

## 7. 自检清单 (v1.1.5)

```
✅ §2 对外接口 与 5 个文件 export 一致 (3 组件 + 1 helper + 1 composable)
✅ §3 实现摘要 概述 v1.1.5 关键技术决策 (score 语义反转 / tool 维度 / PricingBoard refresh)
✅ §4 已知坑 列 5 大类 (RankingList / CampaignList / PricingBoard / useInfra / vitest / v1.1.5)
✅ §5 调试入口 路径齐全 (?debug=M7 / 6 套测试文件)
✅ §6 已知坑 与 §4 同步
✅ 单测覆盖: RankingList 6 / CampaignList 6 / PricingBoard 9 / useInfra 7 / vendorColor 6 + InfraView 8 = 42 case
✅ 单文件 ≤ 200 行
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/components/infra/*.vue` (3 个) + `composables/useInfra.ts` |
| 测试 | `tests/unit/components/infra/*.test.ts` + `tests/unit/views/InfraView.test.ts` |
| Handoff | `docs/handoff/M7-ui-infra.md` v1.1.5 |
| Proposal | `docs/proposals/2026-07-14-infra-ranking-v4.md` v1.1.5 (supersedes v3) |

---

> **本规格版本**: v1.1.8 (2026-07-21, v1.1.8 PricingBoard currency, supersedes v1.1.5 2026-07-14)>
> **关联**: PRD v1.4 §4.4 Infra Watch 展示、§8.3 L2 pricing · §10.11 接口变更协议
>
> **下一步**: M9 v1.1.5 装配已 OK (含 "刷新全部" 按钮), 等用户拍板下一个模块
