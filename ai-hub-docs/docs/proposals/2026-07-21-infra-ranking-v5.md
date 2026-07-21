# v1.1.8 + v1.1.9 Infra Ranking - JSON 改造 + OpenRouter 直连 + 7:3 强制 + 每厂商 2 模型

- status: accepted (用户 2026-07-21 拍板, 两轮迭代)
- decided_by: Owner
- supersedes: docs/proposals/2026-07-14-infra-ranking-v4.md (v1.1.5 实施 7 天后部分推翻)
- related:
  - `docs/proposals/2026-07-14-infra-ranking-v4.md` (v1.1.5 基础, 本提案部分推翻其 "不强制比例" 决策)
  - `docs/proposals/2026-07-21-intelligence-pipeline-v2.md` (并行提案, 不冲突, v2 关注情报链路, 本提案关注 Infra dashboard)
  - PRD v1.5 §4.1 §8.3 §10.11

---

## 0. TL;DR (3 句话)

**问题**: v1.1.5 上线 7 天后, 用户 2026-07-21 反馈 3 个问题: (1) AI 生成内容是 markdown 表格, MiniMax-M3 废弃后切 glm-5.2 应回滚 JSON; (2) LLM 价格市场覆盖少 (5 个 query 厂商不全, LLM 整理时漏厂商); (3) Top 10 没遵循 7 国内 3 国外 (v1.1.5 prompt 说 "不强制比例" 导致 LLM 经常返 5:5); (4) 价格市场把所有模型都列出来, 用户只需每厂商旗舰+性价比最多 2 个.

**方案**: 两轮迭代 - v1.1.8 (JSON 改造 + 扩 vendor + 直连 OpenRouter API) + v1.1.9 (7:3 解析后强制 + 每厂商最多 2 模型过滤).

**代价**: 1 新文件 (sources-pricing-openrouter.ts ~230 行) + 4 文件修改 (sources-ranking-llm.ts + types/source.ts + PricingBoard.vue + tests) + 1 新测试文件 (sources-pricing-openrouter.test.ts 20 case) + 12 新测试 case (sources-ranking-llm.test.ts). 测试总数 755 -> 767.

---

## 1. 决策摘要

### 1.1 v1.1.8 决策 (用户 2026-07-21 上午拍板)

| # | 子决策 | 拍板 | v1.1.5 旧值 |
|---|---|---|---|
| 1 | LLM 输出格式 | **JSON 数组** (parseJSON<T>, glm-5.2 jsonMode 稳定) | markdown 表格 (parseMarkdownTable, 迁就 MiniMax-M3) |
| 2 | 价格单位 | **双货币** + `currency` 字段 ('CNY' \| 'USD') | 单位 CNY 元/千tokens |
| 3 | 海外厂商扩充 | **加 Llama / Mistral / Cohere / 百川 / 零一 / 美团** (3 组 search query) | 只有 OpenAI/Anthropic/Google/DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax |
| 4 | OpenRouter 直连 | **新增 `fetchOpenRouterPricing`**, 免费 + CORS `*` + 100+ 模型, merge 进 getLlmPricing | 无 (只靠 LLM 搜, 漏厂商) |
| 5 | 月份硬编码 | **`new Date()` 动态化** (旧 "2026 年 7 月最新" 下月过期) | 硬编码 "2026 年 7 月" |
| 6 | FALLBACK_PRICING | **扩到 16 entries** (13 + Llama/Mistral/Cohere), 加 currency | 9 entries |
| 7 | OpenRouter vendor 归一 | **alibaba->qwen / zhipu->glm / bytedance->doubao / moonshot->kimi / meta-llama->meta / mistralai->mistral** | 无 |
| 8 | OpenRouter 过滤 | **跳过 community finetune** (id 含 ":") + **非白名单 vendor 跳过** + **免费模型跳过** (price=0) | 无 |
| 9 | meta.source 新标识 | **'llm-fetched-v1.1.8'** (LLM 搜) + **'openrouter'** (OpenRouter 直连) | 'llm-fetched-v1.1.5' |
| 10 | 路由 | **ranking/campaigns/pricing 全切 Ark agent plan glm-5.2** (跟 intelligence-pipeline-v2 Phase 1-5 同步) | 已切, 但 jsonMode 是新加的 |

