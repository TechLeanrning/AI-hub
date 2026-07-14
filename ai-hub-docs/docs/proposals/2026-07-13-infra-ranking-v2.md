---
id: 2026-07-13-infra-ranking-v2
title: Infra 大改 v2 (AI 模型决策 Dashboard) — L3 接口扩展 + L4 方向转变
status: superseded
replaced_by: 2026-07-14-infra-ranking-v3.md
superseded_at: 2026-07-14
type: feature + interface
created_at: 2026-07-13
decided_at: 2026-07-13
decided_by: Owner
related_prd_sections: ["§4.1.4 L2", "§4.4 UI", "§8.3 L2 抓取", "§10.11 接口协议"]
related_bible_sections: ["§C.2 Persona 2 痛点", "§G.2 L2 范畴", "§G.3 OPPORTUNITY 映射", "§B.4 5 分钟仪式"]
supersedes: docs/proposals/2026-07-13-infra-ranking-redesign.md (planning)
affected_modules: [M0-bootstrap, M1d-llm-client, M2c-sources-pricing, M4-storage, M7-ui-infra, M8-infra.store, M9-router]
---

# §1 决策摘要

| # | 子决策 | 拍板 | 简述 |
|---|---|---|---|
| 0 | 整体方案 | **A 渐进 3 阶段** | 阶段 1 (v1.1.2) 排名+价格 → 阶段 2 (v1.1.3) 活动 → 阶段 3 (v1.2) 全自动 |
| 1 | Top 10 国内:海外 比例 | **7:3 重国内** | 国内 7, 海外 3 (Top 10 留 2 空位给 LLM 推断的边缘) |
| 2 | Vendor 总数 | **8 个** | 国内 5 (deepseek / qwen / kimi / doubao / glm 预选), 海外 3 (openai gpt / anthropic claude / google gemini) |
| 3 | ranking 数据源 | **LLM 在线推断** ⚠️ | LLM prompt "Top 8 LLM 现在最火" → 主观, **必须 cache + fallback** |
| 4 | 数据来源 | **全 LLM 联网** ⚠️ | 所有价格 + 活动走 Ark/MiniMax 搜索 query 模板, **配额压力叠加 10-25x** |
| 5 | VendorCampaign schema | **提案 §5 字段集** | `{ vendor, title, summary, audience: 'developer' \| 'user', deadline, link, type: 'credits' \| 'discount' \| 'hackathon' \| 'tutorial', source: 'auto' \| 'manual', confidence: 0-1 }` |
| 6 | 现有 UI 处理 | **全保留, 加新 section** | QuotaCard / PricingChangeAlert / PricingTimeline 都不删; 加 `<RankingSection>` + `<CampaignsSection>` |
| 7 | 路由路径 | **`/infra` 不变, 改 title** | `'Infra Watch'` → `'AI 模型决策'` (router/index.ts L3 小改) |
| 8 | 刷新频率 | **每日定时 (凌晨 3 点)** | M0 scheduler 加 setInterval, 24h 缓存; on-demand 手动按钮仍可 |

**用户警示 (由于选了 online-heavy 路线)**:
- 配额压力叠加 `> 25x` 已超 PRD §4.1.4 配额上限, 必须配套**日限流 + LLM cache + last-known-good fallback**
- LLM 推断 ranking 主观性高 (LLM bias), UI 必须显式标注 "AI 推测, 仅供参考"
- LLM 抓活动 / 价格准确率 ≤ 80% (估算), must verify by dual-fetch on disagreement

---

# §2 v1.1.2 实施范围 (阶段 1, 估 1-2 天, AI 主导实施 + 用户验证)

## §2.1 新增 types (L3)

### §2.1.1 `types/source.ts` 扩展

