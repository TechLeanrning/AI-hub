# v1.1.3 Infra 重做 — Top 10 模型多维排名 + 砍旧 Pricing

- status: **superseded** (2026-07-14 当日部分推翻, see v4)
- decided_by: Owner
- supersedes: docs/proposals/2026-07-13-infra-ranking-v2.md (v1.1.2 实施 1 天即被推翻)
- replaced_by: docs/proposals/2026-07-14-infra-ranking-v4.md (v1.1.5 微调)
- related: 2026-07-13-infra-ranking-redesign.md (planning, superseded)

## 1. 决策摘要 (用户拍板)

| # | 子决策 | 拍板 | 替代方案 (v1.1.2) |
|---|---|---|---|
| 1 | 旧 Ark/Minimax pricing 砍掉 | **全砍** (含 QuotaCard) | v1.1.2 子决策 6 "全保留" |
| 2 | 排名 schema | **ModelRanking per-dim** (每个 model × 每个维度一个排名) | VendorRanking (单一 vendor 排名) |
| 2a | 模型来源 | **动态 10 model** (LLM 实时搜, 6 国内 4 海外, 不固定) | v1.1.2 硬编码 TRACKED_VENDORS 8 个 |
| 2b | Vendor 比例 | **6:4 国内:海外** | v1.1.2 子决策 1 "7:3" |
| 2c | 旗舰 model | LLM 决定 (随市场变) | v1.1.2 隐含 vendor 自报 = 自己 |
| 2d | 展示形式 | **二维表格** (rows=model, cols=dim, cells=rank) | v1.1.2 单一列表 |
| 3 | 活动 type | **动态 string** (LLM 根据实际活动分类) | v1.1.2 硬编码 4 union |
| 3a | group 字段 | **加** (`plan`/`pricing`/`event`/`education`/`community`/`other`, UI 分桶) | v1.1.2 无 group |
| 4 | 实时性 | **不提高刷新频率**, 每日 3 AM 不变; 每次刷新拿实时数据 | v1.1.2 同 (无需改) |

**核心定位变化**: v1.1.2 "价格监视 + ranking + 活动" → v1.1.3 **"AI 模型市场 dashboard"** (聚焦模型对比, 砍冗余)

## 2. v1.1.3 实施范围 (~15 文件, ~800 行)

### 2.1 Schema 变更 (L3)

`src/types/source.ts`:
- ❌ `Vendor` union (10 hardcoded) → **删**, 改用 `string` (LLM 自由返回, dynamic)
- ❌ `VendorRanking` → **删**, 替换为 `ModelRanking`
- ✅ `ModelRanking` (新):
  ```ts
  interface ModelRanking {
    vendor: string                          // 动态, LLM 决定
    model: string                           // 旗舰 model 名 (e.g. 'deepseek-v3.1', 'claude-opus-4.1')
    dimension: 'coding' | 'agent' | 'reasoning' | 'math' | 'multimodal' | 'general' | 'speed' | 'cost'
    position: number                        // 1-10, 此维度内排名
    score?: number                          // 可选, 原始分
    reason: string                          // ≤40 字, LLM 解释
    confidence: number                      // 0-1
    source: 'llm' | 'arena' | 'manual'
    generated_at: string
  }
  ```
- ✅ `VendorCampaign` (改):
  ```ts
  interface VendorCampaign {
    vendor: string                          // 改 string (dynamic)
    title: string
    summary: string
    audience: 'developer' | 'user'
    deadline?: string
    link: string
    type: string                            // 改 string (LLM 决定, 不预设 union)
    group: 'plan' | 'pricing' | 'event' | 'education' | 'community' | 'other'  // 新, UI 分桶
    source: 'auto' | 'manual'
    confidence: number
    fetched_at: string
  }
  ```
- ✅ `PricingRecord.vendor` 改 `string` (dynamic)

### 2.2 砍掉 (5 旧组件 + 5 旧 state/action)