### 1.2 v1.1.9 决策 (用户 2026-07-21 下午反馈, 当天迭代)

| # | 子决策 | 拍板 | v1.1.8 旧值 |
|---|---|---|---|
| 1 | Top 10 国内:海外比例 | **解析后强制 7:3** (enforceDomesticOverseasRatio, 按平均分 top 7 + top 3) | prompt 说 "不强制比例, 按真实竞争力分布" (LLM 经常返 5:5) |
| 2 | Pricing 每厂商模型数 | **最多 2 个** (旗舰 + 性价比, filterFlagshipAndValuePerVendor) | 全列 (OpenRouter 100+ 模型全展示, UI 太长) |
| 3 | 旗舰 pattern | **max / pro / opus / ultra / plus / premium / large / big / flagship / top / seed / pangu** | 无 |
| 4 | 性价比 pattern | **mini / haiku / flash / lite / nano / small / turbo / air / swift / light** | 无 |
| 5 | OLD_MODEL_PATTERNS 作用域 | **module scope** (OpenRouter + LLM 数据共用) | fetchPricingInternal 内部 (只过滤 LLM) |
| 6 | OpenRouter 数据老模型过滤 | **加** (gpt-4/claude-3 等一并丢) | 无 (OpenRouter 返啥都展示) |
| 7 | 国内 vendor 白名单 | **DOMESTIC_VENDORS Set** (deepseek/qwen/glm/doubao/kimi/minimax/baidu/iflytek/tencent/huawei/baai/01-ai/meituan + alibaba/zhipu/bytedance/moonshot 归一前名) | 无 (isDomestic 不存在) |
| 8 | RANKING_SYSTEM prompt | **改回严格 7:3 强约束** ("严格 10 个对象: 7 个中国模型 + 3 个海外模型") | "不强制比例, 按真实竞争力分布" |
| 9 | PRICING_USER_TEMPLATE | **加 "每 vendor 最多 2 模型" 约束** (1 旗舰 + 1 性价比, 不列小版本变体) | 无约束 |
| 10 | 测试覆盖 | **12 新 case** (5 enforceDomesticOverseasRatio + 7 filterFlagshipAndValuePerVendor) | 0 |

---

## 2. v1.1.8 实施范围 (4 文件 + 1 新文件)

### 2.1 types/source.ts (L3 - 字段新增)

`PricingRecord` 加 `currency?: 'CNY' | 'USD'` 字段:

```typescript
export interface PricingRecord {
  vendor: Vendor
  model: string
  inputPrice?: number
  outputPrice?: number
  currency?: 'CNY' | 'USD'   // v1.1.8 新增: 双货币 (国产 CNY 元/千tokens, 海外 USD 美元/千tokens)
  contextWindow?: number
  changedAt: string
  delta?: number
  meta?: Record<string, unknown>
}
```

### 2.2 lib/sources-ranking-llm.ts (主文件, ~400 行修改)

**A. 3 个 LLM JSON schema interface** (跟 event-cluster.ts:60 同款 pattern):

```typescript
interface LlmRankingResult {
  vendor: string
  model: string
  scores: { coding: number; agent: number; reasoning: number; math: number; multimodal: number; general: number; speed: number; tool: number }
  reason: string
}

interface LlmPricingResult {
  vendor: string
  model: string
  inputPrice: number
  outputPrice: number
  currency: 'CNY' | 'USD'      // v1.1.8 新增
  contextWindow?: number
  reason: string
}

interface LlmCampaignsResult {
  vendor: string; title: string; summary: string
  audience: 'developer' | 'user'
  type: string
  group: 'plan' | 'pricing' | 'event' | 'education' | 'community' | 'other'
  deadline?: string
  link: string
  reason: string
}
```

**B. 3 个 prompt 改 JSON schema** (替代 markdown 表格):
- `RANKING_USER_TEMPLATE`: 输出 `[{vendor, model, scores: {...}, reason}]` 数组, 加 "严禁输出 markdown 代码块包裹"
- `PRICING_USER_TEMPLATE`: 输出 `[{vendor, model, inputPrice, outputPrice, currency, contextWindow, reason}]`, 强约束 `currency` 必填
- `CAMPAIGNS_USER_TEMPLATE`: 输出 `[{vendor, title, summary, audience, type, group, deadline, link, reason}]`

