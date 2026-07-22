# v1.1.11 + v1.1.12 Infra Ranking/Pricing 优化 - 加权评分 + 非旗舰黑名单 + 搜索信号

- status: accepted (用户 2026-07-22 拍板, 当日两轮迭代)
- decided_by: Owner
- supersedes: docs/proposals/2026-07-21-infra-ranking-v6.md (v1.1.10 上线次日部分推翻)
- related:
  - `docs/proposals/2026-07-21-infra-ranking-v6.md` (v1.1.10 基础, 本提案推翻其 "按价格选旗舰" 决策)
  - `docs/proposals/2026-07-21-infra-ranking-v5.md` (v1.1.8 + v1.1.9)
  - `docs/proposals/2026-07-21-intelligence-pipeline-v2.md` (并行提案, 不冲突)
  - PRD v1.5 §4.1 §8.3 §10.11

---

## 0. TL;DR (3 句话)

**问题**: v1.1.10 上线次日, 用户 2026-07-22 提两轮反馈: (1) ranking 综合排名不合理 - kimi-k3 和 glm-5.2 多项低于 deepseek 和 hunyuan-3, 简单平均让 speed/tool 稀释核心能力分; (2) pricing 旗舰识别错误 - Anthropic 选了 claude-opus-4.7-fast (fast 非旗舰), OpenAI 选了 o1-pro (2024 老模型), Kimi 选了 kimi-k2 (应 k3), Tencent 选了 hunyuan-t1 (应 turbo).

**方案**: v1.1.11 做加权评分 (coding/agent/reasoning 占 70%) + 非旗舰黑名单 (mini/flash/lite/haiku/fast 等) + 版本号选旗舰 (pickLatestVersion 替代 pickMostExpensive) + 海外厂商优先级 (OVERSEAS_PRIORITY). v1.1.12 加搜索信号提取 (extractLatestModelsFromSearch) + prompt 注入 "新模型权重高" + filterFlagshipPerVendor 优先选搜索证实的最新模型 + OLD_MODEL_PATTERNS 加 o1 + NON_FLAGSHIP_PATTERNS 加 fast/quick/instant 砍 turbo.

**代价**: 0 新文件 + 1 代码文件修改 (sources-ranking-llm.ts) + 1 测试文件 (sources-ranking-llm.test.ts: +12 case). 测试总数 775 -> 800.

---

## 1. v1.1.11 决策摘要 (第一轮反馈)

### 1.1 用户原话

> "综合排名依然有问题, kimi-k3 和 gml 5.2 多项低于 deepseek 和 hy3, 这是不合理的"
> "LLM 价格市场的 Anthropic 旗舰居然是 claude-opus-4.7-fast, OpenAI 居然是 o1-pro, kimi 抓取的也是 kimi-k2"

### 1.2 4 个决策

| # | 子决策 | 实施 | v1.1.10 旧值 |
|---|---|---|---|
| Q1 | ranking 综合排名 | **加权平均** (coding/agent/reasoning 占 70%, speed/tool 各 2.5%), 简单平均让 speed/tool 稀释核心能力分 | 简单平均 (8 维各 12.5%) |
| Q2 | 非旗舰识别 | **黑名单过滤** (NON_FLAGSHIP_PATTERNS: mini/flash/lite/haiku/nano/air/swift/light/edge/distill/preview/beta), 先过滤再选旗舰 | 无黑名单, 仅 FLAGSHIP_PATTERNS 正面匹配 |
| Q3 | 旗舰选择策略 | **pickLatestVersion** (按版本号降序, e.g. kimi-k3 > kimi-k2, minimax-M3 > m1) | pickMostExpensive (按价格降序, 老但贵的 o1-pro $600 被误选) |
| Q4 | 海外 top 3 选择 | **OVERSEAS_PRIORITY** (openai > anthropic > google > meta > mistral > cohere, 每厂商取最高分那条) | 按 inputPrice+outputPrice 降序 (cohere $12.5 被选, google $2.92 被砍) |

### 1.3 v1.1.11 实施