```typescript
/** L2 ranking 类型 (v1.1.2 新增, A 决策) */
export interface VendorRanking {
  vendor: 'ark' | 'minimax' | 'openai' | 'anthropic' | 'deepseek' | 'qwen' | 'kimi' | 'doubao' | 'glm' | 'gemini'
  position: number              // 排名 1-10
  category?: 'general' | 'code' | 'reasoning' | 'multimodal'
  reason?: string               // LLM 给的 1 句话理由 (e.g. "MM-LU 3 月份排行前列, 价格优势大")
  source: 'llm' | 'fixture'     // 来源 (v1.1.2 全 llm, v1.2 有后可切 fixture)
  confidence: number            // LLM 置信度 0-1
  generated_at: string          // ISO
}

/** L2 campaign 类型 (v1.1.2 新增, A 决策) */
export interface VendorCampaign {
  vendor: 'ark' | 'minimax' | 'openai' | 'anthropic' | 'deepseek' | 'qwen' | 'kimi' | 'doubao' | 'glm' | 'gemini'
  title: string
  summary: string
  audience: 'developer' | 'user'
  deadline?: string             // ISO, undefined 表示长期
  link: string                  // 官方页面 URL
  type: 'credits' | 'discount' | 'hackathon' | 'tutorial'
  source: 'auto' | 'manual'
  confidence: number            // 自动抓取的置信度 0-1
  fetched_at: string            // ISO
}
```

**不触发 L4** (`vendor` union 已留口子扩展)

### §2.1.2 `PricingRecord` 不变

现有 `vendor: 'ark' | 'minimax' | 'openai' | 'anthropic'` union 扩到 10 个 vendor (`openai` / `anthropic` 已留占位; 新增 deepseek / qwen / kimi / doubao / glm / gemini).

```typescript
// 旧 union
type Vendor = 'ark' | 'minimax' | 'openai' | 'anthropic'
// 新 union (v1.1.2)
type Vendor = 'ark' | 'minimax' | 'openai' | 'anthropic' | 'deepseek' | 'qwen' | 'kimi' | 'doubao' | 'glm' | 'gemini'
```

**触发 L3** (类型扩展, 用户已拍板)

## §2.2 新 source (M2c 扩)

- 不新增 `sources-pricing-*.ts` 文件 (M2c 已有 ark + minimax 2 个, 真实命令抽象)
- v1.1.2 价格走 LLM 联网搜索, 不经 M2c 现有 source; 加 `lib/sources-ranking-llm.ts` (`Source` 接口实现)

```typescript
// === lib/sources-ranking-llm.ts ===
export const llmRankingSource: Source       // id='llm-ranking' — LLM 推断 Top 8
export const llmCampaignsSource: Source     // id='llm-campaigns' — LLM 联网抓 8 vendor 活动
export const llmPricingSource: Source        // id='llm-pricing' — LLM 联网抓 8 vendor 最新价格 (覆盖 M2c ark/minimax)
```

**触发 L3** (新 source 类型, 走 §10.11)

## §2.3 store 扩 (M8 infra.store.ts)

```typescript
// 新 fields
const ranking = ref<VendorRanking[]>([])         // LLM 推断的 Top 8
const campaigns = ref<VendorCampaign[]>([])     // 自动抓的活动
const lastAutoRefresh = ref<string | null>(null) // 最后自动刷新时间

// 新 actions
async function refreshRanking(): Promise<void>               // 调 llmRankingSource.fetch
async function refreshCampaigns(): Promise<void>            // 调 llmCampaignsSource.fetch
async function refreshAll(): Promise<void>                  // orchestrator: ranking + 价格 + campaigns

// 改 actions (L2, 旧 refresh 重命名 / 包装)
async function refresh(): Promise<void>                    // 旧 refresh 仅价格; v1.1.2 包装为 refreshAll 的别名 + limit
```

**触发 L2/L3** (新 fields + 新 actions, 旧接口保持)

## §2.4 M0 scheduler

```typescript
// === lib/scheduler.ts (新) ===
export function startDailyScheduler(callback: () => Promise<void>, hour: number = 3): void
```

**触发 L2** (内部新工具, 不 export)

## §2.5 UI (M7-ui-infra-v2 扩)

### §2.5.1 新组件 (3 文件, 各 ≤ 200 行)

- `<RankingList>` — Top 8 排名卡 + 置信度
- `<CampaignList>` — 活动列表卡 (按 audience / type 过滤)
- `<PricingBoard>` — 8 vendor 价格表 (替代 v1.1.0 的 by-vendor 分组渲染)

### §2.5.2 改 `InfraView.vue`