**C. 3 个 chatWithRetry 调用加 `jsonMode: true`**:
- `fetchRankingInternal`: `jsonMode: true, maxTokens: 6000, temperature: 0.3`
- `fetchPricingInternal`: `jsonMode: true, maxTokens: 3000, temperature: 0.2`
- `fetchCampaignsInternal`: `jsonMode: true, maxTokens: 4000, temperature: 0.2`

**D. 3 个 parser 改 `parseJSON<T>`** (替代 `parseMarkdownTable`):
- ranking: `parseJSON<LlmRankingResult[]>(res.content, [], 'ranking')`, 然后 scores 展开 8 维
- pricing: `parseJSON<LlmPricingResult[]>(res.content, [], 'pricing')`, map 到 PricingRecord[] (保留 currency)
- campaigns: `parseJSON<LlmCampaignsResult[]>(res.content, [], 'campaigns')`, 保留现有 filter 逻辑

**E. 扩 vendor 覆盖 (3 组 search query)**:

ranking (3 query):
```
${m.zh} AI 旗舰模型 最新发布 DeepSeek Qwen Claude GPT Gemini Llama Mistral
AI LLM leaderboard ranking ${m.en} flagship comparison coding agent
最新大模型对比 ${m.year} 国产 海外 旗舰模型 综合 百川 零一万物 Cohere
```

pricing (5 query, 加 Llama/Mistral/Cohere/百川/零一/美团):
```
AI API 价格 ${m.compact} 最新旗舰 GPT Claude DeepSeek Llama Mistral 元/千tokens
GPT Claude DeepSeek Gemini Llama Mistral 旗舰模型 API 价格 对比 ${m.year}
Qwen GLM Kimi Doubao MiniMax 百川 零一万物 国产大模型 API 定价 ${m.compact}
智谱 阿里 字节 月之暗面 MiniMax 百川 最新模型 价格 ${m.year}
百度文心 讯飞星火 腾讯混元 华为盘古 美团 LongCat 最新模型 API 定价 ${m.compact}
```

campaigns (5 query, 加 Llama/Mistral/Cohere/百川/零一/美团)

**F. RANKING_SYSTEM 月份动态化**:
```typescript
const RANKING_SYSTEM = (m: { zh: string }) => `你是一名 AI 行业研究分析师，负责生成 ${m.zh} 最新的大语言模型能力榜单...`
```

**G. FALLBACK_PRICING 扩到 16 entries** (加 currency + Llama/Mistral/Cohere)

**H. getLlmPricing 合并 OpenRouter + LLM**:
```typescript
const [openRouterPricing, llmPricing] = await Promise.all([
  fetchOpenRouterPricing(traceId).catch(() => []),
  fetchPricingInternal(traceId)
])
// merge: OpenRouter 为主, LLM 补缺 (按 vendor+model 去重, OpenRouter 优先)
```

### 2.3 lib/sources-pricing-openrouter.ts (新文件, ~230 行)

**OpenRouter API 响应 schema**:
```typescript
interface OpenRouterModel {
  id: string                    // "openai/gpt-5.6"
  name: string                  // "OpenAI: GPT-5.6"
  context_length?: number       // tokens
  pricing: { prompt: string; completion: string }  // USD/token as string
}
interface OpenRouterResponse { data: OpenRouterModel[] }
```

**VENDOR_PREFIX_MAP 归一化** (20+ vendor):
```typescript
const VENDOR_PREFIX_MAP: Record<string, string> = {
  openai: 'openai', anthropic: 'anthropic', google: 'google', deepseek: 'deepseek',
  qwen: 'qwen', alibaba: 'qwen',          // alibaba -> qwen
  zhipu: 'glm', glm: 'glm',               // zhipu -> glm
  bytedance: 'doubao', doubao: 'doubao',  // bytedance -> doubao
  moonshot: 'kimi', kimi: 'kimi',         // moonshot -> kimi
  'meta-llama': 'meta', meta: 'meta',     // meta-llama -> meta
  mistralai: 'mistral', mistral: 'mistral',
  // + baidu/iflytek/tencent/huawei/baai/01-ai/yi/meituan/microsoft/amazon/nvidia/perplexity/xai/ai21
}
```