| 改动点 | 实施 |
|---|---|
| `RANKING_WEIGHTS` 常量 | 新增: coding 0.25 / agent 0.25 / reasoning 0.20 / math 0.10 / multimodal 0.10 / general 0.05 / speed 0.025 / tool 0.025 (和 = 1.0, 核心 70%) |
| `computeWeightedScore(scores)` | 新增: 按 RANKING_WEIGHTS 加权, lib + UI 共用 (RankingList.vue import) |
| `enforceDomesticOverseasRatio` | 简单平均 -> `computeWeightedScore`, kimi-k3 (coding/agent=10, speed=5) 加权 9.0 > deepseek-fast (coding=7, speed=10) 加权 7.15 |
| `NON_FLAGSHIP_PATTERNS` | 新增黑名单: mini/flash/lite/haiku/nano/small/air/swift/light/edge/distill/preview/beta |
| `isNonFlagship(model)` | 新增 helper, 大小写不敏感 |
| `filterFlagshipPerVendor` | 加黑名单先过滤: `candidates = group.filter(r => !isNonFlagship(r.model))`, candidates 空 -> fallback 保留原组 (不丢 vendor) |
| `extractVersionNumber(model)` | 新增: 从 model 名提取最大版本号 (e.g. "deepseek-v4" -> 4, "glm-5.2" -> 5.2, "minimax-M3" -> 3, "command-r-plus" -> 0) |
| `pickLatestVersion(records)` | 新增: 按 extractVersionNumber 降序选最新版本 (替代 pickMostExpensive) |
| `filterFlagshipPerVendor` 旗舰选择 | flagshipMatches 用 pickLatestVersion (非 pickMostExpensive); 无 flagship pattern 也走 pickLatestVersion |
| `OVERSEAS_PRIORITY` 常量 | 新增: ['openai', 'anthropic', 'google', 'meta', 'mistral', 'cohere'] 优先级顺序 |
| `enforcePricingRatio` 海外 top 3 | 按 OVERSEAS_PRIORITY 顺序, 每厂商取价格最高那条, 砍剩余 (不再按总价降序) |
| `__test` re-export | 加 6 个: isNonFlagship, NON_FLAGSHIP_PATTERNS, RANKING_WEIGHTS, computeWeightedScore, pickLatestVersion, extractVersionNumber, OVERSEAS_PRIORITY |
| RankingList.vue | overallRanking 用 `computeWeightedScore` (import from lib), 不再简单平均 |

### 1.4 v1.1.11 测试新增

- `isNonFlagship (v1.1.11)`: 3 case (mini/flash 等 -> true; 旗舰 -> false; 大小写不敏感)
- `filterFlagshipPerVendor 黑名单过滤 (v1.1.11)`: 5 case (vendor 5 模型含 mini -> 选 pro; 全是非旗舰 -> fallback; m1 vs M3 -> M3; k2 vs k3 -> k3; mini 价格更高仍选 pro)
- `enforceDomesticOverseasRatio 加权平均 (v1.1.11)`: 3 case (RANKING_WEIGHTS 和=1.0; kimi-k3 加权 9.0 > deepseek-fast 7.15; 8 维同分排序不变)
- `extractVersionNumber + pickLatestVersion (v1.1.11)`: 4 case (版本号提取; m1 vs M3 -> M3; k2 vs k3 -> k3; 空数组 -> undefined)

---

## 2. v1.1.12 决策摘要 (第二轮反馈)

### 2.1 用户原话

> "我建议再加一点, 结合搜索判断最新模型打分, 新的模型权重要高一点, 问题2也加下搜索权重"

### 2.2 2 个决策 (AskUserQuestion 拍板)

| # | 子决策 | 拍板 | 备选 |
|---|---|---|---|
| Q1 | 搜索信号提取方式 | **提取模型名列表** (regex 从 snippet 提取 vendor 前缀+版本号的模型名, 注入 prompt) | 全文注入 (token 大, 噪音多) |
| Q2 | 新模型权重实现 | **prompt 层面引导** ("搜索证实的 2026 最新发布模型, 核心维度权重更高, 建议不低于 8 分") | 代码层面加分 (机械加分, 不基于真实能力) |

### 2.3 v1.1.12 实施

