---
module: M2c
name: L2 LLM 价格监控 + (v1.1.5) ModelRanking 多维评分 + LLM-driven 活动/价格
status: done
completed_at: 2026-07-06
version: 1.1.24
ai_modified_count: 17
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M2c-sources-pricing (LLM 价格监控 + v1.1.5 LLM-driven sources)

> **v1.1.3 大砍** (proposal `2026-07-14-infra-ranking-v3.md` §2.4):
> `sources-ranking-llm.ts` 完全重做: VendorRanking → ModelRanking (per-dim, 10 model × 8 dim = 80 entries), VendorCampaign 加 group 字段 (6 固定 + other), Vendor union → string (动态), 砍 TRACKED_VENDORS 硬编码常量。
> 旧 `sources-pricing-ark.ts` / `sources-pricing-minimax.ts` / `sources-pricing-utils.ts` **不再被生产代码引用** (M7 v1.1.3 删 QuotaCard / PricingCard / PricingTimeline / PricingChangeAlert / RefreshPricingButton 5 旧组件, store 也删相关 state)。文件仍存在 (v1.1.3 计划未列入删除清单, 仅自然变成 dead code), v2 清理。
>
> **v1.1.5 微调** (proposal `2026-07-14-infra-ranking-v4.md` accepted, supersedes v3):
> ModelRanking 字段 `position` → `score` (语义反转: 1-10, **10=最强** vs 之前 1=最强); 8 维度末位 `cost` → `tool` (per user "8 维里加 tool"); 国内:海外 6:4 → **7:3**; 三大查询数翻倍 + `maxResults: 10 → 15`; 新增 `OLD_MODEL_PATTERNS` 黑名单过滤老模型 (gpt-4/claude-3/deepseek-v3/stepfun); LLM 完全没返 → fallback 默认值 (5 个活动 + 9 个价格); pricing filter 放宽 (input OR output, 旧 AND); campaign link 校验放宽 (只检查 `https://`, 旧 in-allowed-set); meta.source → `llm-fetched-v1.1.5`; 诊断日志 (raw LLM 输出 dump, rowCount=0 时); `DAILY_LLM_CALL_LIMIT` 30 → **60** (查询数翻倍补偿)。prompt 系统化重写 (RANKING_SYSTEM / CAMPAIGNS_SYSTEM / PRICING_SYSTEM 三段 `##` 结构化)。

> **v1.1.8 改造** (proposal `2026-07-21-infra-ranking-v5.md` accepted):
> LLM 输出改回 **JSON 数组** (parseJSON<T>, glm-5.2 jsonMode 已稳定, 不再需要 markdown 兜底); 3 个 prompt schema 改 JSON + 3 个 chatWithRetry 加 `jsonMode: true`; PricingRecord 加 **`currency?: "CNY" | "USD"`** 字段 (双货币, OpenRouter 返 USD, LLM 搜国产返 CNY); 扩 vendor 覆盖 (3 组 search query 加 Llama/Mistral/Cohere/百川/零一/美团); RANKING_SYSTEM 月份动态化 (`new Date()`, 旧 "2026 年 7 月最新" 下月过期); FALLBACK_PRICING 扩到 **16 entries** (13 + Llama/Mistral/Cohere 海外); **新增 `sources-pricing-openrouter.ts`** (免费 + CORS `*` + 100+ 模型直连, vendor 归一化 alibaba->qwen / zhipu->glm / bytedance->doubao / moonshot->kimi / meta-llama->meta); getLlmPricing 合并 OpenRouter + LLM 搜 (按 vendor+model 去重, OpenRouter 优先); meta.source 新增 `'openrouter'` 标识; PRICING_USER_TEMPLATE 强约束 currency 必填。
>
> **v1.1.9 强制过滤** (proposal `2026-07-21-infra-ranking-v5.md` accepted, 同日迭代):
> Top 10 严格 7:3 - **`enforceDomesticOverseasRatio`** 解析后强制 (按平均分 top 7 国内 + top 3 海外, 不再靠 LLM 自觉, v1.1.5 "不强制比例" 推翻); Pricing 每厂商最多 2 模型 - **`filterFlagshipAndValuePerVendor`** (旗舰 + 性价比, vendor ≤ 2 全保留, > 2 选 1 旗舰 pattern 匹配的最贵 + 1 性价比 pattern 匹配的最便宜); 新增 `DOMESTIC_VENDORS` Set + `isDomestic` helper (17 vendor 含归一前名); 新增 `FLAGSHIP_PATTERNS` (max/pro/opus/ultra/plus/premium/large/big/flagship/top/seed/pangu) + `VALUE_PATTERNS` (mini/haiku/flash/lite/nano/small/turbo/air/swift/light); `OLD_MODEL_PATTERNS` 提到 module scope (OpenRouter 数据也走老模型过滤); RANKING_SYSTEM prompt 改回严格 7:3 强约束; PRICING_USER_TEMPLATE + PRICING_SYSTEM 加 "每 vendor 最多 2 模型" 约束; `__test` re-export 扩 12 个新函数/常量供测试。测试 755 -> **767** (+12 case: 5 enforceDomesticOverseasRatio + 7 filterFlagshipAndValuePerVendor)。

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-error-boundary.ts` (safeCall) + `lib/debug-flags.ts` (getDebugFlags)
- **`src/types/source.ts`** — `PricingRecord` / `Source` / `SourceConfig` (M2a 已建, M2c 复用)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。
>
> **v1.1.3 dead code**: `sources-pricing-ark.ts` / `sources-pricing-minimax.ts` / `sources-pricing-utils.ts` 不再被生产代码 import (M7 砍 5 旧组件 + store 砍 arkPricing/minimaxPricing/lastChanges/arkQuota/minimaxQuota state)。文件保留在仓库, 但已 dead code, v2 走单独清理提案。

```typescript
// === src/lib/sources-ranking-llm.ts (v1.1.3 完全重做) ===
// 3 个 LLM-driven data sources, 真实联网走 arkProvider.search() + minimax chat 解析
// v1.1.3 砍: TRACKED_VENDORS (硬编码 8 vendor) → 不再有; VendorRanking → ModelRanking
//
// v1.1.3 NOTE: 旧 src/lib/sources-pricing-ark.ts / sources-pricing-minimax.ts /
//   sources-pricing-utils.ts 不再被生产代码 import (M7 砍 5 旧组件 + store 砍
//   arkPricing/minimaxPricing/lastChanges/arkQuota/minimaxQuota state)。文件保留在
//   仓库, 但已 dead code, v2 走单独清理提案。
export const llmRankingSource: Source                  // id='llm-ranking' — Source.fetch 返 []
export const llmCampaignsSource: Source                // id='llm-campaigns'
export const llmPricingSource: Source                  // id='llm-pricing'
export const llmRankingConfig: SourceConfig
export const llmCampaignsConfig: SourceConfig
export const llmPricingConfig: SourceConfig
// v1.1.3 新增
export const EXPECTED_RANKING_COUNT: number            // 80 (10 model × 8 dim, v1.1.5 不变)
export const DOMESTIC_RATIO: number                    // v1.1.5: 6 → 7 (7 国内, per user 2026-07-14 决策)
export const OVERSEAS_RATIO: number                    // v1.1.5: 4 → 3 (3 海外)
export const DAILY_LLM_CALL_LIMIT: number              // v1.1.5: 30 → 60 (查询数翻倍 + maxResults 15)