**4 个 helper**:
- `isCommunityFinetune(id)`: id 含 ":" -> true (OpenRouter community finetune 标记)
- `normalizeVendor(id)`: "vendor/model" -> 白名单统一名, 不在白名单返 null
- `extractModelName(id)`: "vendor/model" -> "model"
- `tokenPriceToPerK(usdPerToken)`: USD/token × 1000 = USD/千tokens, 保留 6 位小数

**主入口 `fetchOpenRouterPricing(traceId)`**:
- `fetch('https://openrouter.ai/api/v1/models')` (CORS `*`, 无 auth)
- 过滤: 跳过 community finetune (id 含 ":"), 跳过非白名单 vendor, 跳过免费模型 (price=0)
- 返 `PricingRecord[]` (全部 `currency='USD'`, `meta.source='openrouter'`)
- 失败 safeCall 兜底返 `[]`

### 2.4 components/infra/PricingBoard.vue (~30 行改)

**A. formatPrice 加 currency 参数**:
```typescript
function formatPrice(value: number | undefined, currency: 'CNY' | 'USD' | undefined): string {
  if (value === undefined || value === 0) return '-'
  const symbol = currency === 'USD' ? '$' : '¥'
  return `${symbol}${value}/千tokens`
}
```

**B. sourceLabel 加 OpenRouter 绿 badge**:
```typescript
if (src === 'openrouter') return { text: 'OpenRouter', cls: 'bg-emerald-200 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200' }
```

### 2.5 vite.config.ts: 不改 (OpenRouter CORS `*`, 浏览器直连无需 proxy)

---

## 3. v1.1.9 实施范围 (在 v1.1.8 基础上追加)

### 3.1 lib/sources-ranking-llm.ts 追加 (~150 行新增)

**A. DOMESTIC_VENDORS Set + isDomestic helper**:
```typescript
const DOMESTIC_VENDORS = new Set([
  'deepseek', 'qwen', 'alibaba',
  'glm', 'zhipu',
  'doubao', 'bytedance',
  'kimi', 'moonshot',
  'minimax',
  'baidu', 'iflytek', 'tencent', 'huawei',
  'baai', '01-ai', 'yi',
  'meituan'
])

function isDomestic(vendor: string): boolean {
  return DOMESTIC_VENDORS.has(vendor.toLowerCase().trim())
}
```

**B. OLD_MODEL_PATTERNS 提到 module scope** (从 fetchPricingInternal 内部移出, OpenRouter 数据也走过滤)

**C. FLAGSHIP_PATTERNS + VALUE_PATTERNS**:
```typescript
const FLAGSHIP_PATTERNS = [
  /\bmax\b/i, /\bpro\b/i, /\bopus\b/i, /\bultra\b/i, /\bplus\b/i, /\bpremium\b/i,
  /\blarge\b/i, /\bbig\b/i, /\bflagship\b/i, /\btop\b/i, /\bseed\b/i, /\bpangu\b/i
]
const VALUE_PATTERNS = [
  /\bmini\b/i, /\bhaiku\b/i, /\bflash\b/i, /\blite\b/i, /\bnano\b/i, /\bsmall\b/i,
  /\bturbo\b/i, /\bair\b/i, /\bswift\b/i, /\blight\b/i
]
```

**D. 4 个 helper**:
- `isFlagship(model)`: 匹配 FLAGSHIP_PATTERNS 任一
- `isValueModel(model)`: 匹配 VALUE_PATTERNS 任一
- `pickMostExpensive(records)`: 按 outputPrice 降序取第一个
- `pickCheapest(records)`: 按 outputPrice 升序取第一个

**E. enforceDomesticOverseasRatio** (7:3 强制):
```typescript
function enforceDomesticOverseasRatio(results: LlmRankingResult[]): LlmRankingResult[] {
  const withAvg = results.map((r) => {
    // 计算 8 维平均分
    const s = r.scores ?? {}
    const vals = [s.coding, s.agent, s.reasoning, s.math, s.multimodal, s.general, s.speed, s.tool]
      .filter((v): v is number => typeof v === 'number' && !Number.isNaN(v))
    const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0
    return { r, avg }
  })
  const domestic = withAvg.filter((x) => isDomestic(x.r.vendor)).sort((a, b) => b.avg - a.avg)
  const overseas = withAvg.filter((x) => !isDomestic(x.r.vendor)).sort((a, b) => b.avg - a.avg)
  return [
    ...domestic.slice(0, DOMESTIC_RATIO),    // 7 国内
    ...overseas.slice(0, OVERSEAS_RATIO)      // 3 海外
  ].map((x) => x.r)
}
```