**UI 组件** (`src/components/infra/`, 删 5 文件):
- ❌ `PricingCard.vue` (M7) — per-vendor 卡片
- ❌ `PricingTimeline.vue` (M7) — 时间轴
- ❌ `PricingChangeAlert.vue` (M7) — 变化提示
- ❌ `RefreshPricingButton.vue` (M7) — 旧 refresh 按钮
- ❌ `QuotaCard.vue` (M7) — ark/minimax 用量

**测试** (`tests/unit/components/infra/`, 删 5 文件): 对应组件的 `.test.ts`

**Store state/action** (`src/stores/infra.store.ts`, 删 ~7 entry):
- ❌ state: `arkPricing`, `minimaxPricing`, `lastChanges`, `arkQuota`, `minimaxQuota`
- ❌ action: `refresh()`, `refreshQuotas()`, `getPriceChanges()`, `bumpWeeklySearch()`
- ✅ 保留: `ranking` (改 `ModelRanking[]`) / `campaigns` / `llmPricing` / `lastAutoRefresh` / `refreshRanking` / `refreshCampaigns` / `refreshLlmPricing` / `refreshAll`

**Composable** (`src/composables/useInfra.ts`, 删 ~9 entry):
- ❌ passthrough: arkPricing, minimaxPricing, arkQuota, minimaxQuota, lastChanges, refresh, refreshQuotas, getPriceChanges, bumpWeeklySearch
- ✅ 保留: modelRanking, campaigns, llmPricing, lastAutoRefresh, refreshRanking, refreshCampaigns, refreshLlmPricing, refreshAll

**View** (`src/views/InfraView.vue`, 大改):
- ❌ 删 `<QuotaCard>` grid section
- ❌ 删 `<PricingTimeline>` section
- ❌ 删 `<PricingChangeAlert>` (联动 lastChanges)
- ❌ 删 `<RefreshPricingButton>` (联动 refresh())
- ❌ 删 ark PricingCard section (per-vendor)
- ❌ 删 minimax PricingCard section (per-vendor)
- ✅ 保留: `<RankingList>` (改) / `<CampaignList>` (改) / `<PricingBoard>` (改) 3 section

### 2.3 重做 3 组件

**`<RankingList>` (二维表格)**:
```vue
<table>
  <thead>
    <tr>
      <th>Model</th>
      <th v-for="dim in dimensions">dim</th>
    </tr>
  </thead>
  <tbody>
    <tr v-for="model in uniqueModels">
      <td>{{ model.vendor }} {{ model.model }}</td>
      <td v-for="dim in dimensions">
        {{ rankFor(model, dim) }}  <!-- position, 或 "—" -->
      </td>
    </tr>
  </tbody>
</table>
```
- rows = 唯一 model (10 个, 由 LLM 决定 vendor/model 组合)
- cols = 全部 dimension (从 data 推导)
- cell = 该 model 在该 dim 的 position (数字), 缺位显示 "—"
- tooltip 显示 reason (≤40 字)
- ⚠️ AI 推测 disclaimer banner (v1.1.2 旧)

**`<CampaignList>` (group 分桶)**:
```vue
<section v-for="group in ['plan','pricing','event','education','community','other']">
  <h3>{{ groupLabel[group] }}</h3>
  <div v-for="c in campaignsByGroup[group]">
    <CampaignCard :campaign="c" />
  </div>
</section>
```
- 6 group 按顺序展示, 空 group 自动隐藏
- 每桶内卡片: title + summary + vendor chip + link (外链 icon)
- audience 过滤: developer / user / all (顶部 tab)

**`<PricingBoard>` (砍 legacy)**:
- ❌ 删 `legacyPricing` prop
- ✅ 只显示 LLM 抓的 `llmPricing` (8+ vendor 动态)
- 表格形式: vendor | model | inputPrice | outputPrice | source chip

### 2.4 `lib/sources-ranking-llm.ts` (新 prompt + 新 schema)