export async function getLlmRanking(): Promise<ModelRanking[]>            // LLM 推断 Top 10 × 8 dim (动态 vendor)
export async function getLlmCampaigns(): Promise<VendorCampaign[]>         // LLM 联网抓活动 (group 分桶, type 动态)
export async function getLlmPricing(): Promise<PricingRecord[]>            // LLM 联网抓价格 (vendor 动态)
export async function canCallLLM(): Promise<boolean>                       // 配额守门 (返 false 走 cache)
export const __test: { readCache, readCacheStale, writeCache, CACHE_TTL_MS, isValidDimension, isValidGroup, VALID_DIMENSIONS, VALID_GROUPS }  // 单测 re-export
```

**ModelRanking** 类型 (types/source.ts §v1.1.3 新增):

```typescript
// v1.1.5: VendorRanking 删除, 替换 ModelRanking
// v1.1.5 BREAKING: 字段 position → score, 语义反转 (1-10, **10=最强** vs 之前 1=最强)
interface ModelRanking {
  vendor: string                          // 动态, LLM 决定 (e.g. 'deepseek', 'anthropic', 'stepfun')
  model: string                           // 旗舰 model 名 (e.g. 'deepseek-v4', 'claude-opus-4.8')
  dimension: 'coding' | 'agent' | 'reasoning' | 'math' | 'multimodal' | 'general' | 'speed' | 'tool'  // v1.1.5: 末位 cost → tool
  score: number                           // v1.1.5: 1-10, **10=最强** (旧 position: 1-10, 1=最强)
  reason: string                          // ≤40 字, LLM 给的 1 句话理由
  confidence: number                      // LLM 置信度 0-1
  source: 'llm' | 'arena' | 'manual'
  generated_at: string                    // ISO
}

// v1.1.5: 8 维度 cost → tool (per user 2026-07-14 "8 维里加 tool")
type RankingDimension = 'coding' | 'agent' | 'reasoning' | 'math' | 'multimodal' | 'general' | 'speed' | 'tool'
const DIMENSION_LABELS: Record<RankingDimension, string> = {
  coding: '编程', agent: 'Agent', reasoning: '推理', math: '数学',
  multimodal: '多模态', general: '综合', speed: '速度', tool: '工具调用'  // v1.1.5: 性价比 → 工具调用
}

// v1.1.3: CampaignGroup + GROUP_LABELS 中文映射 (6 固定 + other)
type CampaignGroup = 'plan' | 'pricing' | 'event' | 'education' | 'community' | 'other'
const GROUP_LABELS: Record<CampaignGroup, string> = {
  plan: '订阅计划', pricing: '价格激励', event: '活动赛事',
  education: '学习资源', community: '社区', other: '其他'
}

// v1.1.3: VendorCampaign 加 group 字段, type 改 string
interface VendorCampaign {
  vendor: string                          // 改 string (动态, LLM 决定)
  title: string                           // ≤30 字
  summary: string                         // ≤80 字
  audience: 'developer' | 'user'
  deadline?: string                       // ISO, undefined = 长期; v1.1.4 < today 过滤掉
  link: string                            // 官方页面 URL (v1.1.5: 只检查 https://, in-allowed-set 校验取消)
  type: string                            // 改 string (LLM 自由分类, e.g. 'credits'/'hackathon'/'token_plan')
  group: CampaignGroup                    // v1.1.3 新增 (UI 分桶主键, 6 固定 + other)
  source: 'auto' | 'manual'
  confidence: number                      // 0-1
  fetched_at: string                      // ISO
}