| 改动点 | 实施 |
|---|---|
| `MODEL_NAME_PATTERN` regex | 新增: `\b(kimi\|glm\|deepseek\|qwen\|claude\|gpt\|gemini\|llama\|mistral\|doubao\|minimax\|ernie\|spark\|hunyuan\|pangu\|command-r)[\w.-]*\d[\w.-]*` (匹配 vendor 前缀 + 至少含一个数字) |
| `extractLatestModelsFromSearch(results, year)` | 新增: 遍历搜索结果, snippet 含当年年份 / "最新" / "新发布" / "new release" 时 regex 提取模型名, 返回 Set<string> (小写) |
| `RANKING_SYSTEM` prompt | 加 "搜索证实的 ${m.year} 年最新发布模型, 核心维度 (coding/agent/reasoning) 评估时权重更高, 建议不低于 8 分, 但仍需基于真实能力评估, 不要机械加分" |
| `RANKING_USER_TEMPLATE` | 签名加 `latestModels: string[]`, 注入 "搜索证实最新发布模型" 段 (核心维度权重更高) |
| `PRICING_USER_TEMPLATE` | 签名加 `latestModels: string[]`, 注入 "搜索证实最新发布模型" 段 (优先列为该厂商旗舰) |
| `PRICING_SYSTEM` | 加 "优先选搜索证实的当年最新发布模型作为该厂商旗舰" |
| `fetchRankingInternal` | 加 `const latestModels = extractLatestModelsFromSearch(allResults, m.year)` + 传 `[...latestModels]` 给 RANKING_USER_TEMPLATE |
| `fetchPricingInternal` | 返回类型改 `Promise<{ records: PricingRecord[]; latestModels: Set<string> }>`, 加 extractLatestModelsFromSearch + 传给 PRICING_USER_TEMPLATE |
| `getLlmPricing` | 解构 `{ records, latestModels }` from fetchPricingInternal, 传 latestModels 给 `filterFlagshipPerVendor(merged, latestModels)` |
| `filterFlagshipPerVendor` | 加 `latestModels?: Set<string>` 参数, 优先选 latestModels 里的模型 (pickLatestVersion), 其次 FLAGSHIP_PATTERNS, 最后全组 pickLatestVersion |
| `OLD_MODEL_PATTERNS` | 加 `/\bo1\b/i` (o1/o1-pro/o1-mini, 2024 老 reasoning 模型, 价格极高但非当前旗舰) |
| `NON_FLAGSHIP_PATTERNS` | 加 fast/quick/instant (claude-opus-4.7-fast 不是旗舰); **砍 turbo** (turbo 是 Tencent hunyuan-turbo 旗舰) |
| `FALLBACK_PRICING` | kimi-k2 -> kimi-k3; hunyuan-t1 -> hunyuan-turbo |
| `__test` re-export | 加 2 个: extractLatestModelsFromSearch, MODEL_NAME_PATTERN |

### 2.4 v1.1.12 测试新增

- `isOldModel o1 系列 (v1.1.12)`: 2 case (o1/o1-pro/o1-mini -> true; o3 -> false)
- `extractLatestModelsFromSearch (v1.1.12)`: 4 case (含年份提取; 不含年份不提取; "最新"/"新发布"提取; 未知 vendor 不提取)
- `filterFlagshipPerVendor + latestModels (v1.1.12)`: 4 case (latestModels 含 kimi-k3 -> 选 k3; 含 gpt-5.6 -> 选 gpt-5.6 非 pro; 空 latestModels -> fallback; latestModels 不在 vendor 组 -> 不影响)
- `getLlmPricing 搜索信号集成 (v1.1.12)`: 1 case (搜索 "2026 kimi-k3" -> pricing 选 k3 不选 k2)
- `isNonFlagship` turbo 改 false: 1 case (turbo 是 hunyuan-turbo 旗舰)

---

## 3. 推翻的 v1.1.10 决策

| # | v1.1.10 决策 | v1.1.11/12 推翻原因 |
|---|---|---|
| 1 | 旗舰按价格选 (pickMostExpensive) | o1-pro $600 被误选为 OpenAI 旗舰 (2024 老模型但价格最高). v1.1.11 改 pickLatestVersion (按版本号选最新) |
| 2 | 海外 top 3 按价格降序 | cohere $12.5 被选, google $2.92 被砍. v1.1.11 改 OVERSEAS_PRIORITY (openai/anthropic/google 优先) |
| 3 | 8 维简单平均排综合排名 | speed/tool 稀释核心能力分, kimi-k3 (coding/agent=10, speed=5) 被 deepseek-fast (coding=7, speed=10) 超过. v1.1.11 改加权平均 (核心 70%) |
| 4 | 无非旗舰黑名单 | claude-opus-4.7-fast (fast 非旗舰) 被选为 Anthropic 旗舰. v1.1.11 加 NON_FLAGSHIP_PATTERNS 黑名单 |
| 5 | pricing 不结合搜索 | kimi-k2 被选 (应 k3), LLM 凭旧印象选老版本. v1.1.12 加 extractLatestModelsFromSearch + filterFlagshipPerVendor 优先选搜索证实的最新模型 |

