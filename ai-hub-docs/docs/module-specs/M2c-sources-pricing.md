# 模块规格: M2c-sources-pricing (L2 价格监控 + v1.1.5 LLM-driven sources)

> **模块**: M2c-sources-pricing
> **依赖**: M0 (脚手架)
> **预估工期**: 0.3 天 (v1.1.5 微调 ~80 行)
> **关联**: PRD v1.4 §4.1 §8.3 · proposal `2026-07-14-infra-ranking-v4.md` v1.1.5 (supersedes v3)

---

## 1. 输入依赖

- **M0-bootstrap** — `createLogger`, `safeCall`
- **types/source.ts** — `Source` 接口 (v1.1.5: `ModelRanking.score` 替代 `position`, `RankingDimension` 末位 `tool` 替代 `cost`)

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/sources-ranking-llm.ts (v1.1.5 微调) ===
// 3 个 LLM-driven data sources, 真实联网走 arkProvider.search() + minimax chat 解析
// v1.1.5: 3 个系统化 prompt (RANKING_SYSTEM / CAMPAIGNS_SYSTEM / PRICING_SYSTEM)
// v1.1.5: 5/4 query + maxResults 15
// v1.1.5: OLD_MODEL_PATTERNS 黑名单 + FALLBACK_CAMPAIGNS/FALLBACK_PRICING 兜底
// v1.1.5: DAILY_LLM_CALL_LIMIT 30 → 60
export const llmRankingSource: Source                  // id='llm-ranking' — Source.fetch 返 []
export const llmCampaignsSource: Source                // id='llm-campaigns'
export const llmPricingSource: Source                  // id='llm-pricing'
export const llmRankingConfig: SourceConfig
export const llmCampaignsConfig: SourceConfig
export const llmPricingConfig: SourceConfig
// v1.1.5 常量
export const EXPECTED_RANKING_COUNT: number            // 80 (10 model × 8 dim)
export const DOMESTIC_RATIO: number                    // v1.1.5: 7 (per user 2026-07-14 决策)
export const OVERSEAS_RATIO: number                    // v1.1.5: 3
export const DAILY_LLM_CALL_LIMIT: number              // v1.1.5: 60

export async function getLlmRanking(): Promise<ModelRanking[]>            // LLM 推断 Top 10 × 8 dim (动态 vendor, score 1-10 10=最强)
export async function getLlmCampaigns(): Promise<VendorCampaign[]>         // LLM 联网抓活动 (group 分桶, 5 query)
export async function getLlmPricing(): Promise<PricingRecord[]>            // LLM 联网抓价格 (4 query, filter OR)
export async function canCallLLM(): Promise<boolean>                       // 配额守门 (返 false 走 cache)
export const __test: { /* ... */ }  // 单测 re-export

// === ModelRanking 类型 (types/source.ts v1.1.5) ===
interface ModelRanking {
  vendor: string                          // 动态, LLM 决定
  model: string                           // 旗舰 model 名 (e.g. 'deepseek-v4', 'claude-opus-4.8')
  dimension: 'coding' | 'agent' | 'reasoning' | 'math' | 'multimodal' | 'general' | 'speed' | 'tool'  // v1.1.5: 末位 cost → tool
  score: number                           // v1.1.5: 1-10, **10=最强** (旧 position 1=最强)
  reason: string                          // ≤40 字
  confidence: number
  source: 'llm' | 'arena' | 'manual'
  generated_at: string
}

// === VendorCampaign 类型 (types/source.ts v1.1.5) ===
interface VendorCampaign {
  vendor: string
  title: string
  summary: string
  audience: 'developer' | 'user'
  deadline?: string                       // v1.1.4 < today 过滤掉
  link: string                            // v1.1.5: 只检查 https://, in-allowed-set 校验取消
  type: string
  group: CampaignGroup                    // v1.1.5: 非法 group 降级 'other'
  source: 'auto' | 'manual'
  confidence: number
  fetched_at: string
}

// === PricingRecord 类型 (types/source.ts v1.1.5) ===
interface PricingRecord {
  vendor: string                          // 动态, LLM 决定
  model: string
  inputPrice?: number                     // v1.1.5 filter: inputPrice > 0 || outputPrice > 0
  outputPrice?: number
  contextWindow?: number
  changedAt: string
  delta?: number
  meta?: { source?: 'llm-fetched-v1.1.5' | 'llm-fetched-v1.1.3' | 'llm-fetched-v1.1.2' | 'hardcoded-v1' }
}
```

---

## 3. 文件结构 (v1.1.5 状态)

```
src/lib/
├── sources-ranking-llm.ts   # v1.1.5 微调 (主文件, ~530 行 vs v1.1.3 ~450 行)
└── (sources-pricing-ark.ts / sources-pricing-minimax.ts / sources-pricing-utils.ts)
    # v1.1.3 dead code, 不再被生产代码引用, v2 走单独清理提案