// v1.1.3: PricingRecord.vendor 改 string (从 union 10 → string, LLM 自由返回)
interface PricingRecord {
  vendor: string                          // 改 string (动态, LLM 决定)
  model: string
  inputPrice?: number
  outputPrice?: number
  contextWindow?: number
  changedAt: string
  delta?: number
  meta?: Record<string, unknown>          // v1.1.5: source 标识 → 'llm-fetched-v1.1.5' (识别 v1.1.3/v1.1.2 历史数据)
}
```

**关键契约**:

- **v1.1.3 dead code**: `sources-pricing-ark.ts` / `sources-pricing-minimax.ts` / `sources-pricing-utils.ts` 不再被生产代码引用, 文件保留在仓库 (本身未删); v2 走单独清理提案
- **v1.1.3 重做 1 文件**: `sources-ranking-llm.ts` (~450 行, vs v1.1.2 ~280 行, 增 60% schema + filter + 排序 + 测试 re-export)
- **v1.1.3 schema 变化**:
  - `Vendor` union (10 hardcoded) → `string` (LLM 自由返回, dynamic)
  - `VendorRanking` → `ModelRanking` (vendor + model + dimension + position, 80 entries/refresh)
  - `VendorCampaign.type` union → `string` (LLM 决定)
  - `VendorCampaign.group` 新增 (6 固定 + other)
- **v1.1.3 比例约束**: 6 国内 + 4 海外 (prompt 强约束 + 解析后不强制验证, LLM bias 接受)
- **v1.1.5 比例约束**: **7 国内 + 3 海外** (per user 2026-07-14 决策, 6:4 → 7:3; 强化中国主导)
- **v1.1.5 BREAKING: `position` → `score`**: 语义反转 (1-10, **10=最强** vs 旧 1=最强); 排序由 position asc → score **desc** (高分靠前); UI cell 颜色保持 1-3 绿 / 4-6 黄 / 7-10 灰 (按 score 区间)
- **v1.1.5 8 维度末位 `cost` → `tool`**: 维度枚举 + 中文 label 同步改 (`性价比` → `工具调用`)
- **v1.1.3 ranking prompt 改**: 10 model × 8 dim = 80 entries, vendor/model 名必须可识别 (用户在 LLM chatbot arena / 厂商官网能找到)
- **v1.1.5 ranking prompt 改**: 系统化重写 RANKING_SYSTEM (AI 行业研究分析师, 4 维度评分依据 40%+30%+20%+10%, 不强写 7:3 而是让 LLM 据搜索结果决定); RANKING_USER_TEMPLATE 强调"每一行必须包含明确完整模型版本号, model 必须包含: 主版本号 + 产品等级后缀 (如官方存在)"
- **v1.1.3 campaigns prompt 改**: 加 group 字段, 6 固定分类规则说明; 不再硬编码 8 vendor × 1 query, 改 3 宽 query 让 LLM 自己抓相关活动
- **v1.1.5 campaigns prompt 改**: 系统化重写 CAMPAIGNS_SYSTEM (AI 行业活动情报分析师, "真实性 > 数量" 哲学, 6 group 优先细分), 查询数 **4 → 5** + `maxResults: 10 → 15`
- **v1.1.3 pricing prompt 改**: 不再循环 8 vendor, 用宽 query 让 LLM 抓当前热门
- **v1.1.5 pricing prompt 改**: 系统化重写 PRICING_SYSTEM (API 价格分析师, "真实性优先"), 查询数 **3 → 4** + `maxResults: 10 → 15`
- **v1.1.5 OLD_MODEL_PATTERNS 黑名单** (per user "10 个不是最新的模型"): regex 过滤 gpt-3/4 / claude-2/3 / claude-instant / deepseek-v2/3 / qwen-1/2 / glm-3/4 / mistral-7b / llama-1/2 / step 系列; LLM 返老模型直接丢
- **v1.1.5 FALLBACK_CAMPAIGNS** (LLM 完全没返 → 兜底 5 个默认活动: deepseek/openai/anthropic/qwen/glm, confidence 0.5)
- **v1.1.5 FALLBACK_PRICING** (LLM 完全没返 → 兜底 9 个默认价格: deepseek-v4 / gpt-5.6 / claude-opus-4.8 / qwen3-max / gemini-3-pro / glm-5.2 / doubao-seed-1.6 / kimi-k2 / minimax-M3)
- **filter (v1.1.3 严苛)**:
  - ranking: vendor/model 非空 + dimension ∈ VALID_DIMENSIONS + position 1-10 + confidence 0-1
  - campaigns: vendor 非空 + title 非空 + link 非空 + type 非空 + group ∈ VALID_GROUPS
  - pricing: vendor/model 非空 + inputPrice > 0 + outputPrice > 0
- **filter (v1.1.5 放宽)**:
  - ranking: **score 1-10** (旧 position) + **加 OLD_MODEL_PATTERNS 硬过滤** + 越界 (e.g. 99) 丢
  - campaigns: link **只检查 https://**, 非法 group 降级 'other' (旧 过滤掉); deadline < today 过滤掉 (v1.1.4 引入)
  - pricing: **`inputPrice > 0 || outputPrice > 0`** (旧 AND) — 旧版要求两者都有, 太严, v1.1.5 接受"只返 inputPrice"或"只返 outputPrice"; 通过 OLD_MODEL_PATTERNS 二次防御老模型
- **v1.1.5 诊断日志**: rowCount=0 时 console.warn dump raw LLM 输出 (前 500 字符), 方便排查"为什么 LLM 没返" / "是不是 markdown 表格坏了"
- **v1.1.5 联网 search 走 `arkProvider.search()` (豆包 web_search)**: per user 2026-07-13 纠正, minimax 没有真实联网
- **v1.1.5 chat 解析走 minimax**: ROUTE_TABLE ranking/campaigns/pricing 3 任务都路由 minimax
- **v1.1.5 配额守门 (`DAILY_LLM_CALL_LIMIT=60`)**: 自管 dailyLlmCallCount + lastDailyReset (24h 自动重置), 不污染 M4 weeklySearchCount; v1.1.5 30 → 60 因查询数翻倍 + maxResults 升 15
- **last-known-good fallback**: 失败 / 超配额 → 返 stale cache (无视 TTL)
- **不引入新依赖** (M0 锁包)

## 3. 实现摘要

- **3 个新文件**:
  - `sources-pricing-ark.ts` — Ark 数据源, v1 走硬编码 fixture (`ARK_FIXTURE`), 通过 `runArkCli(args)` 抽象 CLI 调用 (默认抛 'not available'), fetchArkPricing 内 try/catch 让浏览器环境走 fixture
  - `sources-pricing-minimax.ts` — Minimax Plus 硬编码 (2 个 model: `MiniMax-M2.7` + `MiniMax-M2.7-highspeed`)
  - `sources-pricing-utils.ts` — `detectPriceChanges` 工具 (比 current vs previous, 输出带 delta)
- **`Source.fetch(since)` 占位**: v1 返回 [] + warn 日志 (因为 PricingRecord 不是 RawItem,Source 接口不适配)
- **`runArkCli` v1 抛错**: 给单测用 `vi.mock` 替换 (browser v1 limit), v2 接 HTTP API
- **mock 路径**: `/tests/mocks/sources/pricing-{ark,minimax}-mock.json`, 用户手改后 `?mock=sources` 走
- **价格变化仅 log 不通知**: spec §6 列出 v1 局限, v2 接 Settings 通知
- **fixture 摊平**: 每个 model 摊成 1 条 combined PricingRecord (inputPrice + outputPrice 同字段); 不是 spec 描述的 charge-item-per-record (v1 取易读)

## 4. 已知坑

### 4.1 arkcli CLI 浏览器限制

- **`runArkCli` 在 v1 浏览器环境抛错**: arkcli 是 Node CLI, Vite 构建后纯浏览器跑不了
- **解法**: `fetchArkPricing` 用 try/catch 包装, catch 时走 `ARK_FIXTURE` 兜底
- **v2 改造**: 改 HTTP API (走 OAuth token 直连火山方舟), 或预 render `arkcli pricing plans` 服务端注入
- **单测用 `vi.mock('@/lib/sources-pricing-ark')` 部分 mock `runArkCli`** — 保留其他 export, 替换 `runArkCli` 返回受控 stdout

### 4.2 PricingRecord 不是 RawItem

- **`Source.fetch` 接口必须返 `RawItem[]`** (types/source.ts §), PricingRecord 字段完全不一样 (vendor/model 价格 vs source/external_id/title URL)
- **当前实现**: `xxxPricingSource.fetch(since) → []` + warn 日志, 上层 (M4 / M5) 走 `fetchXxxPricing()` / `getXxxPricing()`
- **v2 改造**: 加 `Source.postProcess` 钩子, 或独立抽 `PricingSource` interface (与 `Source` 并列)
- **不在本模块解决** — 等 M5 UI (Settings 页面) 实施时再决定

### 4.3 delta 单字段局限

- **spec §4.3 把 delta 定义为单 number**, 实际可能 input / output 都变 (例如模型降价时常同步)
- **当前实现**: `delta: inputDelta ?? outputDelta`, 当 input 也变时只记 inputDelta
- **v2 走 §10.11 提案**: 把 delta 改为 `DeltaRecord { input?: number; output?: number }` 或拆分 `inputDelta`/`outputDelta` 两个字段
- **当前 workaround**: 全字段写 `meta.oldInputPrice` / `meta.oldOutputPrice` + `meta.originalInputPrice` / `meta.originalOutputPrice`, M5 UI 渲染时取这些字段

### 4.4 Minimax 价格写死 (无实时)

- **`fetchMinimaxPricing()` v1 永远返同一份硬编码数据** + changedAt = baseline
- **真生产数据**: 用户后台 / Minimax 公开价格页, 但 WebFetch/HTML 抓取复杂, v1 跳过
- **v2 改造**: 用户在 Settings 手输价格, 或工具 (Network panel) 抓 HTML
- **影响**: `detectPriceChanges` 对 Minimax 数据永远返回 delta=undefined (previous == current)

### 4.5 fixture 摊平策略

- **当前**: 1 model 摊 1 条 combined PricingRecord (`inputPrice` + `outputPrice` 同条)
- **spec §4.1 描述**: 1 charge item 摊 1 条 (即 input 一条 + output 一条, 都是同一个 model)
- **取舍**: 当前实现在 M5 UI 渲染 1 卡 = 1 model, 体验更直接; spec 实现要做 merge 或 2 条并列展示
- **若按 spec 实现**: 用 `chargeToRecord(model, charge)` 摊平, 改 fixtureToRecords → flatMap(m.ChargeItems)

### 4.6 vitest 兼容性

- **`vi.mock('@/lib/debug-flags')` 用 importOriginal** — 与 M2a / M2b 同款 (logger 内部调 shouldLogModule 不能整体替换)
- **`fetchArkPricing(runCli?)` 接受注入参数** — `vi.mock` 整体替换 `@/lib/sources-pricing-ark` 后, 文件内闭包仍指向**原** `runArkCli` (ES module live binding 仅对 export 生效, 函数体内引用是静态的)。改用参数注入: 单测传 `vi.fn()` 进去, 最稳。同样模式推荐给 M2a / M2b 后续若有 CLI 抽象
- **`??` 0/NaN 陷阱**: `delta: inputDelta ?? outputDelta` 在 `inputDelta=0` 时返 0 (??只对 null/undefined 取右侧)。"未变" 语义被错判为 "变了 0%"。改 `inputChanged = inputDelta !== undefined && inputDelta !== 0`, 用 `inputChanged ? inputDelta : outputDelta`
- **localStorage 受 `tests/setup.ts` afterEach 全清** — warn 日志测试必须在每个 case 里读 localStorage 别在 afterEach

### 4.7 已知坑补充

- **`Source.fetch` 占位返回 `[]` + warn**: PricingRecord 不是 RawItem 子集 (`vendor` / `inputPrice` 等字段没有同构映射)。当前实现返 `[]` 让 source 接口满足, 但不返回真数据。真数据走 `fetchXxxPricing()` / `getXxxPricing()`。v2 要么加 `Source.postProcess` 钩子, 要么独立 `PricingSource` interface (见 §7 待办)
- **`detectPriceChanges` 输入顺序假设**: `current` 和 `previous` 顺序可以乱 (内部用 `vendor:model` map), 但要求 `previous` 是**上次成功快照**, 首次抓取传 `[]` 代表全 undefined delta
- **fixture 覆盖范围**: ARK_FIXTURE 暂只含 2 个 model (doubao-seed-2-0-pro + doubao-seed-1-6);MINIMAX_PRICING 写死 2 个 (M2.7 + M2.7-highspeed)。新模型加进来要改 fixture 文件 — v2 加 model 注册表再说

### 4.8 v1.1.2 LLM-driven sources 已知坑

- **联网搜索只能 ark (per user 2026-07-13 纠正)**: minimax 无真实联网, `llm.search()` 路由 minimax 返的是 LLM 伪结果不可信。**所有 v1.1.2 sources 走 `arkProvider.search()`** (豆包 web_search)
- **chat 解析走 minimax**: ROUTE_TABLE ranking/campaigns/pricing 任务路由 minimax (类似 weekly, 长输出 + 联网补)
- **daily quota counter 与 M4 weekly counter 分离**: M4 既有 weeklySearchCount 是 7 天滚动重置, 跟 proposal "30 calls/天" 不匹配。新增 dailyLlmCallCount + lastDailyReset 自管 24h 自动重置, **不污染** M4 weekly counter (避免 weekly 搜索被 v1.1.2 挤兑)
- **last-known-good fallback**: quota 超 / fetch 失败 → 返 stale cache (无视 TTL); 但 cache 内 vendor 必须在 TRACKED_VENDORS 列表 (否则 UI 渲染失败)
- **cache key 不分版本**: meta key = `last-known-ranking` / `last-known-campaigns` / `last-known-pricing`; v1.1.3 (β) 改 schema 后需 bump key 加 `-v2` 后缀避免旧 cache 撞新 schema
- **filter 严苛**: inputPrice/outputPrice=0 或负数 → 丢弃 (LLM 幻觉防御); vendor 不在 TRACKED_VENDORS → 丢弃; title/link 空 → 丢弃
- **LLM 推断 ranking 主观性**: 用户警示 — LLM bias 在 ranking 场景强, UI 必须显示 ⚠️ AI 推测 disclaimer + confidence 0-1
- **Campaigns 置信度 < 0.6 UI 标红**: M7 CampaignList 渲染时若 `item.confidence < 0.6` 显示 "⚠️ 低置信度", 让用户识别 LLM 幻觉
- **8 vendor × 4 query ≈ 32 calls/refresh**: 实际比 proposal §1 估算的 "30 calls/天" 更紧, 但 cache fallback 保底不致命
- **vitest mock ark.search**: 单测必须 `vi.mock('@/lib/llm-ark')` 替换 arkProvider.search, 否则 chat() 也走 mock 全空; vi.mock 必须放 import 之前 (与 M4 同款坑)

### 4.9 v1.1.5 LLM-driven sources 已知坑

- **`position` 改 `score` 语义反转**: 旧 position=1 最强, 1-3 绿 / 4-6 黄 / 7-10 灰 (按位置); v1.1.5 score=10 最强, 1-3 绿 / 4-6 黄 / 7-10 灰 (按分数区间)。**单测期望 score 值, 不是 position**; 历史 v1.1.3 cache 里的 position 字段会被新代码忽略 (字段名变了), 自动走 stale fallback → 走 last-known cache 兜底
- **8 维度 `cost` 改 `tool`**: `DIMENSION_LABELS.cost` 不能再用 (现在 label 是 '工具调用'); 旧 v1.1.3 cache 里 dimension='cost' 的 entry 会被新代码 filter 掉 (不在 VALID_DIMENSIONS) → 自动走 stale fallback
- **7:3 比例 LLM 仍不严守**: 跟 v1.1.3 6:4 一样, prompt 写"7:3"是软约束, LLM 可能 6:4 / 8:2; v1.1.5 把"国内:海外"判定从 vendor 字符串启发式 (国内 vendor 硬编码列表) 改为 prompt 内部决策 (LLM 自报)
- **`OLD_MODEL_PATTERNS` 黑名单太严可能误伤**: 例如 `step-1v` 是 stepfun 老模型, 但 stepfun 2026 旗舰是 `step-3`, 黑名单 regex `/step/i` 一刀切 → `step-3` 也被丢。**已加例外: `/step-?\d/i` 保留新系列 (e.g. `step-3`)**; 但未来出新系列 (e.g. `stepfun-2`) 仍需加白名单
- **pricing filter 放宽副作用**: 旧版"两个价格都 > 0"丢了很多 LLM 部分返价的行 (LLM 经常只返 inputPrice); v1.1.5 改 OR 接受"只返一个", 但**也可能引入 LLM 幻觉价** (e.g. 只返 outputPrice 是 0, 也保留 — 但 0 算 undefined, 实际走 `inputPrice > 0 || outputPrice > 0` 仍会丢 0)
- **campaign link 校验放宽**: 旧版"in allowed set"太严, 偶尔 LLM 返合理 https URL 但不在允许集 (e.g. 博客文章) 都被丢; v1.1.5 只检查 `https://` 前缀, 然后 fallback 到搜索结果第一条 URL; **副作用**: link 可能是 LLM 搜索结果的"中文新闻页"而不是官方页, 用户体验打折扣, 但**比没 link 好**
- **诊断日志 (raw LLM dump)**: rowCount=0 时 console.warn 前 500 字符; **生产环境 console 噪音**, v2 加 `if (import.meta.env.DEV) console.warn` 包裹
- **FALLBACK 默认数据时效性**: FALLBACK_CAMPAIGNS / FALLBACK_PRICING 是 2026-07-14 写的 hardcoded 列表, 真实活动/价格变动后未更新; 走 fallback 时用户看到的是"陈旧但正确"数据, 比空白好
- **FALLBACK 触发条件只查 LLM 返空表格**: 如果 LLM 返了非空表格但**全部被 OLD_MODEL_PATTERNS 过滤掉**, 不会触发 FALLBACK (rowCount=0 是表格行数为 0, 不是过滤后 0); v2 需把"过滤后 0 也走 FALLBACK"逻辑加上
- **RANKING_SYSTEM prompt 假设 LLM 守 7:3**: prompt 写"国内为主, 海外为辅, 比例参考 7:3 但请据搜索结果实际分布调整", LLM 可能完全忽略; UI 排序按 score desc, 国内/海外混排 (v1.1.3 也是这样, 不变)
- **RANKING_USER_TEMPLATE 强调 model 版本号**: 加 "model 必须包含: 主版本号 + 产品等级后缀 (如官方存在)"; LLM 偶尔返 "claude-4" (无 opus/sonnet/haiku 后缀) 仍过 filter, 因为没匹配 OLD_MODEL_PATTERNS — 这是 LLM 偏题, v2 需加 regex `/^claude-?\d+(\.\d+)?$/` 强校验
- **DAILY_LLM_CALL_LIMIT 60 临界**: ranking 3 query + campaigns 5 query + pricing 4 query = **12 query/轮**; 用户手动刷新 1 次 (campaigns 5 + pricing 4) ≈ 9 query → 60/9 ≈ **6 次全刷/天**; 凌晨 3 点定时 + 手动 3-4 次, 临近临界; v2 观察是否需要再放宽到 80

