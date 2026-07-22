# v1.1.10 Infra Ranking/Pricing 优化 - ranking 结合搜索 + pricing 改 10:3 只旗舰

- status: accepted (用户 2026-07-21 拍板, 当日第 3 轮迭代)
- decided_by: Owner
- supersedes: docs/proposals/2026-07-21-infra-ranking-v5.md (v1.1.8 + v1.1.9 上线当天部分推翻)
- related:
  - `docs/proposals/2026-07-21-infra-ranking-v5.md` (v1.1.8 + v1.1.9 基础, 本提案推翻其 "每厂商 2 模型 (旗舰+性价比)" 决策)
  - `docs/proposals/2026-07-21-intelligence-pipeline-v2.md` (并行提案, 不冲突)
  - PRD v1.5 §4.1 §8.3 §10.11

---

## 0. TL;DR (3 句话)

**问题**: v1.1.8 + v1.1.9 上线当天, 用户 2026-07-21 提第 3 轮反馈: (1) ranking 漏 glm-5.2, 3 个 search query 完全没提 GLM/智谱, LLM 凭旧印象返 glm-4 或漏掉; (2) pricing 结果太多, v1.1.9 是 7:3 (国内 7+海外 3), 用户要 10:3 (国内 10+海外 3); (3) v1.1.9 "每厂商 2 模型 (旗舰+性价比)" 仍太多, 用户只要旗舰 1 个.

**方案**: ranking 加 OpenRouter 真实模型候选池注入 prompt + 修 search query 加 GLM/智谱 (A+B 双路合并); pricing 改 10:3 (enforcePricingRatio); filterFlagshipAndValuePerVendor -> filterFlagshipPerVendor (砍 value 分支, 只留旗舰).

**代价**: 0 新文件 + 1 代码文件修改 (sources-ranking-llm.ts) + 1 测试文件重写 (sources-ranking-llm.test.ts: 7 case 重写 + 6 新增). 测试总数预期 767 -> ~775.

---

## 1. 决策摘要

### 1.1 用户原话

> "目前模型市场排名不准确, gml 5.2 没有包含, 说明排名质量不够"
> "LLM 价格市场 (实时抓取)的结果太多了, 只保留国外的 top3 和国内的 top10"
> "同时只抓取旗舰模型"
> "我希望模型市场 也结合下搜索"

### 1.2 4 个拍板决策

| # | 子决策 | 拍板 | v1.1.9 旧值 |
|---|---|---|---|
| Q1 | ranking 比例 | **保持 7:3 不变** (用户只说 pricing 改 10:3, ranking 不动) | 7:3 (enforceDomesticOverseasRatio) |
| Q2 | FLAGSHIP 识别 | **走 "最贵 fallback"** (维持现状, pattern 漏匹配时取 vendor 组最贵) | 旗舰 pattern 匹配的最贵; 无匹配取全组最贵 |
| Q3 | 单模型 vendor | **vendor ≤ 1 全保留** (工程决策, 保证 vendor 不消失) | vendor ≤ 1 全保留 (v1.1.9 决策) |
| Q4 | ranking 结合搜索 | **A+B 双路合并** (修 search query 加 GLM/智谱 + 拉 OpenRouter 真实清单作候选池) | 仅 search query (3 组, 漏 GLM/智谱) |

### 1.3 推翻的 v1.1.9 决策

| # | v1.1.9 决策 | v1.1.10 推翻原因 |
|---|---|---|
| 6 | 每厂商最多 2 模型 (旗舰 + 性价比) | 用户 "只抓取旗舰模型", 砍 value 分支, 只留 1 旗舰 |

---

## 2. 改动清单

### 2.1 代码改动 (1 文件)

| 文件 | 改动 | L 级 |
|---|---|---|
| `src/lib/sources-ranking-llm.ts` | 4 处改 (search query / OpenRouter 候选池 / filterFlagship 砍 value / enforcePricingRatio 新增) + 2 处 prompt 改 | L2 (模块内扩展) |

**不动**: `sources-pricing-openrouter.ts` (OpenRouter 层不改) / `PricingBoard.vue` (UI 无 top-N 截断, lib 层截断后 UI 自然 13 条) / `sources-pricing-openrouter.test.ts` (20 case 全保留) / `types/source.ts` (PricingRecord 字段不变).

### 2.2 测试改动 (1 文件)

| 文件 | 改动 |
|---|---|
| `tests/unit/lib/sources-ranking-llm.test.ts` | 7 case 重写 (filterFlagshipAndValuePerVendor -> filterFlagshipPerVendor) + 新增 enforcePricingRatio 4 case + 新增 ranking OpenRouter 候选池 2 case + constants 加 2 断言 (PRICING_DOMESTIC_TOP/PRICING_OVERSEAS_TOP) |

### 2.3 文档改动