顶部加 `<RankingList>` + `<CampaignList>`, 保留全部旧 section (QuotaCard / PricingTimeline / PricingChangeAlert / RefreshPricingButton / 旧 PricingCard by-vendor).

**触发 L3** (新组件 export props interfaces)

### §2.5.3 改路由 title

```diff
-    meta: { title: 'Infra Watch' }
+    meta: { title: 'AI 模型决策' }
```

**触发 L3** (router config 改 — user 已显式拍板)

## §2.6 配额缓解 (v1.1.2 必做, 不是 v2)

| 措施 | 实施位置 | 说明 |
|---|---|---|
| **日限流** | `infra.store.refreshRanking` / `refreshCampaigns` | 每日 LLM call ≥ 30 时拦 (8 vendor × 4 dim ≈ 32 / 天) |
| **LLM cache** | M4 `meta` store 加 `last-known-${key}` 缓存 | fallback 时返 |
| **last-known-good fallback** | UI 加 "数据 ≥ 24h 未更新" 警告 | 走 cache + 时间戳 |
| **dual-verify** (campaigns) | 同一 vendor 抓 2 次, 不一致时 fallback | 减少 LLM hallucination |

**不触发 L4** (这是 §10.13 留痕层面的工程实施项, 不改产品方向)

## §2.7 测试目标 (估 +12 case)

- `tests/unit/lib/sources-ranking-llm.test.ts` — mock Source fetch + ranking 排序 (4 case)
- `tests/unit/lib/scheduler.test.ts` — setInterval mock + 3 点触发 (3 case)
- `tests/unit/stores/infra.store.test.ts` — refreshRanking / refreshCampaigns / refreshAll (3 case)
- `tests/unit/components/infra/RankingList.test.ts` — 渲染 + 置信度显示 (2 case)

## §2.8 改动清单 (估 ≤ 12 文件)

```
src/types/source.ts                       L3 (vendor union 扩 + 2 新 interface)
src/lib/sources-ranking-llm.ts           新 (3 export: llmRankingSource / llmCampaignsSource / llmPricingSource)
src/lib/scheduler.ts                     新 (1 export: startDailyScheduler)
src/lib/sources-search-templates.ts      扩 (加 8 vendor query 模板 — 排名 / 价格 / 活动)
src/lib/storage-queue.ts                 扩 (cache helper for last-known-ranking)
src/composables/useInfra.ts              扩 (透传 ranking / campaigns / refreshRanking / refreshCampaigns)
src/stores/infra.store.ts                扩 (新 fields + 新 actions + refreshAll)
src/components/infra/RankingList.vue     新 (≤ 200 行, Top 8 排名卡)
src/components/infra/CampaignList.vue    新 (≤ 200 行, 活动列表)
src/components/infra/PricingBoard.vue    新 (≤ 200 行, 8 vendor 价格表)
src/views/InfraView.vue                  改 (顶部加 2 个新 section, 保留旧 section)
src/router/index.ts                      改 1 行 (title)
src/app/main.ts                          改 1 行 (startDailyScheduler 装配)
```

**12 文件 ≤ 12 文件**, 估 ~800 行 changed.

---

# §3 v1.1.3 / v1.2 hook (不在本次实施)

| 阶段 | 内容 | 估时 |
|---|---|---|
| **v1.1.3 (β)** | VendorCampaign 真实 fixture 接入 UI; 多 vendor 价格 fixture 完善; <CampaignList> 完备化 (audience / type 过滤) | 2-3 天 |
| **v1.2 (γ)** | 全自动 LLM (加 dual-verify + AI 自反思 ranking); 用户 Persona 偏好排序 (K.5b); 海外 vendor 加 (mistral / llama / cohere) | 后续 |

---

# §4 L 级别判定 (PRD §10.9)