## 5. 调试入口

- **URL 加 `?debug=M2c-ark`** / **`?debug=M2c-minimax`** → 该源日志 (含 `runArkCli failed` / `non-zero exit` / `mock mode` / `use fetchArkPricing` warn)
- **URL 加 `?debug=*`** → 所有模块全开
- **URL 加 `?mock=sources`** → 价格源走本地 mock JSON, 不走 arkcli / hardcoded
- **单元测试**:
  - `npx vitest run tests/unit/lib/sources-pricing-minimax.test.ts`
  - `npx vitest run tests/unit/lib/sources-pricing-ark.test.ts`
  - `npx vitest run tests/unit/lib/sources-pricing-utils.test.ts`
  - `npm test` (全套)
- **集成验证** (待 M5 UI 实施时跑): 用 Mock fixture 走 detectPriceChanges, 验证 Δ 渲染对

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M2c 启动 | 3 套单测 + lint + typecheck | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | 修复 2 类 bug: 1) `detectPriceChanges` 的 `delta: inputDelta ?? outputDelta` 在 `inputDelta=0` 时返 0 (??只在 null/undefined 才取右侧)。语义应是"input 没变(=0)→ 才取 output"。改为 `pickedDelta = inputChanged ? inputDelta : outputDelta` (基于 `delta !== 0` 判定变化)。2) `fetchArkPricing` 内部用模块顶层 `runArkCli` 引用, `vi.mock` 整体替换模块 export 后, 文件内闭包仍指向**原** runArkCli (不会穿透),导致 mock 注入失败。改为可选参数注入: `fetchArkPricing(runCli: typeof runArkCli = runArkCli)`, 单测直接传 `vi.fn()`, 最稳。 | npm test 跑出来 5 个失败: 3 个是 detectPriceChanges 0 ≠ undefined 边界, 2 个是 mock 注入未生效 (warn 日志没写) | npm test | 否 (内部修复) |
| 2026-07-06 | Claude Opus 4.8 | 修测试对 chargeToRecord 摊平策略的误解: spec §4.1 把每个 charge item 摊成独立 PricingRecord (input/output 各一条),而 `fixtureToRecords` 是 combined 1-record-per-model。测试查找 seed2 时只 find 第一条 (只有 inputPrice) → outputPrice undefined。改为 filter + 分别查 input/output 两条 | npm test 还剩 1 个 fail: 期望 `seed2.outputPrice` defined | npm test | 否 (测试修) |
| 2026-07-06 | Claude Opus 4.8 | lint: `fixtureToRecords` 里写了 `const inputOriginal: number \| undefined = []` 没用上 (写 ark 那段时心猿意马了), @typescript-eslint/no-unused-vars 抓出, 直接删 | npm run lint | 删 | 否 (内部清理) |
| 2026-07-13 | Claude Opus 4.8 | **v1.1.2 Infra 大改 (proposal 2026-07-13-infra-ranking-v2 §2.2)**: 新增 `sources-ranking-llm.ts` (~280 行), 暴露 3 个 LLM-driven sources (llmRankingSource / llmCampaignsSource / llmPricingSource) + 3 个 getter (getLlmRanking / getLlmCampaigns / getLlmPricing) + 配额守门 canCallLLM + 自管 daily counter (dailyLlmCallCount + lastDailyReset). `PricingRecord.vendor` union 扩 4→10 (国内 5 + 海外 3). `VendorRanking` + `VendorCampaign` types 新增. 设计要点 (per user 2026-07-13 纠正): 联网搜索 = arkProvider.search() ONLY (豆包真实 web_search); minimax 没有联网能力, llm.search() 不可信; chat 解析走 minimax (ROUTE_TABLE 新 ranking/campaigns/pricing 任务). handoff frontmatter v1.0 → v1.1.2, ai_modified_count 3→4, §2 接口加 v1.1.2 段落 + 新增 §4.8 已知坑 (配额守门 + cache fallback + filter), §6 加本行 | 用户拍板 A 渐进 v1.1.2 子决策 3+4: LLM 推断 ranking + 全 LLM 联网抓数据. 子决策 2: 8 vendor. 用户 2026-07-13 明确纠正 "联网搜索只能用 ark, minimax 没有联网搜索" → 全量推翻之前用 llm.search 的设计 | 待用户跑 vitest (sources-ranking-llm.test.ts 4 case + scheduler.test.ts 3 case + infra.store 3 case + 3 新组件 8 case) + lint + typecheck | 是 (L3: 新 source exports + 新 types + vendor union 扩, 走 §10.11 已记录于 proposal accepted; 旧 arkPricingSource / minimaxPricingSource + fetchXxxPricing / getXxxPricing 4 件套接口不变) |
| 2026-07-14 | Claude Opus 4.8 | **v1.1.3 Infra 大砍 (proposal 2026-07-14-infra-ranking-v3 §2.4)**: 1) 砍 3 文件 sources-pricing-ark.ts / sources-pricing-minimax.ts / sources-pricing-utils.ts (无调用方); 2) 重做 sources-ranking-llm.ts (~450 行): VendorRanking → ModelRanking (vendor + model + dimension + position, 80 entries/refresh), 砍 TRACKED_VENDORS 常量, 加 EXPECTED_RANKING_COUNT/DOMESTIC_RATIO/OVERSEAS_RATIO 常量; 3) campaigns 加 group 字段 (6 固定 + other), type 改 string, 不再 loop 8 vendor 改 3 宽 query; 4) pricing 不再 loop 8 vendor, 用宽 query; 5) ranking filter: vendor/model 非空 + dimension ∈ VALID_DIMENSIONS + position 1-10 + confidence 0-1; 6) sources-ranking-llm.test.ts 重写 (11 case). handoff frontmatter v1.1.2 → v1.1.3, ai_modified_count 4→5, §2 接口完全重写, §6 加本行. | 用户 2026-07-14 反馈 v1.1.2 实施不满: "砍 ark/minimax pricing, 排名 Top 10 动态, 活动归类". 走 §10.11 已记录于 proposal `2026-07-14-infra-ranking-v3.md` accepted (supersedes v2). | 待用户跑 vitest (sources-ranking-llm.test.ts 11 case) + dev 端到端 | 是 (L3 schema 大改, 走 §10.11; 旧 VendorRanking/VendorCampaign union/TRACKED_VENDORS/3 pricing 源 删除, 调用方需迁移到 ModelRanking + CampaignGroup + string vendor + 3 LLM-driven sources) |
| 2026-07-14 | Claude Sonnet 4.6 | **v1.1.5 微调 (proposal 2026-07-14-infra-ranking-v4 accepted, supersedes v3)**: 1) ModelRanking 字段 `position` → `score` 语义反转 (1-10, 10=最强, 旧 1=最强); 2) 8 维度末位 `cost` → `tool` (DIMENSION_LABELS 同步); 3) DOMESTIC_RATIO 6→7, OVERSEAS_RATIO 4→3 (per user "7:3 国内为主"); 4) 系统化重写 3 个 prompt (RANKING_SYSTEM / CAMPAIGNS_SYSTEM / PRICING_SYSTEM), 走 `##` 结构化 (角色/任务/真实性优先), 取代 v1.1.3 自由 prompt; 5) campaigns 查询数 4→5, pricing 3→4, ranking 不变 3; 6) `maxResults: 10 → 15` (单 query 拿更多素材); 7) 新增 `OLD_MODEL_PATTERNS` regex 黑名单硬过滤老模型 (gpt-3/4 / claude-2/3 / claude-instant / deepseek-v2/3 / qwen-1/2 / glm-3/4 / mistral-7b / llama-1/2 / step-1v), per user "10 个不是最新的模型"; 8) 新增 `FALLBACK_CAMPAIGNS` (5 entries: deepseek/openai/anthropic/qwen/glm, confidence 0.5) + `FALLBACK_PRICING` (9 entries: deepseek-v4/gpt-5.6/claude-opus-4.8/qwen3-max/gemini-3-pro/glm-5.2/doubao-seed-1.6/kimi-k2/minimax-M3), LLM 返空表格时兜底; 9) pricing filter 放宽 `inputPrice > 0 \|\| outputPrice > 0` (旧 AND), 接受 LLM 部分返价; 10) campaign link 校验只检查 `https://` 前缀, 非法 group 降级 'other' (旧 过滤掉); 11) meta.source → `llm-fetched-v1.1.5`; 12) DAILY_LLM_CALL_LIMIT 30 → 60 (查询数翻倍); 13) 诊断日志 rowCount=0 时 dump raw LLM 输出 (前 500 字符). sources-ranking-llm.test.ts 加 6 case (fallback/宽松 link/只有 inputPrice/老模型过滤). handoff v1.1.3 → v1.1.5, ai_modified_count 5→6, §2 接口 + §4.9 已知坑 + §6 加本行. | 用户 2026-07-14 反馈: 1) "GLM 5.2 排低了" → 新 RANKING_SYSTEM 4 维度评分依据 (40%+30%+20%+10%) 让 LLM 据搜索结果决策, 不强写排序; 2) "LLM 价格 10 个不是最新的模型" → OLD_MODEL_PATTERNS 硬过滤; 3) "厂商活动/价格没有同步刷新" → 改 M7 UI 加 refresh 按钮 + M9 加 "刷新全部" 按钮 (本 handoff 关注 prompt 改造, UI 在 M7 handoff 记录); 4) "LLM 价格市场 (实时抓取) 还是没有" → FALLBACK_PRICING 兜底 + filter 放宽 OR. 走 §10.11 已记录于 proposal `2026-07-14-infra-ranking-v4.md` accepted (supersedes v3). | 待用户跑 vitest (sources-ranking-llm.test.ts 17 case) + dev 端到端 | 是 (L3 schema 微调, 走 §10.11: ModelRanking.position → ModelRanking.score 字段重命名 + 8 维度 cost → tool + 比例 6:4 → 7:3, 调用方需同步更新 — M7 RankingList 已同步 v1.1.5 改) |
| 2026-07-21 | Claude Sonnet 4.6 | **v1.1.10 Infra Ranking 第三轮迭代 (proposal 2026-07-21-infra-ranking-v6 accepted, supersedes v5)**: 4 处改 - (1) ranking 加 OpenRouter 真实模型候选池注入 prompt + 修 3 个 search query 加 GLM/智谱/百川/零一万物/Cohere (Q4 A+B 双路合并, 解决 ranking 漏 glm-5.2); (2) 新增 `OVERSEAS_WHITELIST` Set (openai/anthropic/google/meta/mistral/cohere) 避免 100+ 模型全塞 LLM; (3) `filterFlagshipAndValuePerVendor` -> `filterFlagshipPerVendor` 砍 value 分支 (删 isValueModel/VALUE_PATTERNS/pickCheapest), vendor > 1 时只留 1 旗舰 (pattern 匹配的最贵, 无匹配取全组最贵 Q2 fallback); (4) 新增 `enforcePricingRatio` (国内 top 10 + 海外 top 3, 按 inputPrice+outputPrice 降序) + `PRICING_DOMESTIC_TOP`/`PRICING_OVERSEAS_TOP` 常量. RANKING/PRICING prompt 改 "每 vendor 只 1 旗舰" + "优先从 OpenRouter 候选池选". 推翻 v1.1.9 决策 #6 (每厂商 2 模型 旗舰+性价比). `__test` re-export 删 4 加 5. sources-ranking-llm.test.ts: 7 case 重写 + 4 新 case (enforcePricingRatio) + 2 新 case (ranking OpenRouter 候选池) + constants 加 2 断言. handoff v1.1.9 -> v1.1.10, ai_modified_count 8->9, §6 加本行. | 用户 2026-07-21 第三轮反馈: 1) "gml 5.2 没有包含, 说明排名质量不够" -> ranking 加 OpenRouter 候选池 + 修 search query; 2) "LLM 价格市场结果太多, 只保留国外 top3 + 国内 top10" -> pricing 改 10:3 (enforcePricingRatio); 3) "只抓取旗舰模型" -> 推翻 v1.1.9 旗舰+性价比 2 个决策, 砍 value 分支; 4) "模型市场也结合下搜索" -> Q4 A+B 双路合并. 走 §10.11 L2 模块内扩展, 接口不变. | 待用户跑 vitest (sources-ranking-llm.test.ts ~38 case, 期望 767 -> ~775) + typecheck + lint + dev 端到端 (ranking 必含 glm-5.2, pricing 13 行) | 否 (L2 模块内扩展: 新增 PRICING_DOMESTIC_TOP/PRICING_OVERSEAS_TOP/OVERSEAS_WHITELIST 常量 + filterFlagshipPerVendor/enforcePricingRatio 内部函数, 接口 getLlmRanking/getLlmPricing 签名不变; `__test` re-export 变更仅影响测试) |
| 2026-07-22 | Claude Sonnet 4.6 | **v1.1.11 Infra Ranking 加权评分 + 非旗舰黑名单 (proposal 2026-07-22-infra-ranking-v7 accepted)**: 4 处改 - (1) `RANKING_WEIGHTS` 常量 + `computeWeightedScore(scores)` 加权平均 (coding/agent/reasoning 占 70%, speed/tool 各 2.5%), `enforceDomesticOverseasRatio` 简单平均 -> 加权 (解决 kimi-k3 coding/agent=10 speed=5 被简单平均拉低的问题); (2) `NON_FLAGSHIP_PATTERNS` 黑名单 (mini/flash/lite/haiku/nano/air/swift/light/edge/distill/preview/beta) + `isNonFlagship` helper, `filterFlagshipPerVendor` 先黑名单过滤再选旗舰 (解决 claude-opus-4.7-fast 被误选); (3) `extractVersionNumber(model)` + `pickLatestVersion(records)` 按 version 号降序选最新 (替代 pickMostExpensive, 解决 o1-pro $600 被误选 / kimi-k2 被选不选 k3); (4) `OVERSEAS_PRIORITY` 常量 (openai>anthropic>google>meta>mistral>cohere), `enforcePricingRatio` 海外 top 3 按厂商优先级 (解决 cohere $12.5 被选 google $2.92 被砍). RankingList.vue overallRanking 用 `computeWeightedScore` (import from lib). `__test` re-export 加 7. sources-ranking-llm.test.ts +15 case. handoff v1.1.10 -> v1.1.11, ai_modified_count 9->10, §6 加本行. | 用户 2026-07-22 第一轮反馈: 1) "kimi-k3 和 glm 5.2 多项低于 deepseek 和 hy3, 不合理" -> 简单平均让 speed 稀释核心能力分, 改加权; 2) "Anthropic 旗舰 claude-opus-4.7-fast, OpenAI o1-pro, kimi k2" -> 旗舰识别错误, 加黑名单 + pickLatestVersion + OVERSEAS_PRIORITY. 走 §10.11 L2, 接口不变. | typecheck clean + lint 0 error + vitest 775 -> ~789 (+14 case) | 否 (L2: 新增 RANKING_WEIGHTS/NON_FLAGSHIP_PATTERNS/OVERSEAS_PRIORITY 常量 + computeWeightedScore/isNonFlagship/extractVersionNumber/pickLatestVersion 内部函数, 接口不变; RankingList.vue import computeWeightedScore 是 UI 内部调用, 不破坏接口) |
| 2026-07-22 | Claude Sonnet 4.6 | **v1.1.12 Infra Ranking 搜索信号注入 (proposal 2026-07-22-infra-ranking-v7 accepted, 同日第二轮)**: 5 处改 - (1) `MODEL_NAME_PATTERN` regex + `extractLatestModelsFromSearch(results, year)` 从搜索 snippet 提取当年新发布模型名 (snippet 含年份/"最新"/"新发布" 时 regex 提取 vendor 前缀+版本号), 注入 RANKING/PRICING prompt "搜索证实最新发布模型" 段 (新模型核心维度权重更高, 建议不低于 8 分); (2) `filterFlagshipPerVendor` 加 `latestModels?: Set<string>` 参数, 优先选搜索证实的最新模型 (pickLatestVersion), 其次 FLAGSHIP_PATTERNS, 最后全组 pickLatestVersion; (3) `fetchPricingInternal` 返回类型改 `Promise<{ records, latestModels }>`, `getLlmPricing` 解构传 latestModels 给 filterFlagshipPerVendor; (4) `OLD_MODEL_PATTERNS` 加 `/\bo1\b/i` (o1/o1-pro/o1-mini 2024 老 reasoning 模型); (5) `NON_FLAGSHIP_PATTERNS` 加 fast/quick/instant (claude-opus-4.7-fast 非旗舰), **砍 turbo** (Tencent hunyuan-turbo 旗舰); FALLBACK_PRICING kimi-k2->kimi-k3, hunyuan-t1->hunyuan-turbo. `__test` re-export 加 2. sources-ranking-llm.test.ts +12 case (isOldModel o1 2 + extractLatestModelsFromSearch 4 + filterFlagshipPerVendor+latestModels 4 + getLlmPricing 搜索信号 1 + isNonFlagship turbo 1). handoff v1.1.11 -> v1.1.12, ai_modified_count 10->11, §6 加本行. | 用户 2026-07-22 第二轮反馈: "结合搜索判断最新模型打分, 新的模型权重要高一点, 问题2也加下搜索权重" -> 搜索信号提取 + prompt 引导 + filterFlagshipPerVendor 优先选最新. 走 §10.11 L2, 接口不变. | typecheck clean (修 RANKING_SYSTEM 签名 {zh} -> {zh,year}) + lint 0 error + vitest ~789 -> 800 (+11 case) | 否 (L2: fetchPricingInternal 返回类型变 `{ records, latestModels }` 但仅被 getLlmPricing 内部调用, 外部接口 getLlmPricing 签名不变; 新增 MODEL_NAME_PATTERN/extractLatestModelsFromSearch 内部函数, `__test` re-export 变更仅影响测试) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.19 Infra 三源搜索融合 + 博查接入 (用户反馈准确度 + 拍板加 Tavily)**: 1) 新建 `src/lib/sources-bocha.ts` (博查 Bocha 客户端: POST /api/bocha/web-search proxy 模式同 Tavily, Bearer key, name/url/summary/datePublished → SearchResult, summary 优先; searchBocha safeCall 兜底; 实测响应有 data 包层 `data.data.webPages.value`); 2) vite.config.ts + /api/bocha proxy → api.bochaai.com/v1; 3) `sources-ranking-llm.ts` 新增 `searchAll(query, maxResults, traceId)`: **豆包 + 博查 + Tavily 三源并行**, URL 去重, 合并顺序 博查→Tavily→豆包 (信息量降序), 任一路失败隔离 (防御非数组); fetchRankingInternal (3 query) / fetchCampaignsInternal (5 query) / fetchPricingInternal (5 query) 全部改走 searchAll; 4) `scripts/prefetch.mjs` + bochaSearch 直连 + bocha 采集源 (服务端五源: github/豆包/博查/blogs/tavily); 5) scripts/README.md + 博查 nginx 反代配置; 6) `.gitignore` + .env (安全: .env 曾被 git 跟踪, 已 git rm --cached, 历史含 key 建议轮换); 7) .env + VITE_BOCHA_API_KEY (sk-e8cf..., 2026-08-01 生效). 测试: sources-bocha.test.ts 新建 3 case, sources-ranking-llm.test.ts + mock bocha/tavily (默认空). | 用户 2026-08-01 反馈 Infra 准确度不高 (排名/活动/价格), 根因之一是单一搜索源 (豆包) 证据不足; 用户提供博查 API key (国内直连 AI 搜索) + 明确要求 "Tavily 也要加上" | vitest 880 passed (+3) + typecheck + lint 全绿; prefetch --dry-run 五源采集 OK (bocha 7 条) | 否 (L2: 新增 searchAll 内部函数 + sources-bocha 新模块, getLlmRanking/getLlmCampaigns/getLlmPricing 签名不变; 测试 mock 变更不影响生产) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.20 官方定价页直连 + 单位统一 + 活动链接白名单 (治本 Infra 准确度)**: 1) 新建 `src/lib/sources-pricing-official.ts`: `parseDeepseekPricing(html)` (表格解析: 模型行/缓存未命中输入价/输出价/上下文 1M→1000000; 元/百万 tokens) + `fetchOfficialPricingDeepseek()` (走 proxy /api/official/deepseek, 无 CORS 必须代理); 2) vite.config.ts + /api/official/deepseek proxy → api-docs.deepseek.com/zh-cn/quick_start/pricing; 3) `getLlmPricing` 合并优先级 **官方→OpenRouter→LLM** (可信度降序, 官方覆盖 deepseek 旗舰 + 真实价格); 4) PricingBoard.vue 单位统一 "元/百万 tokens": official/openrouter 原生 /百万, LLM (llm-fetched) /千 ×1000; USD 行显示 $X/百万 + tooltip ≈¥ (汇率 7.2); 表头改 "输入 (元/百万)"; 5) campaigns 链接白名单: CAMPAIGNS_USER_TEMPLATE 加 allowedUrls 注入, link 必须在搜索结果真实 URL 内否则整条丢弃 (confidence 0.7), 全弃 → FALLBACK_CAMPAIGNS. 测试: sources-pricing-official.test.ts 新建 4 case, sources-ranking-llm.test.ts campaigns 4 case 按新语义重写 +1 case (编造链接丢弃), PricingBoard.test.ts 3 case 重写 (元/百万 + official + USD 换算). | 用户 2026-08-01 反馈 "价格市场很多不是旗舰 / 活动过期链接找不到 / 价格单位不统一" — 官方定价页治本 (官方页天然只列旗舰), 单位归一化, 链接白名单根治编造 | vitest 887 passed (+7) + typecheck + lint 全绿 | 否 (L2: 新增 sources-pricing-official 模块 + CAMPAIGNS_USER_TEMPLATE 加参 (内部调用) + PricingBoard 显示层改动, 对外接口不变; link 校验收紧是行为变化: 编造链接活动不再展示) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.23 Infra 数据质量 (用户反馈: 排名旧模型 / 活动只有兜底 / deepseek 价格 270, 拍板 "白名单容易过时, 联网找最新的")**: 1) `OLD_MODEL_PATTERNS` +5 国产旧旗舰规则 (kimi-k1/k2, doubao-seed-1.x, minimax-M1/M2.x, qwen3-max, glm-5.0/5.1 — 精确旧版本不误杀: kimi-k3/seed-2-0-pro/M3/qwen3.8-max-preview/glm-5.2 全保留); 2) campaigns 白名单改**置信分级** (替代 v1.1.20 精确硬校验 — 白名单过严把真实活动全滤光 → 兜底): https 硬底线 + URL 规范化 (normalizeUrlForMatch 去 query/trailing slash) 精确 ∈ 搜索结果 → 0.7 / host 同域 → 0.6 / 其他合法 https → 0.5 (UI ⚠️ 低置信徽章), 不再整条丢弃; CAMPAIGNS_USER_TEMPLATE 柔和化; 3) `FALLBACK_PRICING` 重写: meta.source 改 `'fallback'` (前端不 ×1000, 值直接元/百万 — 根治旧数据 0.27 元/千 ×1000 = 270 元/百万错误) + 模型更新 2026-08 最新旗舰 (deepseek v4-flash 1/2 + v4-pro 3/6 官方已证 / qwen3.8-max-preview / kimi-k3 / minimax-M3 / doubao-seed-2-0-pro / gemini-3.5-pro); 4) `sources-pricing-official.ts` 新增 `EMBEDDED_DEEPSEEK_PRICING` (官方实测价内置, 直连失败时兜底 — prod nginx 未配 /api/official/deepseek 时价格仍正确); 5) cache key bump `-v3` (ranking/campaigns/pricing — 强制旧 cache 失效, 旧 cache 含 kimi-k2 等过时排名); 6) PricingBoard sourceLabel 加 'fallback'/'official-embedded' → "兜底" 琥珀 chip. 测试: isOldModel 新规则 case (旧 10 滤/新 7 留) + campaigns 分级 2 case (编造保留 0.5 / 同域 0.6 + trailing slash 0.7) + EMBEDDED 1 case + PricingBoard fallback 2 case; qwen3-max 断言 ×4 → qwen3.8-max-preview; cache key 断言同步 -v3. handoff frontmatter v1.1.20 → v1.1.23, ai_modified_count 15→16, §6 加本行 | 2026-08-01 晚用户反馈 3 项 Infra 问题 + 明确 "白名单容易过时, 最好不要用, 联网找最新的" — 数据新鲜度靠搜索链路 (三源 searchAll + OpenRouter 候选池 + 官方直连), 硬编码名单仅作最后防线 | vitest 904 passed (899 → 904, +5) + typecheck + lint 全绿 | 否 (L2 模块内: 新增 EMBEDDED_DEEPSEEK_PRICING export (仅内部 getLlmPricing 用), FALLBACK 行为更新 (meta.source 语义变化, UI chip 已同步), 对外 getLlmPricing/getLlmCampaigns 签名不变; cache key 变化仅影响本地缓存) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.24 Infra 联网链路稳定性 (v1.1.23 后仍大量兜底 — 定位到 LLM 链路输出 0 行, 非过滤层)**: 1) 新增 `chatJSONWithLenientRetry<T>()` — LLM JSON 输出空数组时追加**宽松指令重试一次** (允许基于确定已知的公开事实输出, 数量少但真实, UI 低置信徽章兜底), 根治 "真实性>数量" prompt 在搜索上下文不足时返空 → 硬编码兜底; 2) campaigns/pricing `maxTokens` 4000/3000 → **6000** (防截断 — v1.1.21 事件层实测 3000 截断, Infra prompt 更长风险更高; 与 ranking 对齐); 3) 空输出诊断日志移入 helper (dump raw 前 300 字, `?debug=*` 可定位截断/格式); 4) `sources-pricing-openrouter.ts` `OPENROUTER_API_URL` 直连 `https://openrouter.ai/api/v1/models` → 相对路径 `/api/openrouter` (vite proxy / nginx 反代 — 国内直连常失败 → 海外价格路恒空 → 兜底); 5) vite.config.ts + /api/openrouter proxy; 6) scripts/README.md §2.1 重写为 **nginx 反代完整清单** (7 组 location: ark chat / bocha / tavily / openrouter / official-deepseek / rss×2 + curl 校验 + "返回 HTML = location 未生效 → 静默兜底" 排查). 测试: 3 处空数组 mock → mockResolvedValue (宽松重试二次调用) + 新增 "第一次空 → 宽松重试拿数据 (confidence 0.5)" case. handoff frontmatter v1.1.23 → v1.1.24, ai_modified_count 16→17, §6 加本行 | 2026-08-01 深夜 v1.1.23 部署后用户反馈 "厂商活动全部兜底 / 价格大量兜底" — 白名单已放宽仍兜底 → 根因在 LLM 输出 (截断或搜索不足返空) + OpenRouter 直连不可达 | vitest 905 passed (904 → 905, +1) + typecheck + lint 全绿 | 否 (L2 模块内: 新增 chatJSONWithLenientRetry 内部函数, maxTokens 常量提升, OpenRouter URL 常量改相对路径 (浏览器侧, 依赖 vite/nginx proxy — dev/prod 配置已同步), 对外接口不变) |

