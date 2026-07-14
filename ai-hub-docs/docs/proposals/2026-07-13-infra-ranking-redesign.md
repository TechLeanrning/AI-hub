# Infra 大改提案: 从「价格监视」到「AI 模型决策 Dashboard」

> ⚠️ **planning 阶段 (status: draft, awaiting owner decision)**
> 此文档只列 4 候选架构方案 + 优缺对比; 待用户拍板后, 我会:
> 1. 选定方案 → 升 §10.11 真提案 (L3+L4 留痕) + 加详细改动清单
> 2. 详细设计 → 写 spec → 实施

---

## 1. 用户需求 (2026-07-13 复述)

> "Infra 可能需要大改, 我需要即时更新当前国内外模型排名 (最多 10 个), 要包含模型价格, 以及国内主流模型厂商的活动和对开发者和使用者的计划, 基于这个角度你先规划下, 然后我决策"

**3 个功能维度**:
1. **国内外模型排名 Top 10** — 新增, 没有现成数据
2. **模型价格** — 已有 (Ark + Minimax, 2 个 vendor), 需扩
3. **国内主流厂商活动 + 对开发者 / 使用者的计划** — 新增, 类似圣经 Persona 2 §C.2 Opportunity Center 子集 ("Google $10,000 Credits, 截止 8/31, 预计省 $3000")

**隐含目标**: 把 `/infra` 从"价格监视器"升成 "AI 模型决策 dashboard" — 用户一天打开一次, 解决"该买哪个 API + 哪个模型好 + 现在有什么激励可拿"。

---

## 2. 现状分析 (M2c + M7 + M8)

### 2.1 模块结构

| 模块 | 角色 | 状态 |
|---|---|---|
| **M2c-sources-pricing** | 数据源: 2 个 (ark-pricing, minimax-pricing), 都是 CLI 抽象 + fixture | done |
| **M7-ui-infra** | UI: 5 个组件 (QuotaCard / PricingCard / PricingTimeline / PricingChangeAlert / RefreshPricingButton) | done |
| **M8-infra.store** | store: 包装 M2c + 配额 + Δ 检测; arkPricing / minimaxPricing 2 个独立 ref | done |
| **InfraView.vue** | 装配: by-vendor 2 个 section + quota grid + timeline + alert | done |
| **路由** | `/infra` (name: `infra`), meta title `Infra Watch` | done |

### 2.2 数据模型现状 (types/source.ts:30-39)

```typescript
export interface PricingRecord {
  vendor: 'ark' | 'minimax' | 'openai' | 'anthropic'  // 已留口子
  model: string
  inputPrice?: number   // 元/千 tokens
  outputPrice?: number
  contextWindow?: number
  changedAt: string
  delta?: number        // 与上次相比
  meta?: Record<string, unknown>  // 已留口子塞 misc
}
```

**没有的字段**:
- 无 vendor 官方主页链接
- 无 ranking 分数 / 排名位次
- 无 vendor 类型 ('domestic' | 'international')
- 无 campaign 字段 (title / summary / deadline / audience / link)
- 无 model category (chat / embedding / image / audio)

### 2.3 圣经已有定位可参考

| 来源 | 内容 | 关联 |
|---|---|---|
| 圣经 §D.2 P1 痛点 | "错过大厂 Credits 计划 (Google / AWS / Azure 经常出)" | 直击新需求 3 |
| 圣经 §D.2 P2 痛点 | "不知道哪个 hackathon 值得参加" | 新需求 3 旁支 |
| 圣经 §G.2 L2 | "AI 成本与激励: API 价格、Credits、激励" | 范畴锚定 |
| 圣经 §G.3 表 | OPPORTUNITY 主要 L2 | 关联 Opportunity Center |
| 圣经 §C.2 Persona 2 (Solo Dev) | "Opportunity Center 推 Credits / 比赛 / 招聘" | 用户来源 |
| PRD §88 L2 定义 | "API 价格、免费额度、开发者激励、企业优惠" | 完全覆盖新需求 3 |
| PRD §3.1 路由 | `/infra` 已存, title 'Infra Watch' | 复用路径 |
| 现有 `vendor` union | 已留 'openai' \| 'anthropic' 占位 | 类型扩展已铺 |