**Ranking prompt 改造**:
```
你是 AI 模型市场分析师 (2026 年 7 月)。基于联网搜索, 推断当前最受关注的 Top 10 LLM 模型。
要求:
- 6 个国内厂商 + 4 个海外厂商 (6:4 比例)
- 每个厂商选 1 个旗舰 model (e.g. DeepSeek V3.1, Qwen3 Max, Claude Opus 4.1)
- 排名按 model 而非 vendor
- 维度: coding / agent / reasoning / math / multimodal / general / speed / cost (8 维)
- 每个 model 返回 8 个 dimension ranking (即 10 model × 8 dim = 80 entries)
- vendor/model 名必须可识别 (用户能在 LLM chatbot arena / 官网找到)

返回 JSON: [{
  vendor: "deepseek", model: "deepseek-v3.1", dimension: "coding",
  position: 1, score: 95, reason: "开源 + 便宜, coding 基准 SOTA", confidence: 0.9
}, ...]
```

**Campaigns prompt 改造**:
```
你是 AI 行业情报员。从联网搜索结果提取每个 vendor 的开发者计划 / 用户激励。
对每条返回 JSON:
- vendor: 厂商英文名
- title: 标题 (≤30 字)
- summary: 摘要 (≤80 字)
- audience: "developer" | "user"
- type: 实际活动类型 (自由分类: "credits" / "discount" / "coding_plan" / "token_plan" / "free_tier" / "hackathon" / "tutorial" / "dev_incentive" / 等等)
- group: 顶层分桶 ("plan" / "pricing" / "event" / "education" / "community" / "other")
- deadline: ISO 或 null
- link: 官方页面 URL 或搜索结果 URL
- confidence: 0-1

规则:
- coding_plan / token_plan → group: "plan"
- credits / discount / free_tier → group: "pricing"
- hackathon / dev_incentive → group: "event"
- tutorial / docs → group: "education"
- 没有匹配 → group: "other"
```

### 2.5 `lib/utils/vendorColor.ts` (dynamic)

- `Record<Vendor, ...>` → `Record<string, ...>` (含 stepfun/yi 候选 color)
- unknown fallback 仍走 gray-500
- 已知 10-12 vendor 配色保留 (用户视觉一致性), 不在列表的 LLM 自由 vendor 走 fallback
- `getVendorLabel` 同理 (unknown → 原 vendor 字符串)

## 3. L 级别判定 (PRD §10.9)

| 改动 | L 级别 | 依据 |
|---|---|---|
| `Vendor` union → string | **L3** | 类型扩展 (无 union 限制) |
| `VendorRanking` → `ModelRanking` (新 interface) | **L3** | 新字段 + 新 enum |
| `VendorCampaign.type` → string + 加 `group` | **L3** | 接口扩展 |
| `VendorCampaign.vendor` → string | L3 | 同上 |
| 砍 5 旧组件 (PricingCard/Timeline/Alert/Button/QuotaCard) | L2 | 删实现, 接口签名变 (移除 useInfra 字段) |
| 砍 store state/action × 9 | L3 | 公共 API 减少, breaking |
| 砍 composable passthrough × 9 | L3 | 同上 |
| `RankingList.vue` 二维表格 | L2 | 内部实现, props 签名变 |
| `CampaignList.vue` group 分桶 | L2 | 同上 |
| `PricingBoard.vue` 砍 legacyPricing prop | L2 | props 减少 |
| `InfraView.vue` 大改 | L3 | section 装配变更 |
| `sources-ranking-llm.ts` prompt + schema | L3 | 输出 schema 变 |
| `vendorColor.ts` dynamic | L2 | 内部实现, 外部签名不变 |
| `router/index.ts` title | **不变** | "AI 模型决策" 维持 |
| `main.ts` scheduler 装配 | **不变** | 每日 3 AM 不变 |
| `scheduler.ts` | **不变** | 决策 4: 刷新频率不动 |

**触发条件**: L3 8 处 + L4 (产品方向转变) → 走 §10.11 真提案 (本文档)

## 4. 风险评估 (7 项)