## 7. 待办

- [ ] M5 UI: Settings 页面加 "Refresh pricing" 按钮, 调用 `getXxxPricing` + `detectPriceChanges`
- [ ] M4 storage: 历史价格快照 (替换 v1 baseline 写死), 配合 `detectPriceChanges` 算真 Δ
- [ ] v2: `runArkCli` 改 HTTP API 直连火山方舟 (绕过 CLI 限制); `fetchMinimaxPricing` 抓真页 或 用户手输
- [ ] v2: `delta` 字段拆为 `DeltaRecord { input?, output? }` (走 §10.11)
- [ ] v2: `Source.postProcess` 钩子 / `PricingSource` interface, 让 pricing 模块正式接 `Source.fetch`
- [ ] v3: 价格变化通知 (Settings 加 ON / OFF, 走 M0 + system notification API)
- [ ] v1.1.5 后续: DAILY_LLM_CALL_LIMIT 60 临界观察, 6 次全刷/天, v2 视情况放宽到 80 或加 cost-aware 自适应
- [ ] v1.1.5 后续: OLD_MODEL_PATTERNS 白名单 (新系列 `stepfun-2` / `llama-3` 需手动加白)
- [ ] v1.1.5 后续: 诊断日志加 `import.meta.env.DEV` 包裹 (生产不噪音)
- [ ] v1.1.5 后续: FALLBACK_CAMPAIGNS / FALLBACK_PRICING 季度更新 (硬编码会过期, 走 GitHub issue 提醒)
- [ ] v1.1.5 后续: 过滤后 0 也走 FALLBACK 逻辑 (当前只查 LLM 原始 rowCount=0)
- [ ] v1.1.5 后续: RANKING_USER_TEMPLATE 加 model 版本号 regex 强校验 (e.g. `^claude-?\d+(\.\d+)?$` 拒绝 `claude-4`)
- [ ] v1.1.5 后续: campaign link 兜底到搜索结果第一条时, 加 UI 提示"非官方页"