| 文件 | 改动 |
|---|---|
| `docs/proposals/2026-07-21-infra-ranking-v6.md` (新) | 本文件 |
| `docs/sessions/2026-07-21.md` | 续写 §3 v1.1.10 节 (当日第 3 轮迭代) |
| `docs/handoff/M2c-sources-pricing.md` | §6 追加 v1.1.10 修改记录 |

---

## 3. 实施细节

### 3.1 ranking 结合搜索 (A+B 双路合并, Q4 决策)

**A. 修 `fetchRankingInternal` 3 个 search query** (加 GLM/智谱, 解决 LLM 凭印象漏 glm-5.2):

```ts
const queries = [
  `${m.zh} AI 旗舰模型 最新发布 DeepSeek Qwen GLM 智谱 Claude GPT Gemini Llama Mistral`,
  `AI LLM leaderboard ranking ${m.en} flagship comparison coding agent GLM Zhipu`,
  `最新大模型对比 ${m.year} 国产 海外 旗舰模型 综合 智谱 GLM 百川 零一万物 Cohere`
]
```

**B. 加 OpenRouter 候选池拉取** (fetchRankingInternal 内, search 之前, 并行):

```ts
const openRouterCandidatesPromise = (async (): Promise<string[]> => {
  try {
    const orRecords = await fetchOpenRouterPricing(traceId)
    const filtered = orRecords
      .filter((r) => !isOldModel(r.model))                    // 复用 v1.1.9 OLD_MODEL_PATTERNS
      .filter((r) => {
        const v = r.vendor.toLowerCase()
        return isDomestic(v) || OVERSEAS_WHITELIST.has(v)     // 新增 OVERSEAS_WHITELIST
      })
    // 按 vendor 取最贵那条 (旗舰候选), 收集 "vendor/model" 字符串
    const byVendor = new Map<string, PricingRecord>()
    for (const r of filtered) {
      const v = r.vendor.toLowerCase()
      const prev = byVendor.get(v)
      if (!prev || (r.outputPrice ?? 0) > (prev.outputPrice ?? 0)) byVendor.set(v, r)
    }
    return [...byVendor.values()].map((r) => `${r.vendor}/${r.model}`)
  } catch {
    return []  // safe fallback: 空候选池, LLM 仍可凭搜索结果生成
  }
})()
```

**C. RANKING_USER_TEMPLATE 注入候选池**:

```
OpenRouter 真实模型候选池 (必选优先, ${candidates.length} 个):
${candidates.map(c => `- ${c}`).join('\n')}

约束:
- **严格 10 个对象: 7 个中国模型 + 3 个海外模型**
- **优先从 OpenRouter 候选池选模型, 候选池外模型需搜索结果明确证实 2026 年新发布**
```

**D. 新增 `OVERSEAS_WHITELIST` 常量** (避免 OpenRouter 100+ 模型全塞 LLM):

```ts
const OVERSEAS_WHITELIST = new Set(['openai', 'anthropic', 'google', 'meta', 'mistral', 'cohere'])
```

### 3.2 pricing 改 10:3 + 只旗舰

**A. 新增常量** (不动 ranking 的 DOMESTIC_RATIO/OVERSEAS_RATIO):

```ts
export const PRICING_DOMESTIC_TOP = 10   // v1.1.10: pricing 国内 top 10
export const PRICING_OVERSEAS_TOP = 3    // v1.1.10: pricing 海外 top 3
```

**B. 改 `filterFlagshipAndValuePerVendor` -> `filterFlagshipPerVendor`** (砍 value 分支):

```ts
function filterFlagshipPerVendor(records: PricingRecord[]): PricingRecord[] {
  const byVendor = new Map<string, PricingRecord[]>()
  for (const r of records) {
    const v = r.vendor.toLowerCase().trim()
    if (!v) continue
    if (!byVendor.has(v)) byVendor.set(v, [])
    byVendor.get(v)!.push(r)
  }
  const out: PricingRecord[] = []
  for (const [, group] of byVendor) {
    if (group.length <= 1) {
      out.push(...group)  // Q3: ≤1 全保留
      continue
    }
    // 旗舰: 优先匹配 FLAGSHIP_PATTERNS 的最贵; 无匹配取全组最贵 (Q2: 最贵 fallback)
    const flagshipMatches = group.filter((r) => isFlagship(r.model))
    const picked = pickMostExpensive(flagshipMatches.length > 0 ? flagshipMatches : group)
    if (picked) out.push(picked)
  }
  return out
}
```

**C. 新增 `enforcePricingRatio`** (仿 enforceDomesticOverseasRatio):