| # | 风险 | 缓解 |
|---|---|---|
| R1 | 砍 5 旧组件破坏既有用户预期 (旧 v1.1.1 用户) | v1.1.2 → v1.1.3 是 breaking; 提示用户看 handoff |
| R2 | LLM 自由返回 vendor 名 (string), UI 颜色 fallback 不友好 | vendorColor.ts 兜底 + 显示原字符串 |
| R3 | Top 10 模型每 24h 变, 用户找不到"上次那个模型" | lastAutoRefresh + 显式时间戳; UI 提示"AI 推测, 仅供参考" |
| R4 | 6:4 比例 LLM 不一定严守 | prompt 强约束 + 解析后验证 (国内 < 6 或海外 < 4 时降级) |
| R5 | 多维度 80 entries × LLM 调用 = 配额压力 | 仍按 v1.1.2 dailyLlmCallCount=30 守门; 80 entries 走 1 次 chat 调用, 不是 80 次 |
| R6 | campaigns type 自由 string, UI 过滤难做 | type 仅作 chip 显示, group 才是 UI 分桶主键 |
| R7 | dynamic vendor 名与硬编码 vendorColor map 不匹配 | UI 显示 "vendor 字符串原文" + 灰底 chip |

## 5. 验证方式 (8 检查)

用户跑 (AI 不主动跑, 贴命令):

```bash
cd G:\ai-hub-project\ai-hub

# 1) 新模块单测
npx vitest run tests/unit/lib/sources-ranking-llm.test.ts

# 2) 改模块单测
npx vitest run tests/unit/stores/infra.store.test.ts
npx vitest run tests/unit/composables/useInfra.test.ts
npx vitest run tests/unit/views/InfraView.test.ts
npx vitest run tests/unit/components/infra/

# 3) 全套
npm test

# 4) lint
npm run lint

# 5) typecheck
npm run typecheck

# 6) 端到端
npm run dev
# 浏览器进 http://localhost:5173/infra
#   期望:
#   - 顶部 <RankingList> 二维表格, 10 model × 6-8 dim, "AI 推测" disclaimer
#   - <CampaignList> 按 plan/pricing/event/education 分桶, 每桶卡片含 link
#   - <PricingBoard> 只显示 LLM 抓的 8+ vendor 价格表 (无 ark/minimax 旧卡片)
#   - 旧 5 组件 (QuotaCard/PricingCard/Timeline/Alert/Button) 全消失
#   - 凌晨 3 点定时不变 (main.ts 已装配 startDailyScheduler)

# 7) dynamic vendor 验证
#   - 修改 prompt 让 LLM 返回 "baichuan" 或 "stepfun", 验证 UI 颜色 fallback 正常
#   - 验证未在 vendorColor map 的 vendor 字符串能原样显示
```

## 6. 决策记录

| 决策 | 日期 | 选项 | 选定 | 理由 |
|---|---|---|---|---|
| 砍旧 pricing 范围 | 2026-07-14 | 全砍 vs 只砍 pricing card | 全砍 | 用户明确说"没有任何意义", QuotaCard 顺带砍 (虽用户没明说, 但属同维) |
| Top 10 模型来源 | 2026-07-14 | 硬编码 10 vs 动态搜 | 动态搜 | "这十个不是固定的" — 用户明确要求 |
| Vendor 比例 | 2026-07-14 | 7:3 vs 6:4 vs 5:5 | **6:4** | 用户明确 (略调平衡) |
| 实时性 | 2026-07-14 | 提频 vs 不提 | 不提频 | 用户明确 "不需提高, 每日 3 AM 不变" |
| 展示形式 | 2026-07-14 | 表格 vs list vs 雷达 | **二维表格** | 一屏看完所有维度对比 |
| 活动 type | 2026-07-14 | 预设 union vs 动态 string | **动态 string** | "根据实际的活动定" — LLM 决定 |
| group 字段 | 2026-07-14 | 加 vs 不加 | **加** | UI 分桶需要 |

## 7. 关联

- v1.1.2 真提案: `docs/proposals/2026-07-13-infra-ranking-v2.md` (superseded by v3)
- v1.1.2 planning: `docs/proposals/2026-07-13-infra-ranking-redesign.md` (superseded)
- 用户对话: sessions/2026-07-14.md Follow-up 1 (本提案)
- 实施改动: 15+ 文件 (types/store/composable/3 components/view/tests/2 handoffs)
- 用户关键纠正 (v1.1.2 → v1.1.3): "砍掉 ark/minimax pricing" + "多维排名" + "动态 10 model"