### 2.4 工程现状基线 (推理)

- **配额压力 (M8 §4.1 已记)**: `consumeBatch(32)` 已经超火山方舟 small 20k/月配额 10x. 新需求加 LLM 抓取 → 加倍消耗, 必须走 §10.11 提案留痕
- **offline-first 范式 (M0 §4)**: 不强依赖联网, 优先 fixture + IndexedDB
- **5 分钟仪式 (圣经 §B.4)**: 新页面同样要"打开 ≤ 5 分钟得 1 个 insight" — Top 10 + 价格 + 活动 3 块都装在一屏
- **L 0-4 后台分类 (圣经 §G.2)**: L2 = "API 价格、Credits、激励" — 这正好是新需求的 backend 分类, 可复用现有 L2 intel pipeline

---

## 3. 候选架构方案 (4 选 1)

### 方案 A: **渐进 3 阶段** (推荐)

**核心思路**: 不一次改完, 按价值密度切 3 个 milestone, 每个都端到端可演示。

| 阶段 | 内容 | 数据 | UI | 估时 | 价值 |
|---|---|---|---|---|---|
| **v1.1.2 (α)** | Top 10 排名 + 价格 (扩 5-8 vendor) | `ranking.json` fixture + `vendor:'domestic'\|'international'` 类型 + 5 个新 pricing source | 新组件 `<RankingList>` + 扩 `<PricingCard>` | 1-2 天 | 用户开 Infra 一眼看到 Top 10 + 全市场价格 (核心价值) |
| **v1.1.3 (β)** | 国内厂商活动 + 海外 credits programs | 新 `VendorCampaign` 类型 + 新 `<CampaignList>` + 新 `campaigns.json` fixture | 新 section "活动与计划" | 2-3 天 | 用户知道 "现在能申请什么" (产品价值深化) |
| **v1.2.x (γ)** | 整合 LLM 抓取 (自动更新 ranking + 自动发现 campaigns) | 接入 Ark/MiniMax 联网搜索 query 模板 | on-demand refresh | 后续阶段 | 自动化, 离线 + 在线双轨 |

**优**: 小步快跑; 每阶段可演示; 风险最小; 渐进重构可避免 L4 一次性大爆
**缺**: 用户看到分阶段; v1.1.2 用户期望的活动会延迟到 v1.1.3
**L 级别**: v1.1.2 = L4 (产品方向微调) + L3 (新类型 + 新 store); v1.1.3 = L3 (新类型 + 新 store + 新 source 类型)
**风险**: 用户以为一次就能改完, 需明确"3 阶段"边界

### 方案 B: **大重构一刀切**

**核心思路**: 一次性把 ranking + 全 vendor 价格 + 活动 + 海外 credits 全做完, 走单次 L4 大改协议。

**优**: 用户一次看到完整功能; 决策一次性
**缺**: 工作量大 (估算 5-7 天); 改动文件 ≥ 12 个; 失败回滚成本高
**L 级别**: L4 必触发 + L3 (新类型 ≥ 3 个) + L3 (新 store ≥ 1) + L3 (新 source 类型 ≥ 1)
**风险**: 配额压力叠加; 现有 QuotaCard / PricingChangeAlert 等元件全部改; UI 设计工作量大

### 方案 C: **最小改造 - 只 Top 10 + 价格**

**核心思路**: v1.1.2 只加 ranking + 扩 vendor 价格, 活动和计划推迟到 v1.2。

**优**: 1-2 天交付; 现有功能完全保; 复用最大化
**缺**: 用户的"国内厂商活动"核心需求延迟, 实际是本次决策要回避的痛点
**L 级别**: L4 (产品方向) + L3 (新类型 ranking) — 单一方向, 最干净
**风险**: 可能不是用户想要的