```ts
function enforcePricingRatio(records: PricingRecord[]): PricingRecord[] {
  const withScore = records.map((r) => ({
    r,
    score: (r.inputPrice ?? 0) + (r.outputPrice ?? 0)
  }))
  const domestic = withScore.filter((x) => isDomestic(x.r.vendor)).sort((a, b) => b.score - a.score)
  const overseas = withScore.filter((x) => !isDomestic(x.r.vendor)).sort((a, b) => b.score - a.score)
  const picked = [
    ...domestic.slice(0, PRICING_DOMESTIC_TOP),
    ...overseas.slice(0, PRICING_OVERSEAS_TOP)
  ]
  return picked.map((x) => x.r)
}
```

**D. `getLlmPricing` 主流程加 enforcePricingRatio** (filterFlagshipPerVendor 之后):

```ts
const flagshipFiltered = filterFlagshipPerVendor(merged)  // 每 vendor 1 旗舰
const filtered = enforcePricingRatio(flagshipFiltered)     // 国内 10 + 海外 3
return filtered
```

**E. 改 PRICING prompt** (加 "每 vendor 只 1 旗舰" 约束, 砍 "性价比"):

- PRICING_USER_TEMPLATE: "**每 vendor 只 1 个旗舰模型 (max/pro/opus/large/ultra/plus 等 OR 最新版本号如 glm-5.2/deepseek-v4/kimi-k2), 不要列性价比 (mini/flash/lite/haiku) 或小版本变体**"
- PRICING_SYSTEM: "每厂商只 1 个旗舰模型: 旗舰 = max/pro/opus/large/ultra/plus 等 OR 最新版本号; 不要列性价比 (mini/flash/lite/haiku) 或小版本变体"

**F. 删 dead code**: `VALUE_PATTERNS` / `isValueModel` / `pickCheapest` (砍 value 分支后不再需要).

**G. 改 `__test` re-export**: 删 4 个 (filterFlagshipAndValuePerVendor/VALUE_PATTERNS/isValueModel/pickCheapest), 加 5 个 (filterFlagshipPerVendor/enforcePricingRatio/PRICING_DOMESTIC_TOP/PRICING_OVERSEAS_TOP/OVERSEAS_WHITELIST).

---

## 4. 关键设计决策

### 4.1 为什么 ranking 要加 OpenRouter 候选池 (Q4: A+B 双路合并)

v1.1.9 的 ranking 只靠 3 个 search query + LLM 推断. 实测问题:
- 3 个 query 漏 GLM/智谱关键词 -> LLM 凭旧印象返 glm-4 或直接漏掉 GLM
- LLM 不知道 OpenRouter 上真实存在哪些模型 -> 可能返已经下线的模型

A+B 双路合并:
- A: 修 search query 加 GLM/智谱/百川/零一万物/Cohere (解决搜索盲区)
- B: 拉 OpenRouter 真实模型清单作候选池注入 prompt (解决 LLM 凭印象问题)

候选池按 vendor 取最贵 (旗舰候选), 过滤老模型 + 只保留国内 vendor + OVERSEAS_WHITELIST 6 个海外厂商, 避免把 OpenRouter 100+ 模型全塞 prompt.

### 4.2 为什么 pricing 改 10:3 而 ranking 保持 7:3 (Q1)

用户原话 "只保留国外的 top3 和国内的 top10" 只针对 "LLM 价格市场 (实时抓取)", 即 pricing. ranking 用户没提比例问题, 保持 v1.1.9 的 7:3.

### 4.3 为什么 filterFlagshipPerVendor 不强制每 vendor 都有 1 模型 (Q3)

用户说 "只抓取旗舰模型", 但如果某 vendor 只有 1 个模型 (e.g. FALLBACK_PRICING 每 vendor 1 模型), 强制过滤会丢 vendor. Q3 工程决策: vendor ≤ 1 全保留, vendor > 1 才触发旗舰选择.

### 4.4 为什么旗舰用 regex pattern + 最贵 fallback (Q2)

FLAGSHIP_PATTERNS (max/pro/opus/ultra/plus/premium/large/big/flagship/top/seed/pangu) 能匹配大部分旗舰, 但漏匹配 glm-5.2/deepseek-v4/kimi-k2 (无英文后缀). Q2 决策: pattern 漏匹配时取 vendor 组最贵 (pickMostExpensive), 保证不丢数据.

### 4.5 为什么 enforcePricingRatio 按 inputPrice+outputPrice 而不是某一项

pricing 表两个价格都重要, 按总和排序最公平. 也可以按 outputPrice 单维 (output 通常比 input 贵), 但会偏科. 总和综合定价最接近用户 "Top N" 语义.

---

## 5. 关键复用点 (避免重复造轮子)