```

---

## 4. 关键实现细节 (v1.1.5)

### 4.1 sources-ranking-llm.ts 关键改造 (v1.1.5)

**A. `OLD_MODEL_PATTERNS` 黑名单** (per user "10 个不是最新的模型"):
```typescript
const OLD_MODEL_PATTERNS = [
  /gpt-?[34]\b/i, /gpt-?3\.5/i,        // openai 老模型
  /claude-?[23]\b/i, /claude-?instant/i, // anthropic 老模型
  /deepseek-?v[23]\b/i,                  // deepseek v2/v3
  /qwen-?[12]\b/i,                        // qwen 1/2
  /glm-?[34]\b/i,                          // glm 3/4
  /mistral-?7b/i,                          // mistral 7b
  /llama-?[12]\b/i,                        // llama 1/2
  /step-?1v/i                              // stepfun step-1v (例外: /step-?\d/i 保留新系列)
]
// 应用: pricing filter 时 model 命中任意 pattern → 丢弃
```

**B. `FALLBACK_CAMPAIGNS`** (5 entries, LLM 返空表格时兜底):
```typescript
const FALLBACK_CAMPAIGNS: VendorCampaign[] = [
  { vendor: 'deepseek', title: '新用户送 $100 credits', ..., group: 'pricing', confidence: 0.5, ... },
  { vendor: 'openai', title: 'ChatGPT Plus 订阅', ..., group: 'plan', confidence: 0.5, ... },
  { vendor: 'anthropic', title: 'Claude Pro 订阅', ..., group: 'plan', confidence: 0.5, ... },
  { vendor: 'qwen', title: '通义千问 API 免费额度', ..., group: 'pricing', confidence: 0.5, ... },
  { vendor: 'glm', title: '智谱 AI GLM 开发者计划', ..., group: 'plan', confidence: 0.5, ... }
]
```

**C. `FALLBACK_PRICING`** (9 entries, LLM 返空表格时兜底):
```typescript
const FALLBACK_PRICING: PricingRecord[] = [
  { vendor: 'deepseek', model: 'deepseek-v4', inputPrice: 0.27, outputPrice: 1.1, contextWindow: 128000, ... },
  { vendor: 'openai', model: 'gpt-5.6', inputPrice: 8.0, outputPrice: 24.0, contextWindow: 256000, ... },
  { vendor: 'anthropic', model: 'claude-opus-4.8', inputPrice: 30.0, outputPrice: 150.0, contextWindow: 200000, ... },
  { vendor: 'qwen', model: 'qwen3-max', inputPrice: 0.4, outputPrice: 1.2, contextWindow: 128000, ... },
  { vendor: 'google', model: 'gemini-3-pro', inputPrice: 3.5, outputPrice: 10.5, contextWindow: 1000000, ... },
  { vendor: 'glm', model: 'glm-5.2', inputPrice: 1.0, outputPrice: 3.0, contextWindow: 128000, ... },
  { vendor: 'doubao', model: 'doubao-seed-1.6', inputPrice: 0.8, outputPrice: 2.0, contextWindow: 128000, ... },
  { vendor: 'kimi', model: 'kimi-k2', inputPrice: 0.15, outputPrice: 0.6, contextWindow: 128000, ... },
  { vendor: 'minimax', model: 'minimax-M3', inputPrice: 1.0, outputPrice: 8.0, contextWindow: 128000, ... }
]
```

**D. 系统化 Prompt** (RANKING_SYSTEM / CAMPAIGNS_SYSTEM / PRICING_SYSTEM, `##` 结构化):
- RANKING_SYSTEM: 行业研究分析师 + 4 维度评分 (40%+30%+20%+10%) + "真实性 > 数量"
- CAMPAIGNS_SYSTEM: 行业活动情报分析师 + 6 group 分类 + "真实性 > 数量"
- PRICING_SYSTEM: API 价格分析师 + 4 query + "真实性优先"

详见 proposal `2026-07-14-infra-ranking-v4.md` §2.2。

**E. 查询数 + maxResults** (v1.1.5 翻倍):
- ranking: 3 query 不变
- campaigns: 4 → **5** query, `maxResults: 10 → 15`
- pricing: 3 → **4** query, `maxResults: 10 → 15`

**F. Filter 改造 (v1.1.5 放宽)**:
- ranking: `position 1-10` → **`score 1-10`**; 越界 (e.g. 99) 丢; 加 OLD_MODEL_PATTERNS 二次过滤
- campaigns: link 校验只检查 `https://` (旧 in-allowed-set 取消); 非法 group 降级 'other' (旧 过滤掉)
- pricing: `inputPrice > 0 && outputPrice > 0` → **`inputPrice > 0 || outputPrice > 0`** (旧 AND 改 OR)