### 方案 D: **数据层优先**

**核心思路**: v1.1.2 只做 types + store + fixture (数据建模 + Pydantic-style schema), 不动 UI; v1.1.3 再做 UI。

**优**: 数据建模稳; schema 一次定对; 测试覆盖好
**缺**: 用户 1-2 周看不到 UI 变化; 工程节奏长
**L 级别**: L3 (新类型 ≥ 3 + 新 store ≥ 1) — UI 阶段再加 L4

---

## §4 推荐对比

| 维度 | A 渐进 | B 大改 | C 最小 | D 数据优先 |
|---|---|---|---|---|
| 满足用户 3 维度 (排名/价格/活动) | ✅ 阶段化满足 | ✅ 一次满足 | ⚠️ 活动延迟 | ⚠️ UI 延迟 |
| 改动文件数 | 阶段 1: ~8 / 阶段 2: ~6 | ~12 | ~5 | 阶段 1: ~6 / 阶段 2: ~6 |
| 配额压力 | 低 | 高 (LLM 叠加) | 低 | 无 (无网络) |
| 回滚成本 | 低 (per-stage) | 高 (一刀) | 极低 | 低 |
| 端到端可演示 | 是 (per-stage) | 是 (单次) | 是 (排名 only) | 否 |
| L4 触发 | 是 (per-stage) | 是 (单次强) | 是 (微) | 否 (v1.1.2) |
| 与圣经 Persona 2 对齐 | 好 | 好 | 弱 | 弱 |

**推荐 A** — 风险 / 价值 / 节奏 三者最平衡; 每阶段结束都能 demo + 决定下一步。

---

## 5. 详化决策清单 (选 A 后必拍的 8 个子决策)

> 选 A 之后, 我会再开一份真 L3 提案, 把这 8 个子决策列到 §3 里, 你逐项拍板。

| # | 子决策 | 选项 |
|---|---|---|
| 1 | **Top 10 怎么分 (国内:海外)** | (a) 5:5 (b) 7:3 偏国内 (c) 全国内 (d) 全部按 ranking 分数混合 |
| 2 | **Vendor 总数** | 5 / 8 / 10 个 (覆盖国内外主流) |
| 3 | **ranking 数据源** | (a) 自维护 fixture `ranking.json` (b) LLM 在线推断 (c) 接入第三方榜单 (lmsys chatbot arena) (d) 用户手动选 |
| 4 | **价格数据源** | (a) 全部写 fixture (b) 现有 ark/minimax 续走真实, 国内厂商全 fixture (c) 全 LLM 抓 (配额 xx) |
| 5 | **活动数据模型 `VendorCampaign`** | { vendor, title, summary, audience: 'developer'\|'user', deadline, link, type: 'credits'\|'discount'\|'hackathon'\|'tutorial' } — 字段要不要扩展? |
| 6 | **活动数据来源** | (a) 写 fixture (b) 接 IntelItem L2 分类已有 items (c) LLM 联网搜索 (d) 用户手动录入 |
| 7 | **现有 UI 元素保留策略** | (a) 删 QuotaCard / PricingChangeAlert / PricingTimeline (b) 保留 quota 卡片 (ark 配额 monitor), 其他删 (c) 全保留, 加新 section |
| 8 | **路由路径** | (a) `/infra` 路径不变, 改 title + 内容 (b) `/infra` → `/models` (提产品定位) (c) `/ranking` 新增 (旧 `/infra` 备份) |

### §5.1 副产品待办 (选完方案后再讨论)

- M8 infra.store v2 加 fields: `topRanking: VendorRanking[]` / `campaigns: VendorCampaign[]` / `regionsFilter: 'all'|'domestic'|'international'`
- M2c 加 source 类型 `'campaign'` (复用 Source interface 的话)
- 新 components: `<RankingCard>` / `<CampaignCard>` / `<RegionFilter>`
- 测试: types 校验 / store actions / 各组件 smoke

---

## 6. 风险评估