---

## 4. 关键设计决策

### 4.1 为什么加权平均而非简单平均 (v1.1.11 Q1)

用户反馈 "kimi-k3 多项低于 deepseek" 的根因: kimi-k3 coding/agent/reasoning=10 但 speed=5, 简单平均 (10+10+10+7+7+7+5+5)/8=7.625 被 speed 拉低. 而 deepseek-fast coding=7 但 speed=10, 简单平均 7.75 反而更高. 加权平均让 coding/agent/reasoning 占 70%, kimi-k3 加权 9.0 > deepseek-fast 7.15, 符合用户预期.

### 4.2 为什么用黑名单而非白名单识别非旗舰 (v1.1.11 Q2)

白名单 (FLAGSHIP_PATTERNS: max/pro/opus 等) 漏匹配 glm-5.2/deepseek-v4/kimi-k3 (无英文后缀). 黑名单 (NON_FLAGSHIP_PATTERNS: mini/flash/lite 等) 反向过滤, 漏匹配时走 pickLatestVersion fallback, 不丢数据. 两者配合: 先黑名单过滤, 再从候选里选旗舰.

### 4.3 为什么 pickLatestVersion 替代 pickMostExpensive (v1.1.11 Q3)

pickMostExpensive 的问题: o1-pro $600 > gpt-5.6 $15, 老模型因价格高被误选. pickLatestVersion 按版本号选最新: kimi-k3 (version 3) > kimi-k2 (version 2), minimax-M3 (version 3) > m1 (version 1), 符合 "旗舰 = 最新版本" 语义.

### 4.4 为什么 OVERSEAS_PRIORITY 按厂商优先级而非价格 (v1.1.11 Q4)

按价格降序的问题: cohere command-r-plus $12.5 > google gemini-3-pro $2.92, cohere 被选 google 被砍. 但用户期望三大厂 (openai/anthropic/google) 优先. OVERSEAS_PRIORITY 按厂商知名度排序, 每厂商取最高分那条, 保证三大厂必入选.

### 4.5 为什么搜索信号用 regex 提取而非全文注入 (v1.1.12 Q1)

全文注入 40 条搜索结果到 prompt, token 噪音大, LLM 难以聚焦. regex 提取模型名 (vendor 前缀 + 版本号), 精准注入 ~10-20 个候选模型名, LLM 一眼看到 "kimi-k3 是 2026 最新", 直接给高分. 提取规则: snippet 含当年年份 / "最新" / "新发布" / "new release" 才提取, 避免老文章的模型名混入.

### 4.6 为什么新模型权重用 prompt 引导而非代码加分 (v1.1.12 Q2)

代码机械加分 (e.g. latestModels 里的模型 +2 分) 不基于真实能力, 可能让弱模型被拔高. prompt 引导 "建议不低于 8 分, 但仍需基于真实能力评估, 不要机械加分" 让 LLM 据搜索证据决策, 既有权重倾斜又不失真实性.

### 4.7 为什么 turbo 从 NON_FLAGSHIP_PATTERNS 移除 (v1.1.12)

v1.1.11 把 turbo 列入非旗舰黑名单 (deepseek-turbo 等). 但 Tencent 旗舰是 hunyuan-turbo (turbo 是旗舰后缀). 砍 turbo 后 hunyuan-turbo 不被误过滤. deepseek-turbo (如果存在) 也不被过滤, 但 pickLatestVersion 会选 deepseek-v4 (version 4 > turbo 无版本号).

### 4.8 为什么 OLD_MODEL_PATTERNS 加 o1 (v1.1.12)

o1/o1-pro/o1-mini 是 2024 年发布的 reasoning 模型, 2026 年已被 o3/gpt-5.6 取代. 但 o1-pro 定价 $600 (input) / $2400 (output), 价格极高, pickMostExpensive (v1.1.10) 会误选. v1.1.11 改 pickLatestVersion 后 o1-pro 仍可能被选 (version 1, 但 "o1" 没有版本号可比). v1.1.12 直接 hard-filter: `/\bo1\b/i` 匹配 o1/o1-pro/o1-mini, 从候选池剔除.