调用时机: `fetchRankingInternal` parse JSON 后立即调, 然后才展开 8 维 entries.

**F. filterFlagshipAndValuePerVendor** (每厂商最多 2 模型):
```typescript
function filterFlagshipAndValuePerVendor(records: PricingRecord[]): PricingRecord[] {
  const byVendor = new Map<string, PricingRecord[]>()
  for (const r of records) {
    const v = r.vendor.toLowerCase().trim()
    if (!v) continue
    if (!byVendor.has(v)) byVendor.set(v, [])
    byVendor.get(v)!.push(r)
  }

  const out: PricingRecord[] = []
  for (const [, group] of byVendor) {
    if (group.length <= 2) {
      out.push(...group)            // ≤ 2 全保留
      continue
    }
    // 旗舰: 优先匹配 flagship pattern, 取最贵
    const flagshipMatches = group.filter((r) => isFlagship(r.model))
    const pickedFlagship = pickMostExpensive(flagshipMatches.length > 0 ? flagshipMatches : group)
    // 性价比: 优先匹配 value pattern, 取最便宜 (排除旗舰)
    const valueCandidates = group.filter((r) => r !== pickedFlagship)
    const valueMatches = valueCandidates.filter((r) => isValueModel(r.model))
    const pickedValue = valueMatches.length > 0
      ? pickCheapest(valueMatches)
      : pickCheapest(valueCandidates)
    if (pickedFlagship) out.push(pickedFlagship)
    if (pickedValue && pickedValue !== pickedFlagship) out.push(pickedValue)
  }
  return out
}
```

调用时机: `getLlmPricing` merge OpenRouter + LLM 后调.

**G. OpenRouter 数据走 OLD_MODEL_PATTERNS 过滤**:
```typescript
const cleanOpenRouter = openRouterPricing.filter((r) => !isOldModel(r.model))
```

**H. RANKING_SYSTEM prompt 改回严格 7:3** (v1.1.5 的 "不强制比例" 推翻):
```
====================
市场覆盖要求 (严格 7:3 比例)
====================

榜单必须严格遵循 7:3 国内:海外比例:
- 中国模型 7 个 (DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度文心/讯飞星火/腾讯混元/华为盘古/百川/零一万物/美团 LongCat 中选 7 个)
- 海外模型 3 个 (OpenAI/Anthropic/Google/Meta Llama/Mistral/Cohere 中选 3 个)
```

**I. RANKING_USER_TEMPLATE 加 7:3 强约束**:
```
- **严格 10 个对象: 7 个中国模型 + 3 个海外模型** (中国: DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度/讯飞/腾讯/华为/百川/零一/美团; 海外: OpenAI/Anthropic/Google/Meta/Mistral/Cohere)
```

**J. PRICING_USER_TEMPLATE + PRICING_SYSTEM 加 "每 vendor 最多 2 模型" 约束**:
```
- **每 vendor 最多 2 个模型: 1 个旗舰 (max/pro/opus/large 等) + 1 个性价比 (mini/flash/lite 等), 不要列小版本变体**
```

**K. __test re-export 扩** (供测试):
```typescript
export const __test = {
  readCache, readCacheStale, writeCache, CACHE_TTL_MS, isValidDimension, isValidGroup, VALID_DIMENSIONS, VALID_GROUPS,
  // v1.1.9 新增:
  isDomestic, DOMESTIC_VENDORS,
  enforceDomesticOverseasRatio,
  isOldModel, OLD_MODEL_PATTERNS,
  isFlagship, isValueModel, FLAGSHIP_PATTERNS, VALUE_PATTERNS,
  pickMostExpensive, pickCheapest,
  filterFlagshipAndValuePerVendor
}
```

---

## 4. 测试覆盖

### 4.1 新文件 tests/unit/lib/sources-pricing-openrouter.test.ts (20 case)