| 改动 | L 级别 | 依据 |
|---|---|---|
| `VendorRanking` / `VendorCampaign` types 新增 | **L3** | 新 types 进入 ecosystem; 走 §10.11 |
| `vendor` union 扩展 (2→10) | **L3** | 行为不变 (Optional 但 union 扩) — 数据契约扩展 |
| 3 个新 M2c source (llmRankingSource / llmCampaignsSource / llmPricingSource) | **L3** | 新 Source export, 影响 IntelItem pipeline 不直接 (单独路径) |
| M8 infra.store 新 fields + 新 actions | **L3** (fields) + **L2** (actions) | fields 走 §10.11, actions 内部 |
| 路由 title 改 | **L3** | meta.title 是 contract |
| QuotaCard / PricingChangeAlert / PricingTimeline 全保留 | 不变 | 决策 (子决策 6) |
| 整体产品方向转 (价格监视 → AI 模型决策) | **L4** | PRD §10.11 L4 触发 |

**不触发 L4 接口变更**: types 加新 interface 不破旧接口
**触发 L4 方向转变**: 产品定位从单一价格 → 决策 dashboard, 圣经 §C.2 P2 L2 范畴落地

---

# §5 风险评估

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 配额日限流 30 触发不够 | 中 | 高 | 先设 30, prod 跑 1 周后调整 |
| LLM 推断 ranking LLM bias | 高 | 中 | UI 标注 "AI 推测" + 显示 confidence |
| LLM 抓活动幻觉 | 高 | 中 | dual-verify (2 次不一致 fallback) + confidence < 0.6 的丢弃 |
| 凌晨 3 点定时跨时区错 | 高 | 中 | store 记 last_run, 用户进 /infra 时差 ≥ 24h 才再触发; 标记 "已 N 天未更新" |
| 8 vendor 价格全 LLM 抓慢 (估 15s) | 中 | 低 | ranking 单独 fetch, 价格并行 Promise.all |
| VendorCampaign 字段现实不对齐 | 中 | 中 | v1.1.2 先用提案字段; v1.1.3 跟真实活动例子调整 |
| 排名数据 LLM cache 触发新政 (e.g. 重大模型发布) | 中 | 低 | UI 加 "立即刷新" 按钮 on-demand 覆盖 cache |

---

# §6 验证方式

| 时间 | 检查 | 通过 |
|---|---|---|
| v1.1.2 实施后 | `npx vitest run tests/unit/lib/sources-ranking-llm.test.ts` | 4 case 全过 |
| v1.1.2 实施后 | `npx vitest run tests/unit/lib/scheduler.test.ts` | 3 case 全过 |
| v1.1.2 实施后 | `npx vitest run tests/unit/stores/infra.store.test.ts` | 旧 9 + 新 3 case 全过 |
| v1.1.2 实施后 | `npm test` (全套) | 0 fail |
| v1.1.2 实施后 | `npm run lint` + `npm run typecheck` | 0 error |
| v1.1.2 实施后 | `npm run dev` 进 `/infra` | 见 排名区 + 8 vendor 价格表 + 活动区 (v1.1.2 占位) |
| v1.1.2 实施后 | 模拟凌晨 3 点 (mock Date.now) | infra.store 自动触发 refreshAll, ranking cache 落 |
| v1.1.2 实施后 | 切离线模式 (拔网) | UI 显示 "已 N 天未更新" + last-known-good |

---

# §7 决策记录

| 日期 | 状态 | 决策人 | 一句话 |
|---|---|---|---|
| 2026-07-13 | draft (planning) → proposed → accepted | Owner (4 主决策 + 8 子决策) | A 渐进 3 阶段, 7:3 国内优先, 8 vendor, LLM 推断, 全 LLM 联网, schema 提案集, UI 全保留, /infra 改 title, 每日凌晨 3 点定时 |

---

# §8 关联

- 上一版 planning 提案: `docs/proposals/2026-07-13-infra-ranking-redesign.md` (superseded)
- 决策会议 session: `docs/sessions/2026-07-13.md` Follow-up #3 (planning) + #4 (decision)
- 实施 handoff: 待 v1.1.2 完成后写 `docs/handoff/M7-ui-infra.md` v1.2 + `M8-stores.md` v1.2
- 后续阶段 hook: v1.1.3 (β) + v1.2 (γ) 见本文档 §3

---

> **本次决策 (v1.1.2)**:
> - 12 文件改动, 估 ~800 行
> - 必带配额日限流 + cache + fallback 缓解, 不进 v2
> - 验证: vitest 16 case + lint + typecheck + dev 端到端
> - 状态: accepted, 待用户 ack 后开始实施