---

## 5. 验证结果

```
typecheck: clean (vue-tsc --noEmit + vite build 无错)
lint:      0 error
tests:     800 passed (73 files)  [v1.1.10: 775 -> v1.1.11: ~789 -> v1.1.12: 800]
```

测试覆盖 (sources-ranking-llm.test.ts: 63 case):
- constants: 4 case (EXPECTED_RANKING_COUNT/DOMESTIC_RATIO/PRICING_DOMESTIC_TOP/DAILY_LLM_CALL_LIMIT)
- getLlmRanking: 3 case (happy path/quota/fetch error)
- getLlmCampaigns: 5 case (happy path/group 非法/deadline/link/空数组)
- getLlmPricing: 6 case (happy path/filter/单价格/fallback/老模型/OpenRouter merge)
- enforceDomesticOverseasRatio: 5 case (7:3/国内不足/海外不足/isDomestic 国内/isDomestic 海外)
- filterFlagshipPerVendor: 5 case (5 模型选 pro/1 模型全保留/2 模型无 pattern/4 模型无 pattern/多 vendor 独立)
- enforcePricingRatio: 4 case (15+9 -> 10+3/国内不足/海外不足/空数组)
- ranking OpenRouter 候选池: 2 case (注入候选池/抛错 fallback)
- isNonFlagship: 4 case (mini 等 -> true; turbo -> false; 旗舰 -> false; 大小写不敏感)
- filterFlagshipPerVendor 黑名单: 5 case (含 mini 选 pro/全是非旗舰 fallback/m1 vs M3/k2 vs k3/mini 更贵仍选 pro)
- enforceDomesticOverseasRatio 加权: 3 case (权重和=1.0/kimi-k3 > deepseek-fast/同分不变)
- extractVersionNumber + pickLatestVersion: 4 case (提取/m1 vs M3/k2 vs k3/空数组)
- isOldModel o1: 2 case (o1 -> true; o3 -> false)
- extractLatestModelsFromSearch: 4 case (含年份/不含年份/"最新"/未知 vendor)
- filterFlagshipPerVendor + latestModels: 4 case (k3 优先/gpt-5.6 优先 pro/空 fallback/不在组不影响)
- getLlmPricing 搜索信号: 1 case (搜索 kimi-k3 -> pricing 选 k3)
- OpenRouter 集成: 1 case (5 模型 -> 1 旗舰)

---

## 6. 风险 (3 项)

| # | 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|---|
| R1 | 搜索结果不含当年年份/"最新", latestModels 为空 | 中 | 低 | fallback 走 pickLatestVersion, 仍按版本号选最新, 不丢数据 |
| R2 | regex 提取到老模型名 (e.g. 搜索 "2026 年回顾 gpt-4") | 低 | 低 | OLD_MODEL_PATTERNS hard-filter 兜底, 提取后仍走 isOldModel 过滤 |
| R3 | LLM 不听 prompt 引导, 仍给老模型高分 | 中 | 中 | 双保险: prompt 引导 + filterFlagshipPerVendor 代码层强制选 latestModels 里的模型 |

---

## 7. 不在本次范围 (推后)

- ranking 改真实 benchmark 数据源 (session 2026-07-21 §1.4 已确认无 JSON API, 需 scraper)
- pricing 比例 UI 可配置化 (用户没要求, 13 条硬编码)
- extractLatestModelsFromSearch 支持更多 vendor 前缀 (e.g. baichuan/yi/step, 当前只覆盖 16 个主流 vendor)
- RANKING_WEIGHTS UI 可配置 (用户没要求, 硬编码 70%/10%/5%/2.5%)

---

## 8. 关联文档

- 上一版: `docs/proposals/2026-07-21-infra-ranking-v6.md` (v1.1.10, superseded by v7)
- 圣经 v1.2 §L (索引表): 本提案走 §10.11 L2 模块内扩展
- PRD v1.5 §10.11 接口变更协议 / §10.17 八问自检
- M2c handoff §2 接口 + §4 已知坑 + §6 修改记录
- M7 handoff RankingList.vue 用 computeWeightedScore (v1.1.11)