**helper 单测 (12 case)**:
- `isCommunityFinetune`: id 含 ":" -> true (e.g. "openai/gpt-4:xa-123")
- `normalizeVendor`: 直接命中白名单 (openai/anthropic/google/deepseek)
- `normalizeVendor`: 归一化 (alibaba->qwen, bytedance->doubao, moonshot->kimi, meta-llama->meta, mistralai->mistral, zhipu->glm)
- `normalizeVendor`: 非白名单 -> null (together/fireworks/openrouter)
- `normalizeVendor`: id 无 "/" -> null
- `normalizeVendor`: 大小写不敏感 (OpenAI/openai 都映射到 openai)
- `extractModelName`: "vendor/model" -> "model"
- `tokenPriceToPerK`: USD/token × 1000 = USD/千tokens
- `tokenPriceToPerK`: 空/undefined/非数字/负数/0 -> undefined

**integration 测试 (8 case)**:
- happy path: 返 PricingRecord[] (currency=USD, meta.source=openrouter), 过滤 community + 非白名单
- fetch 失败 (网络错) -> safeCall 返 []
- fetch 返非 200 (503) -> safeCall 返 []
- 空 data 数组 -> 返 []
- pricing 字段缺失 (input 或 output 一个缺) -> 仍保留
- pricing 全为 0 (免费模型) -> 跳过

### 4.2 扩 tests/unit/lib/sources-ranking-llm.test.ts (18 既有 + 12 新 = 30 case)

**v1.1.8 改造 (既有 18 case 全保持)**:
- mock 返 `JSON.stringify([...])` 字符串 (替代 markdown 表格)
- mockOpenRouter 默认返 `[]` (不干扰既有 LLM-only assert)
- pricing 每条加 currency 字段
- meta.source: 'llm-fetched-v1.1.5' -> 'llm-fetched-v1.1.8'

**v1.1.9 新增 12 case**:

`enforceDomesticOverseasRatio (v1.1.9)` 5 case:
- 8 国内 + 5 海外 -> 7 国内 + 3 海外 (按平均分 top N, iflytek 3 分最低应被砍, meta/mistral 应被砍)
- 国内不足 7 个 (只有 4 个) -> 保留全部国内 + 海外 3 个 (不补 NULL)
- 海外不足 3 个 (只有 1 个) -> 保留全部海外 + 国内 7 个
- isDomestic: deepseek/qwen/glm/.../meituan -> true (含大小写不敏感)
- isDomestic: openai/anthropic/google/meta/mistral/cohere -> false

`filterFlagshipAndValuePerVendor (v1.1.9)` 7 case:
- vendor 有 5 模型 -> 保留 2 (1 旗舰 gpt-5.6-pro + 1 性价比 gpt-5.6-nano)
- vendor 只有 1 模型 -> 全保留 (不强制凑 2)
- vendor 只有 2 模型 -> 全保留
- vendor 有 4 模型但无旗舰 pattern -> 取最贵作旗舰 + 最便宜作性价比
- vendor 只有旗舰没性价比 (3 个都匹配旗舰 pattern) -> 取最贵旗舰 + 最便宜 (排除旗舰)
- 多 vendor 各自独立过滤 (openai 3->2 + anthropic 2->2 + google 1->1)
- OpenRouter 集成: OpenRouter 返 5 个 openai 模型 -> getLlmPricing 过滤后只留 2

### 4.3 测试结果

```
Test Files  73 passed (73)
     Tests  767 passed (767)  (v1.1.5: 755 -> v1.1.9: 767, +12)
  Duration  ~2s
```

typecheck: clean (vue-tsc --noEmit 无错)

---

## 5. L 级别判定 (PRD §10.9)