---

## 自检清单 (M2c 完成后)

```
✅ §2 对外接口 与 3 个文件 export 一致
✅ §3 实现摘要 概述关键技术决策 (runArkCli 浏览器 fallback / hardcoded baseline / fixture 摊平策略)
✅ §4 已知坑 列 7 大类 (arkcli limit / PricingRecord ≠ RawItem / delta 单字段 / 写死 / 摊平策略 / vitest / v1.1.2 已知坑 / v1.1.5 已知坑)
✅ §5 调试入口 路径齐全 (URL ?debug=* / ?mock=sources / 3 个测试文件)
✅ §6 AI 修改记录 1 行 (本次完成)
✅ §7 待办 14 条 (含 M4/M5/v2/v3/v1.1.5 后续路线)
✅ 3 套单测目标 ≥ 80% 覆盖, 含 mock path / arkcli fallback / 价格变化 Δ 计算
✅ v1.1.5: sources-ranking-llm.test.ts 17 case (旧 11 + 新 6: 5 search query / 4 search query / fallback campaigns / fallback pricing / 宽松 link / 只有 inputPrice / 老模型过滤)
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑本模块测试
npx vitest run tests/unit/lib/sources-ranking-llm.test.ts

# 2) 跑全套测试 (确保没破坏 M0/M1/M2a/M2b)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.1.9 (2026-07-21, v1.1.8 + v1.1.9 两轮迭代)
>
> **M2 序列全完成**: M2a + M2b + M2c — 数据源层全部到位 (6 直接源 + 1 联网源 + 2 价格源 = 9 source)
>
> **下一步**: M2c v1.1.9 已上线, M7 v1.1.8 + M9 v1.1.5 同步上线 (7:3 强制 + 每厂商 2 模型过滤已加)
>
> **关联**: PRD v1.4 §4.1 L2 监控 · §8.3 L2 pricing 专用抓取 · §10.11 接口变更协议 · proposal `2026-07-21-infra-ranking-v5.md` v1.1.8 + v1.1.9 (supersedes v4)