| 复用 | 来源 | 用途 |
|---|---|---|
| `fetchOpenRouterPricing` | `sources-pricing-openrouter.ts` L138 | ranking 候选池拉取 |
| `isOldModel` / `OLD_MODEL_PATTERNS` | sources-ranking-llm.ts (v1.1.9 module scope) | OpenRouter 候选池过滤老模型 |
| `isDomestic` / `DOMESTIC_VENDORS` | sources-ranking-llm.ts (v1.1.9) | pricing ratio enforce 国籍判断 |
| `isFlagship` / `FLAGSHIP_PATTERNS` | sources-ranking-llm.ts (v1.1.9) | filterFlagshipPerVendor 旗舰识别 |
| `pickMostExpensive` | sources-ranking-llm.ts (v1.1.9) | 旗舰 fallback 取最贵 |
| `enforceDomesticOverseasRatio` 模板 | sources-ranking-llm.ts (v1.1.9) | enforcePricingRatio 仿写 |
| `currentMonthLabels` | sources-ranking-llm.ts (v1.1.8) | search query 月份动态化 |
| `parseJSON` / `chatWithRetry` / `arkProvider.search` | 已有 | ranking/pricing LLM 调用 |

---

## 6. 验证方式

### 6.1 单测 (用户跑)

```bash
cd G:\ai-hub-project\ai-hub
npm test                    # 期望 v1.1.9: 767 -> v1.1.10: ~775 (+8 新 case)
npm run typecheck           # vue-tsc --noEmit 无错
npm run lint                # 0 error
```

预期断言:
- `filterFlagshipPerVendor` 5 case 全过 (vendor>1 时只 1 旗舰)
- `enforcePricingRatio` 4 case 全过 (10:3 比例)
- ranking OpenRouter 候选池 2 case 全过 (含 fallback)
- 既有 enforceDomesticOverseasRatio 5 case 不破坏 (ranking 仍 7:3)
- 既有 getLlmPricing OpenRouter merge case 改 5->1 断言

### 6.2 浏览器手动验证 (用户跑)

```bash
npm run dev
# 访问 http://localhost:5173/infra?debug=*
# 1. 点 "刷新价格" 按钮 -> PricingBoard 应 13 行 (国内 10 + 海外 3), 每 vendor 1 旗舰
# 2. 点 "刷新排名" 按钮 -> ranking 必含 glm-5.2 (或最新 GLM)
# 3. console log: "ranking: OpenRouter candidates" 不为空
```

### 6.3 质量指标 (用户人工评估 1-3 天)

| 指标 | v1.1.9 基线 | v1.1.10 目标 |
|---|---|---|
| ranking 含 glm-5.2 (或最新 GLM) | ❌ 不含 | ✅ 必含 |
| pricing 表行数 | ~20+ (vendor ≤ 2 模型) | 13 (10 国内 + 3 海外) |
| pricing 含 mini/flash/lite 性价比 | ✅ 有 | ❌ 无 (只旗舰) |
| ranking 候选池含 OpenRouter 真实模型 | ❌ 无 | ✅ 注入 prompt |

---

## 7. 风险 (3 项)

| # | 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|---|
| R1 | OpenRouter API 拉不到 (网络/rate limit) | 中 | 中 | try-catch safe fallback, 候选池为空, LLM 仍能凭搜索结果生成 |
| R2 | glm-5.2 在 OpenRouter 定价非最贵 (e.g. 比 glm-4-air 便宜) 被最贵 fallback 误选 | 低 | 低 | OpenRouter 实际数据中 glm-5.2 通常定价最高; 即便误选, pricing 表仍有 GLM vendor 出现 (不消失); ranking 不走 FLAGSHIP_PATTERNS 不受影响 |
| R3 | OpenRouter 候选池 50+ 模型注入 prompt, token 增大 | 中 | 低 | 按 vendor 去重 (每 vendor 1 条), 最多 ~20 个候选, 注入 prompt 约 +200 token, 不超 maxTokens=6000 |

---

## 8. 不在本次范围 (推后)

- OpenRouter 候选池缓存 (当前每次 fetch 都拉, 24h interval 已足够低频)
- ranking 改真实 benchmark 数据源 (session 2026-07-21 §1.4 已确认无 JSON API, 需 scraper, 工期 1-2 天)
- pricing 比例 UI 可配置化 (用户没要求, 13 条硬编码)
- v1.1.9 filterFlagshipAndValuePerVendor 函数名兼容 (直接重命名, 测试同步改, 不留 @deprecated)

---

## 9. 关联文档

- 上一版: `docs/proposals/2026-07-21-infra-ranking-v5.md` (v1.1.8 + v1.1.9, superseded by v6)
- 圣经 v1.2 §L (索引表): 本提案走 §10.11 L2 模块内扩展
- PRD v1.5 §10.11 接口变更协议 / §10.17 八问自检
- M2c handoff §2 接口 + §4.9 已知坑 + §6 修改记录
- M7 handoff §4.3 PricingBoard 已知坑 (UI 无 top-N, lib 截断后 UI 自然短)