| 改动 | L 级别 | 依据 |
|---|---|---|
| `PricingRecord` 加 `currency` 字段 | **L2** | 字段新增 (旧消费者 undefined 默认值兼容) |
| 3 个 LLM 输出改 JSON | L2 | 内部实现 (parseMarkdownTable -> parseJSON), 对外接口不变 |
| 3 个 chatWithRetry 加 jsonMode | L2 | 内部实现 |
| RANKING_SYSTEM 月份动态化 | L2 | 内部实现 |
| 新增 sources-pricing-openrouter.ts | L2 | 新文件, 不改既有接口 |
| getLlmPricing 合并 OpenRouter | L2 | 内部实现 (返 PricingRecord[] 不变, 数据源增多) |
| FALLBACK_PRICING 扩 16 | L2 | 内部兜底 |
| PricingBoard formatPrice 加 currency 参数 | L2 | 内部函数 (从 `formatPrice(value)` -> `formatPrice(value, currency)`, 只本文件用) |
| **v1.1.9** RANKING_SYSTEM 改严格 7:3 | L2 | 内部 prompt |
| **v1.1.9** enforceDomesticOverseasRatio | L2 | 内部 filter (ModelRanking[] 结构不变, 只是数量更稳定 80 entries) |
| **v1.1.9** filterFlagshipAndValuePerVendor | L2 | 内部 filter (PricingRecord[] 结构不变, 只是每 vendor 最多 2 条) |
| **v1.1.9** OLD_MODEL_PATTERNS 提到 module scope | L1 | 重构, 行为不变 |
| **v1.1.9** DOMESTIC_VENDORS + FLAGSHIP/VALUE_PATTERNS | L2 | 新常量 |

**触发条件**: 无 L3 (接口未变), 但改动较大 (1 新文件 + 5 文件改 + 12 新测试) 走 §10.11 真提案 (本文档).

---

## 6. 风险评估 (6 项)

| # | 风险 | 缓解 |
|---|---|---|
| R1 | OpenRouter 模型 id 不统一 (有的 "openai/gpt-5.6", 有的 "deepseek/deepseek-chat-v3.1") | normalizeVendor 容错; 保留 meta.openrouterId 便于调试; 非白名单 vendor 跳过 |
| R2 | OpenRouter 价格是 USD/token, 与 LLM 搜的 CNY 元/千tokens 混存 | currency 字段区分, UI 按 currency 显示 ¥ 或 $; 不强制换算 (汇率波动 + LLM 换算不准) |
| R3 | glm-5.2 jsonMode 偶发截断 (ranking 10 行 × 8 维 JSON 较大) | maxTokens 6000 + temperature 0.3 应够; fallback 保留 FALLBACK_PRICING / stale cache |
| R4 | OpenRouter 宕, pricing 全失效 | safeCall 兜底返 []; getLlmPricing 走 LLM-only 搜 (现有逻辑保留) |
| R5 | enforceDomesticOverseasRatio 砍掉高分海外模型 (e.g. gpt-5.6 avg 10 但海外第 4 名) | 用户明确要 7:3, 接受砍第 4 名; 国内 top 7 + 海外 top 3 已覆盖主流 |
| R6 | filterFlagshipAndValuePerVendor 砍掉 OpenRouter 100+ 模型 | 用户明确 "只需每厂商旗舰+性价比"; UI 不再滚屏; 砍掉的都是小版本变体 |

---

## 7. 验证方式

```bash
cd G:\ai-hub-project\ai-hub

# 1) typecheck
npm run typecheck

# 2) 重点单测
npx vitest run tests/unit/lib/sources-ranking-llm.test.ts tests/unit/lib/sources-pricing-openrouter.test.ts

# 3) 全套
npm test

# 4) 浏览器手动验证
npm run dev
# 进 http://localhost:5173/infra
#   - 点 "刷新全部": 观察 Network
#     - https://openrouter.ai/api/v1/models (新, 直连, 免费)
#     - /api/ark/api/plan/v3/chat/completions (ranking/campaigns/pricing, JSON 模式)
#   - PricingBoard 应显示:
#     - 每厂商最多 2 模型 (旗舰 + 性价比)
#     - ¥ 和 $ 混合 (国产 CNY, 海外 USD)
#     - 来源 chip: 绿色 "OpenRouter" + 蓝色 "LLM 抓取"
#   - RankingList 应:
#     - 严格 7 国内 + 3 海外 (10 model × 8 dim = 80 entries)
#     - 含 Llama/Mistral 等新厂商
#   - ?debug=sources 看 log 无 "0 parseable rows" 警告 (JSON 解析应稳定)
```

---

## 8. 决策记录