### 6.1 技术风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| LLM 抓 ranking 配额爆炸 | 中 | 高 (现有已 10x 超额) | v1.1.2 走 fixture, v1.2 走 LLM + 日限流 |
| Vendor 加多了 fixture 维护成本 | 高 (10 个 vendor) | 中 | v1.1.2 起步 5 个; 优先级排序; 不强制 10 |
| 活动 schema 设计错了不好改 | 中 | 中 | 给 fixture 写 5-10 个真实示例, 字段跟现实对齐 |
| 国内厂商价格不公开 / 反爬 | 高 | 中 | 全部 fixture + 用户手填升级路径留 v2 |

### 6.2 产品风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| Top 10 排名被同行诟病 (主观) | 中 | 低 (v1 自维护, 用户清楚) | UI 加注释 "v1 自维护, 仅供参考" |
| 活动信息过时 / 误传 | 中 | 中 (误导用户损失机会) | 加 `deadline` 必填字段 + 7 天过时标红 |
| 5 分钟仪式破坏 (一次性 load 太多) | 中 | 中 (与圣经 §B.4 违背) | 首屏只显示 Top 3 ranking + 价格摘要, "展开全部"再看 10 |

### 6.3 商业风险

无 (本次不引入新 LLM 调用, v1.1.2 全 fixture; 离线可跑)

---

## 7. 文件影响矩阵 (任一方案触及)

```
M0 基础  lib/debug-flags.ts  (新增 flags)
M2 数据  lib/sources-pricing-{ark,minimax}.ts  (扩)
        lib/sources-pricing-utils.ts  (扩)
        lib/sources-pricing-{new-vendor}.ts  (新增 3-7 文件)
        lib/sources-campaigns-{domestic,international}.ts  (v1.1.3 新)
        types/source.ts  (扩 PricingRecord + 新 VendorCampaign / VendorRanking)
M4 存储  schema 加 campaigns store (v1.1.3)
        lib/storage-cache.ts  (扩)
M5 UI    复用 (本期不动)
M6 UI    复用 (本期不动)
M7 UI    components/infra/*  (扩 + 新增 3-5 文件)
M8 store stores/infra.store.ts  (扩 fields + actions)
M9 view  views/InfraView.vue  (大幅重写 + 改名可选)
PRD PRD §4.4 + §3.1 + §11 调度 (扩)
Bible 圣经 §C.2 + §D.1 + §G.2 + §G.3 (扩, 留 v2 业务化路径)
```

---

## 8. 决策表

| 字段 | 值 |
|---|---|
| id | 2026-07-13-infra-ranking-redesign (planning) |
| status | **superseded** (被 `2026-07-13-infra-ranking-v2.md` 取代, 8 子决策全部拍板) |
| type | direction-change (L4 必然, 等选 A/B/C/D 后才正式落 §10.11 真提案) |
| decided_at | 2026-07-13 |
| decided_by | Owner (A 渐进 3 阶段, 8 子决策) |
| related_prd_sections | ["§4.1.4 L2", "§4.4 UI", "§8.3 L2 抓取", "§10.11 接口协议"] |
| affected_modules | [M0, M2c, M4, M5, M7, M8, M9, PRD, Bible] |

---

> **下一步**:
> 1. 用户读 §3-5, 选 A / B / C / D
> 2. AI 选完 → 写真正的 L3 §10.11 提案 (`2026-07-13-infra-ranking-v2-proposal.md`)
> 3. 用户拍 §5.1 8 个子决策
> 4. AI 写 spec (`docs/module-specs/M7-ui-infra-v2.md`) → 实施 → 测试 → 留痕
>
> 关联文档:
> - `docs/handoff/M7-ui-infra.md` (现 UI 交接)
> - `docs/handoff/M2c-sources-pricing.md` (现数据源)
> - `docs/handoff/M8-stores.md` (现 store)
> - `ai-hub-bible.md` §C.2 P2 + §D.2 + §G.2 L2 (产品定位)
> - `ai-hub-prd.md` §4.1.4 L2 + §8.3 + §88 (PRD)