**G. 诊断日志 (v1.1.5 新增)**:
```typescript
if (rows.length === 0) {
  console.warn('LLM 返 0 行, raw output dump (前 500 字符):', content.slice(0, 500))
}
```

**H. meta.source (v1.1.5 标识)**:
```typescript
meta: { source: 'llm-fetched-v1.1.5' as const }
```

**I. 配额守门 (v1.1.5 翻倍)**:
```typescript
const DAILY_LLM_CALL_LIMIT = 60  // 旧 30, v1.1.5 因查询数翻倍 + maxResults 升 15
```

### 4.2 旧 sources-pricing-ark.ts / minimax.ts / utils.ts 状态

- **v1.1.3 起 dead code**: 不再被生产代码 import (M7 砍 5 旧组件 + store 砍 arkPricing/minimaxPricing/lastChanges/arkQuota/minimaxQuota state)
- **文件保留**: v1.1.3 计划未列入删除清单, v2 走单独清理提案
- **影响**: 类型上 `PricingRecord.vendor` 已从 union 10 改 string, 旧文件如有引用需更新

---

## 5. 测试要求 (v1.1.5)

| 文件 | 测试点 |
|---|---|
| `sources-ranking-llm.test.ts` (17 case, 旧 11 + 新 6) | mock ark.search + chat → 解析 → ModelRanking/VendorCampaign/PricingRecord; v1.1.5 新增: 5 campaigns query / 4 pricing query / FALLBACK_CAMPAIGNS / FALLBACK_PRICING / 宽松 link / 只有 inputPrice / 老模型过滤 / constants (7:3 / 60) |

**覆盖目标**: ≥ 80%

---

## 6. 已知坑 (v1.1.5 新增)

- **`position` 改 `score` 语义反转**: 旧 cache 里的 `position` 字段会被新代码忽略, 自动走 stale fallback; v2 加 cache 迁移
- **8 维度 `cost` 改 `tool`**: 旧 cache 里的 `dimension: 'cost'` 会被 filter 掉, 自动走 stale fallback
- **`OLD_MODEL_PATTERNS` 误伤风险**: regex `/step/i` 一刀切 → 已加例外 `/step-?\d/i` 保留 step-3; 未来新系列 (e.g. `stepfun-2`) 仍需手加白
- **FALLBACK 触发条件只查 LLM 返空表格**: 过滤后 0 不触发 FALLBACK; v2 需加"过滤后 0 也走 FALLBACK"
- **FALLBACK 数据时效性**: 硬编码 2026-07-14 写, 季度需更新
- **RANKING_SYSTEM 7:3 LLM 不严守**: prompt 软约束, UI 排序按 score desc, 国内/海外混排
- **诊断日志生产噪音**: v2 加 `import.meta.env.DEV` 包裹
- **DAILY_LLM_CALL_LIMIT=60 临界**: 单次 refreshAll = 12 query, 用户每天 ≈ 6 次全刷余量; 凌晨 3 点定时 + 手动 3-4 次, 临近临界

---

## 7. 自检清单 (v1.1.5)

```
✅ §2 对外接口 与 1 个文件 (sources-ranking-llm.ts) export 一致
✅ §3 实现摘要 概述 v1.1.5 关键技术决策 (OLD_MODEL_PATTERNS / FALLBACK / 系统化 prompt / filter 放宽 / 诊断日志)
✅ §4 已知坑 列 v1.1.5 新增 8 大类
✅ §5 调试入口 路径齐全 (sources-ranking-llm.test.ts 17 case)
✅ §6 已知坑 与 §4 同步
✅ 单测覆盖: sources-ranking-llm.test.ts 17 case
✅ 单文件 ~530 行 (sources-ranking-llm.ts, v1.1.3 450 行)
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/sources-ranking-llm.ts` |
| 测试 | `tests/unit/lib/sources-ranking-llm.test.ts` |
| Handoff | `docs/handoff/M2c-sources-pricing.md` v1.1.5 |
| Proposal | `docs/proposals/2026-07-14-infra-ranking-v4.md` v1.1.5 (supersedes v3) |

---

> **本规格版本**: v1.1.5 (2026-07-14, supersedes v1.1.3 2026-07-14)
>
> **关联**: PRD v1.4 §4.1 L2 监控 · §8.3 L2 pricing 专用抓取 · §10.11 接口变更协议 · proposal `2026-07-14-infra-ranking-v4.md`
>
> **下一步**: M2c v1.1.5 已上线, M7 v1.1.5 + M9 v1.1.5 同步上线 (refresh 同步问题已修)