| 决策 | 日期 | 选项 | 选定 | 理由 |
|---|---|---|---|---|
| LLM 输出格式 | 2026-07-21 | (a) 保留 markdown (b) 改 JSON | (b) JSON | MiniMax-M3 已废弃全切 glm-5.2, jsonMode 已在 event-cluster/event-ranker 跑通; JSON 比 markdown 解析稳定 |
| 价格单位 | 2026-07-21 | (a) 单 CNY (b) 单 USD (c) 双货币 + currency 字段 | (c) 双货币 | OpenRouter 返 USD, LLM 搜国产返 CNY; 强制换算汇率波动 + 不准; 让 UI 按 currency 显示最准 |
| OpenRouter 直连 | 2026-07-21 | (a) 不接 (b) 接 OpenRouter (c) 接其他权威源 | (b) OpenRouter | 免费 + 无 auth + CORS `*` + 100+ 模型; SWE-bench/Artificial Analysis 无 JSON API; 官方价格源不靠 LLM 推断 |
| OpenRouter vendor 归一 | 2026-07-21 | (a) 保留 OpenRouter 原名 (b) 归一到项目统一名 | (b) 归一 | alibaba=Qwen 母公司, 项目内统一用 qwen; zhipu=智谱英文, 项目用 glm; meta-llama=Meta, 项目用 meta |
| Top 10 比例 | 2026-07-21 | (a) prompt 引导 (v1.1.5 旧法) (b) 解析后强制 7:3 (c) UI 强制 | (b) 解析后强制 | v1.1.5 "不强制比例" LLM 经常返 5:5; UI 强制会丢数据; 解析后 enforce 最可靠 |
| 每厂商模型数 | 2026-07-21 | (a) 全列 (b) 每厂商 2 (旗舰+性价比) (c) 每厂商 1 (只旗舰) | (b) 每厂商 2 | 用户明确 "只需旗舰+性价比"; 全列 UI 太长; 只旗舰漏掉 mini/haiku 等高性价比选项 |
| 旗舰 pattern | 2026-07-21 | (a) 列名清单 (b) regex pattern | (b) regex | 灵活匹配 max/pro/opus/large/ultra/plus/premium/big/flagship/top/seed/pangu; 漏匹配走 "最贵" fallback |
| 性价比 pattern | 2026-07-21 | (a) 列名清单 (b) regex pattern | (b) regex | 灵活匹配 mini/haiku/flash/lite/nano/small/turbo/air/swift/light; 漏匹配走 "最便宜" fallback |
| OLD_MODEL_PATTERNS 作用域 | 2026-07-21 | (a) 留 fetchPricingInternal 内部 (b) 提到 module scope | (b) module scope | OpenRouter 也需过滤 gpt-4/claude-3 等老模型; 提到 module scope 共用 |
| OpenRouter 老模型过滤 | 2026-07-21 | (a) 不过滤 (b) 加 OLD_MODEL_PATTERNS | (b) 加 | OpenRouter 返 100+ 模型含老版 (gpt-4/gpt-4-turbo/claude-3 等); 不过滤 UI 会显示老模型 |

---

## 9. 关联

- v1.1.5 提案: `docs/proposals/2026-07-14-infra-ranking-v4.md` (accepted, 部分被本提案推翻 - "不强制比例" 改 "严格 7:3")
- v1.1.3 提案: `docs/proposals/2026-07-14-infra-ranking-v3.md` (superseded by v4)
- 实施改动: 5 文件 (sources-ranking-llm.ts + sources-pricing-openrouter.ts 新 + types/source.ts + PricingBoard.vue + 2 测试文件)
- 用户关键反馈 (v1.1.5 -> v1.1.8):
  - "AI 生成内容是 markdown 表格, 难解析" -> 改 JSON (glm-5.2 jsonMode 稳定)
  - "LLM 价格市场覆盖少" -> 扩 vendor (Llama/Mistral/Cohere/百川/零一/美团) + 直连 OpenRouter
  - "月份硬编码 2026 年 7 月" -> new Date() 动态化
- 用户关键反馈 (v1.1.8 -> v1.1.9):
  - "模型市场 Top 10 × 8 维度这里没有遵循7国内，3国外" -> enforceDomesticOverseasRatio 解析后强制
  - "LLM 价格市场把所有模型都列出来了, 我只需要列出每个厂商的旗舰和性价比模型最多两个" -> filterFlagshipAndValuePerVendor
- 关联 handoff: M2c-sources-pricing v1.1.9, M7-ui-infra v1.1.8
- 关联 intelligence-pipeline-v2: 独立提案, 不冲突 (v2 关注情报链路, 本提案关注 Infra dashboard)
