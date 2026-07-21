# Intelligence Pipeline v2 - 事件层 + 三源融合 + LLM/Embedding 聚类

- status: **pending** (等用户审阅拍板)
- decided_by: (待定)
- proposed_at: 2026-07-21
- proposed_by: Claude Sonnet 4.6
- severity: **L4** (走 PRD §10.15 全局评审协议 - 改模块依赖图 + 新增 5+ 模块 + 新增跨模块类型)
- related:
  - `docs/proposals/2026-07-14-infra-ranking-v4.md` (v1.1.5 ranking 机制, v2 复用其 LLM-driven 模式)
  - `docs/proposals/2026-07-17-prod-cors-relative-url.md` (prod CORS 相对路径, v2 复用)
  - 圣经 v1.2 §F 情报生命周期 (11 步, v1 只做了 1/5/7/8/9, v2 补 2/3/4/6/10)
  - PRD v1.5 §4.1 情报采集 / §4.2 情报解析 / §10.11 §10.15 协议

---

## 0. TL;DR (3 句话)

**问题**: 当前 v1.1.7 架构 = RSS + 豆包搜索 + LLM 分类,本质上是"文章级"情报系统,踩中"搜索≠情报 / Query 太宽 / 无源权重 / 无事件合并 / 让 LLM 负责发现"5 个坑。

**方案**: 引入"事件层"(Event Layer) + "三源融合"(豆包 + RSS 镜像 + Tavily) + "LLM 抽 entity + embedding 聚类",把情报链路从「文章 → 分类 → 日报」升级为「候选 → 聚类 → 事件 → 评估 → 日报」。

**代价**: 新增 6 个 lib 文件 (~1500 行) + 改 5 个现有文件 + 新增 Tavily 依赖 + 1 个新 task (`embedding`)。工期 5-7 天。

---

## 1. 背景诊断: 当前架构踩中的 5 个坑

### 1.1 现状回顾 (v1.1.7)

```
当前链路 (intel.store.triggerFetch):
  3 源 (github + llm-search + blogs)
    -> 顺序 await fetch (失败不阻塞)
    -> enqueueRawItem (URL 去重 + 32 条上限)
    -> consumeBatch(32) -> classifyIntel (Minimax summary + Ark score)
    -> setCachedIntel (一条 IntelItem = 一篇文章)
    -> loadFromStorage (7 天)
    -> BriefView 渲染 Today's Pick Top 1
```

**核心问题**: `IntelItem = 文章级`,1 篇文章 = 1 条情报,没有事件抽象。

### 1.2 5 个坑的诊断 (对照我们的实现)

| # | 坑 | 我们的实现 | 证据 |
|---|---|---|---|
| 1 | **搜索当采集** | `sources-llm-search.ts` 拿 7 条 -> 直接 classify | `llmSearchSource.fetch` 无聚合,直接 return RawItem[] |
| 2 | **Query 太宽** | `DAILY_PRODUCT_TEMPLATE.buildQuery` 堆 10 个关键词 | "AI LLM large language model Agent MCP model release..." = "AI最新消息" 升级版 |
| 3 | **无源权重** | `sources-blogs.ts` 4 源 perSource = ceil(8/4) = 2 条,一视同仁 | `BLOG_FEEDS` 无 weight 字段 |
| 4 | **无事件合并** | `IntelItem` 直接 = 文章 | `types/intel.ts` 无 `event_id` / `cluster_id` |
| 5 | **LLM 负责发现** | `classifyIntel` 看 title+snippet 就分类+评分 | `parser-classify.ts` 输入是 RawItem,不是 Event |

### 1.3 用户反馈触发

用户 2026-07-21 反馈: "搜索不是没有,而是信息密度和可信度不够。很多系统最后效果差,通常卡在搜索链路设计问题。" + "现在没有外网,只有内网搜索"。

→ 架构层问题,不是模型问题。换豆包/Kimi/GPT/Claude 都解决不了,必须改链路。

---

## 2. 三层架构设计

### 2.1 旧 vs 新链路对比

```
v1.1.7 (旧):
  RSS + 豆包搜索 (3 源)
    ↓
  RawItem[] (文章级)
    ↓
  classifyIntel (LLM 分类+评分, 32 条 batch)
    ↓
  IntelItem[] (文章级情报)
    ↓
  BriefView Top 1

v2 (新):
  三源融合 (豆包 + RSS镜像 + Tavily)        ← Layer 0: 采集
    ↓
  RawItem[] (候选, 含 source_weight)
    ↓
  clusterEvents (LLM 抽 entity + embedding 聚类)  ← Layer 1: 事件发现
    ↓
  EventCandidate[] (事件级, 多源关联)
    ↓
  rankEvents (LLM 评估事件价值 + 事实交叉验证)     ← Layer 2: 事件评估
    ↓
  Event[] (Top N by impact, confidence)
    ↓
  BriefView 渲染 (事件卡, 不是文章卡)
```

### 2.2 Layer 0: 三源融合 (采集层)

#### 2.2.1 三源职责

| 源 | 角色 | 优势 | 限制 |
|---|---|---|---|
| **豆包 web_search** (内网可达) | 实时广覆盖 | 国内访问稳,无需外网 | query 必须精准,否则返回营销号 |
| **自维护 RSS 镜像** | 权威官方源 | 可信度高,有发布时间 | 需自己维护镜像列表 |
| **Tavily API** | AI 搜索 API,专为 AI agent 设计 | 返回结构化结果,质量高于通用搜索 | 需 API key,可能要外网 |

#### 2.2.2 三源职责划分 (避免重复)

```
豆包 web_search  -> 实时事件兜底 (突发新闻 / 当天动态)
RSS 镜像          -> 权威官方源 (openai/anthropic/deepmind/arxiv/huggingface)
Tavily            -> AI 友好结构化搜索 (复杂查询 / 学术 / GitHub trending)
```

#### 2.2.3 新文件: `lib/sources-tavily.ts`

```ts
// Tavily API 客户端 (专为 AI agent 设计的搜索 API)
// https://tavily.com - 返回结构化 { query, results: [{ title, url, content, score }] }
// 配额: free 1000 calls/月, 付费 $30/月 4000 calls

export interface TavilyResult {
  title: string
  url: string
  content: string  // 比通用搜索的 snippet 更详细
  score: number    // 0-1, Tavily 内部相关性分
  published_date?: string
}

export const tavilySourceConfig: SourceConfig = {
  id: 'tavily',
  interval: { hours: 6 },
  enabled: () => Boolean(import.meta.env.VITE_TAVILY_API_KEY),
  maxItems: 8,
  mockPath: '/tests/mocks/sources/tavily-mock.json'
}

export const tavilySource: Source  // 实现 Source 接口
export async function fetchTavily(query: string, maxResults?: number): Promise<TavilyResult[]>
```

**关键**:
- `VITE_TAVILY_API_KEY` 环境变量驱动,无 key 自动 `enabled: false`
- Tavily 返回的 `score` 直接作为初始 `source_weight` 的一部分
- 走相对路径 `/api/tavily` (prod nginx 反代, dev vite proxy),不直连

#### 2.2.4 新文件: `lib/rss-mirror.ts` (RSS 镜像源管理)

```ts
// 自维护 RSS 镜像 - 权威官方源, 国内可达性靠 nginx 反代
// 区别于 sources-blogs.ts (4 源聚合), rss-mirror 聚焦"官方一手"

export interface RssMirrorFeed {
  id: string
  url: string               // 相对路径 /api/rss/{id}, prod 走 nginx 反代
  vendor: string            // 'openai' | 'anthropic' | 'deepmind' | 'arxiv' | 'huggingface'
  sourceType: 'official' | 'paper' | 'repo'
  weight: number            // 1-10, 直接进 source_weight
  proxyUpstream: string     // nginx 反代上游 (e.g. 'https://openai.com/blog/rss.xml')
}

export const RSS_MIRROR_FEEDS: readonly RssMirrorFeed[] = [
  { id: 'openai',      vendor: 'openai',     sourceType: 'official', weight: 10, ... },
  { id: 'anthropic',   vendor: 'anthropic',  sourceType: 'official', weight: 10, ... },
  { id: 'deepmind',    vendor: 'deepmind',   sourceType: 'official', weight: 10, ... },
  { id: 'arxiv-cs.AI', vendor: 'arxiv',      sourceType: 'paper',    weight: 9,  ... },
  { id: 'hf-trending', vendor: 'huggingface',sourceType: 'repo',     weight: 8,  ... },
  // ...
] as const

export const rssMirrorSource: Source
```

**关键**:
- 与 `sources-blogs.ts` (媒体聚合) 共存,职责不同: rss-mirror = 官方一手, blogs = 媒体二次加工
- weight 字段直接进 source_weight, 不再一视同仁
- prod CORS 走 nginx 反代 (复用 `2026-07-17-prod-cors-relative-url.md` 方案)

#### 2.2.5 改: `sources-search-templates.ts` (Query 窄化)

**旧** (1 个宽模板):
```ts
DAILY_PRODUCT_TEMPLATE.buildQuery = () =>
  `${today} AI LLM large language model Agent MCP model release product launch API SDK framework open source GitHub benchmark`
```

**新** (4 个窄模板, 每个 site 限定):

```ts
export const NARROW_QUERY_TEMPLATES: SearchTemplate[] = [
  {
    id: 'openai-official',
    description: 'OpenAI 官方动态',
    template: 'site:openai.com new model release announcement {month}',
    buildQuery: () => `site:openai.com new model release announcement ${currentMonthLabels().en}`,
    toRawItems: withWeight(10, 'official', 'openai')
  },
  {
    id: 'anthropic-official',
    description: 'Anthropic 官方动态',
    template: 'site:anthropic.com news Claude release {month}',
    buildQuery: () => `site:anthropic.com news Claude release ${currentMonthLabels().en}`,
    toRawItems: withWeight(10, 'official', 'anthropic')
  },
  {
    id: 'arxiv-papers',
    description: 'arXiv AI 论文',
    template: 'arxiv cs.AI cs.LG {month} LLM agent benchmark',
    buildQuery: () => `arxiv cs.AI cs.LG ${currentMonthLabels().en} LLM agent benchmark`,
    toRawItems: withWeight(9, 'paper', 'arxiv')
  },
  {
    id: 'hf-trending',
    description: 'HuggingFace 新模型',
    template: 'site:huggingface.co new model trending {month}',
    buildQuery: () => `site:huggingface.co new model trending ${currentMonthLabels().en}`,
    toRawItems: withWeight(8, 'repo', 'huggingface')
  }
]
```

**关键**:
- `withWeight(weight, type, vendor)` helper: 包装 `toRawItems`,自动给 RawItem.meta 注入 `source_weight` / `source_type` / `vendor`
- 保留 `DAILY_PRODUCT_TEMPLATE` 作为兜底 (营销号风险高, 但覆盖面广)
- `currentMonthLabels().en` 复用 `sources-ranking-llm.ts` 已有函数 (避免重复)

### 2.3 Layer 1: 事件发现 (聚类层)

#### 2.3.1 新文件: `lib/source-weights.ts`

```ts
// 来源可信度评分 (解决坑 #3)
// 三层加权: 静态权重 (source_type) × 动态分 (Tavily score / search rank) × 时间衰减

export type SourceType = 'official' | 'paper' | 'repo' | 'media' | 'social' | 'aggregator'

export interface SourceWeightRule {
  type: SourceType
  baseWeight: number         // 1-10, 静态 (官方=10, 论文=9, repo=7, 媒体=5, social=3, aggregator=4)
  description: string
}

export const SOURCE_TYPE_WEIGHTS: Record<SourceType, SourceWeightRule> = {
  official:    { baseWeight: 10, description: '官方博客 (openai/anthropic/deepmind)' },
  paper:       { baseWeight: 9,  description: '学术论文 (arxiv)' },
  repo:        { baseWeight: 7,  description: '代码仓库 (github/huggingface)' },
  media:       { baseWeight: 5,  description: '科技媒体 (leiphone/36kr/oschina)' },
  social:      { baseWeight: 3,  description: '社交平台 (twitter/zhihu)' },
  aggregator:  { baseWeight: 4,  description: '聚合站 (HN/reddit)' }
}

/**
 * 计算单条 RawItem 的综合权重
 * - baseWeight 来自 source_type (静态)
 * - dynamicScore 来自 Tavily score / search rank (动态, 0-1)
 * - timeDecay: 24h 内 = 1.0, 7 天 = 0.7, 30 天 = 0.4
 *
 * @returns 0-10 的综合权重, 用于 final_score 加权
 */
export function computeSourceWeight(
  sourceType: SourceType,
  dynamicScore: number,
  publishedAt: string
): number {
  const base = SOURCE_TYPE_WEIGHTS[sourceType].baseWeight
  const decay = computeTimeDecay(publishedAt)  // 0.4-1.0
  // 综合: base * 0.6 + dynamic * 10 * 0.4, 再乘时间衰减
  return (base * 0.6 + dynamicScore * 10 * 0.4) * decay
}
```

#### 2.3.2 新文件: `lib/event-cluster.ts` (核心)

```ts
// 事件聚类 - 解决坑 #4 (100 篇文章 = 5 个事件)
// 算法 (用户决策 B): LLM 抽 entity + embedding 聚类

import type { RawItem, IntelItem } from '@/types/intel'
import type { Entity } from '@/types/event'  // 新 types

export interface EventCandidate {
  id: string                    // 'evt-' + uuid
  signature: string             // 聚类 key (见 §2.3.4)
  title: string                 // LLM 生成的事件标题 (e.g. "GPT-5 发布")
  summary: string               // LLM 合并多源后的描述
  sources: Array<{              // 关联的文章 (≥2 才能晋升为 event)
    raw: RawItem
    weight: number
    snippet: string
  }>
  entities: Entity[]            // 抽取的实体 (model/vendor/action/date)
  embedding: number[]           // 768-dim (Minimax embe-1) 或 1024-dim (Tavily)
  first_seen: string
  last_updated: string
  source_count: number          // = sources.length
  source_types: Set<SourceType> // 多源类型覆盖度 (official+media > media+media)
  confidence: number            // 0-1, 见 §2.3.5
}

/**
 * 主入口: 把 RawItem[] 聚类成 EventCandidate[]
 *
 * 步骤:
 * 1. LLM 抽 entity: 32 条 -> LLM -> [{ title, entities: {model, vendor, action, date} }]
 *    走新 task 'entity_extract', 1 次调用 (batch), Minimax 路由
 * 2. 生成 signature: hash(canonicalTitle + model + vendor + action + month)
 *    - canonicalTitle: 去标点 + 转小写 + 去 vendor 名
 *    - 同 signature = 同事件
 * 3. Embedding 聚类 (兜底, signature 漏的):
 *    - 32 条 -> Minimax embedding API -> 32 个向量
 *    - cosine similarity > 0.85 -> 合并
 * 4. 合并: 同 signature 或 sim > 0.85 的 RawItem 合并为 EventCandidate
 * 5. 过滤: source_count < 2 的不晋升为 event (单源未验证, 保留待后续)
 *
 * @returns EventCandidate[] (已合并, 已过滤单源)
 */
export async function clusterEvents(
  raws: RawItem[],
  traceId: string
): Promise<EventCandidate[]>
```

#### 2.3.3 新文件: `lib/llm-embedding.ts` (Embedding 接口)

```ts
// Minimax Embedding 接口 (新增 task 'embedding')
// Minimax embe-1 模型, 768-dim, ¥0.0005/千token (Plan 内免费)
// 用于 event-cluster.ts 的 cosine 聚类兜底

export interface EmbeddingRequest {
  texts: string[]               // 批量, 最多 32 条
  model?: string                // 默认 'embe-1'
}

export interface EmbeddingResponse {
  embeddings: number[][]        // [n_texts][768]
  usage: { total_tokens: number }
}

export async function embedTexts(req: EmbeddingRequest, traceId: string): Promise<EmbeddingResponse>

// 辅助: cosine similarity
export function cosineSim(a: number[], b: number[]): number

// 辅助: 找出 sim > threshold 的对
export function findSimilarPairs(
  embeddings: number[][],
  threshold: number  // 默认 0.85
): Array<[i: number, j: number, sim: number]>
```

**路由新增** (`llm-router.ts` ROUTE_TABLE):
```ts
embedding: { provider: 'minimax', model: 'embe-1', reasoning: '量大, 走 Minimax' }
```

#### 2.3.4 signature 算法 (LLM + 规则混合)

```ts
// 签名生成: 让同事件文章归到同一 cluster
//
// 算法:
//   canonicalTitle = removePunct(lowercase(removeVendorName(title)))
//   signature = hash(canonicalTitle + '|' + model + '|' + vendor + '|' + action + '|' + month)
//
// 例子 (3 篇不同文章):
//   "OpenAI 发布 GPT-5" -> sig = "gpt5|gpt-5|openai|release|2026-07"
//   "GPT-5 正式上线, 支持 1M context" -> sig = "gpt5|gpt-5|openai|release|2026-07"
//   "Anthropic 推出 Claude Opus 5" -> sig = "claudeopus5|claude-opus-5|anthropic|release|2026-07" (不同事件)
//
// action 枚举: 'release' | 'announce' | 'update' | 'price_drop' | 'price_raise' | 'paper' | 'funding' | 'hire' | 'other'

export function computeSignature(
  canonicalTitle: string,
  entities: Entity,
  publishedAt: string
): string
```

#### 2.3.5 confidence 计算 (多源验证)

```ts
// 置信度 = 多源验证程度, 解决坑 #4 的"单源容易被骗"
//
// 公式:
//   baseConfidence = min(source_count / 3, 1)          // 3 源即满分
//   typeBonus = source_types.size >= 2 ? 0.2 : 0       // 跨类型验证 (official+media) 加分
//   officialBonus = source_types.has('official') ? 0.1 : 0  // 有官方源 +0.1
//   confidence = min(baseConfidence + typeBonus + officialBonus, 1)
//
// 例子:
//   3 个媒体源报同一事件 -> 1.0 + 0 + 0 = 1.0  (但 typeBonus=0, 实际 0.8)
//   1 官方 + 2 媒体 -> 0.67 + 0.2 + 0.1 = 0.97  ✅ 高置信
//   1 官方 -> 0.33 + 0 + 0.1 = 0.43  (单官方, 仍待验证)

export function computeConfidence(candidate: EventCandidate): number
```

### 2.4 Layer 2: 事件评估 (判断层)

#### 2.4.1 新文件: `lib/event-ranker.ts`

```ts
// 事件价值评估 - LLM 只负责"判断"不负责"发现" (解决坑 #5)
// 输入: EventCandidate[] (已聚类, 已过滤单源)
// 输出: Event[] (带 impact + recommendation, Top N)

import type { EventCandidate } from './event-cluster'

export interface Event extends EventCandidate {
  category: IntelCategory       // L0-L4
  impact: {
    model: number               // 1-10
    tool: number
    cost: number
    ecosystem: number
  }
  impact_score: number          // 加权 0.4*model + 0.3*tool + 0.2*cost + 0.1*ecosystem
  final_score: number           // impact_score * 0.7 + source_weight_avg * 0.3 (源权重融入)
  why_it_matters: string        // LLM 生成, 100-200 字
  recommendation: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
  timeframe: 'today' | 'this_week' | 'this_month' | 'watch'
  evaluated_at: string
}

/**
 * 主入口: 把 EventCandidate[] 评估成 Event[]
 *
 * 步骤:
 * 1. LLM 评估 (batch 10): 输入 10 个 EventCandidate 的 summary + entities + source_count
 *    输出: { category, impact, why_it_matters, recommendation, timeframe }
 *    走新 task 'event_rank' (类似 score, 但输入是事件不是文章)
 * 2. final_score 计算: impact_score * 0.7 + avg(sources.weight) * 0.3
 * 3. 排序: 按 final_score desc
 * 4. Top N (默认 10): 返回 Top 10 作为 Daily Brief 候选
 *
 * @returns Event[] 按 final_score desc 排序, 截 Top N
 */
export async function rankEvents(
  candidates: EventCandidate[],
  opts: { traceId: string; topN?: number }
): Promise<Event[]>
```

#### 2.4.2 路由新增 (llm-router.ts)

```ts
const ROUTE_TABLE: Record<LLMTask, RouteDecision> = {
  // ... 现有 9 个 task ...
  entity_extract: { provider: 'minimax', model: 'MiniMax-M3', reasoning: '抽 entity, 量大走 Minimax' },
  event_rank:     { provider: 'ark',     model: 'glm-5.2',    reasoning: '事件评估, 质高走 Ark (类似 score)' },
  embedding:      { provider: 'minimax', model: 'embe-1',     reasoning: 'embedding, 量大走 Minimax' }
}
```

### 2.5 Schema 变更 (types/)

#### 2.5.1 新文件: `types/event.ts`

```ts
// 事件层类型 (v2 新增, 不破坏现有 IntelItem)

import type { RawItem, IntelCategory } from './intel'
import type { SourceType } from '../lib/source-weights'

export interface Entity {
  model?: string           // 'GPT-5' | 'Claude Opus 5' | 'DeepSeek V4'
  vendor?: string          // 'openai' | 'anthropic' | 'deepseek'
  action?: 'release' | 'announce' | 'update' | 'price_drop' | 'price_raise' | 'paper' | 'funding' | 'hire' | 'other'
  date?: string            // ISO 8601
  version?: string         // '5.0' | '4.1'
  benchmark?: string[]     // ['SWE-bench 78%', 'MMLU 92%']
}

export interface EventCandidate {
  id: string
  signature: string
  title: string
  summary: string
  sources: Array<{
    raw: RawItem
    weight: number
    snippet: string
  }>
  entities: Entity
  embedding: number[]
  first_seen: string
  last_updated: string
  source_count: number
  source_types: SourceType[]
  confidence: number
}

export interface Event extends EventCandidate {
  category: IntelCategory
  impact: {
    model: number
    tool: number
    cost: number
    ecosystem: number
  }
  impact_score: number
  final_score: number
  why_it_matters: string
  recommendation: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
  timeframe: 'today' | 'this_week' | 'this_month' | 'watch'
  evaluated_at: string
}

// 兼容字段: IntelItem 加 optional event_id (走 §10.11 L3 扩展, 不破坏现有)
// declare module './intel' {
//   interface IntelItem {
//     event_id?: string  // v2: 关联到 Event.id
//   }
// }
```

#### 2.5.2 兼容现有 IntelItem

**关键**: v2 不删除 IntelItem,只是新增 Event 层。IntelItem 仍保留,作为"原始文章级情报"。

```
v2 双层模型:
  Event[] (事件级, Top N, Daily Brief 渲染)
    ↓ sources.raw
  IntelItem[] (文章级, IndexedDB 保留, InsightDetailView 用)
```

UI 层 BriefView 改用 Event,InsightDetailView 仍用 IntelItem (单文章详情)。

### 2.6 新依赖图 (PRD §10.15 要求画)

```
旧 (v1.1.7):
  sources-{github,blogs,llm-search}
    ↓
  RawItem[]
    ↓
  storage-queue (M4)
    ↓
  parser-classify (M3) → IntelItem[]
    ↓
  storage-cache (M4)
    ↓
  intel.store (M8) → BriefView

新 (v2):
  sources-{github,blogs,llm-search,tavily,rss-mirror}      ← Layer 0: 采集 (5 源)
    ↓
  RawItem[] (含 source_weight meta)
    ↓
  source-weights.computeSourceWeight                        ← 加权
    ↓
  event-cluster.clusterEvents                               ← Layer 1: 事件发现
    ├─ llm-embedding.embedTexts  (cosine 兜底)
    └─ entity_extract (新 task, Minimax)
    ↓
  EventCandidate[] (多源关联, 已过滤单源)
    ↓
  event-ranker.rankEvents                                   ← Layer 2: 事件评估
    └─ event_rank (新 task, Ark)
    ↓
  Event[] (Top N, with impact + recommendation)
    ↓
  storage-cache (扩展: 存 Event)                             ← M4 扩展
    ↓
  intel.store (扩展: triggerFetch 走 event 流程)            ← M8 改
    ↓
  BriefView (改: 渲染 EventCard 不是 IntelCard)             ← M9 改
```

**新增模块** (5 个 lib + 1 个 types):
- `lib/source-weights.ts` (新)
- `lib/sources-tavily.ts` (新)
- `lib/rss-mirror.ts` (新)
- `lib/llm-embedding.ts` (新)
- `lib/event-cluster.ts` (新)
- `lib/event-ranker.ts` (新)
- `types/event.ts` (新)

**改动模块** (5 个):
- `lib/sources-search-templates.ts` (改: 拆 4 窄模板 + withWeight helper)
- `lib/llm-router.ts` (改: 加 3 新 task)
- `lib/llm-minimax/` (改: 加 embedding 接口)
- `lib/storage-cache.ts` (改: 加 Event 存取, 兼容 IntelItem)
- `stores/intel.store.ts` (改: triggerFetch 走 event 流程, 但保留旧 classify 兜底)
- `views/BriefView.vue` (改: 渲染 EventCard)

**新增 types** (1 个):
- `types/event.ts`

---

## 3. 实施范围 (~10 文件新增 + 5 改, ~1800 行)

### 3.1 新增文件 (10 个)

| 文件 | 行数 | 说明 |
|---|---|---|
| `src/lib/source-weights.ts` | ~80 | 来源权重表 + computeSourceWeight |
| `src/lib/sources-tavily.ts` | ~150 | Tavily API 客户端 |
| `src/lib/rss-mirror.ts` | ~200 | RSS 镜像源管理 |
| `src/lib/llm-embedding.ts` | ~120 | Minimax embedding 接口 |
| `src/lib/event-cluster.ts` | ~250 | 事件聚类主逻辑 |
| `src/lib/event-ranker.ts` | ~180 | 事件评估 |
| `src/types/event.ts` | ~80 | Event 类型定义 |
| `src/components/intel/EventCard.vue` | ~120 | 事件卡片 (替代 IntelCard 在 BriefView) |
| `tests/unit/lib/source-weights.test.ts` | ~80 | 权重计算测试 |
| `tests/unit/lib/event-cluster.test.ts` | ~200 | 聚类测试 (含 LLM mock) |
| `tests/unit/lib/event-ranker.test.ts` | ~150 | 评估测试 |
| `tests/unit/lib/llm-embedding.test.ts` | ~100 | embedding 接口测试 |

### 3.2 改动文件 (5 个)

| 文件 | 改动 | L 级 |
|---|---|---|
| `src/lib/sources-search-templates.ts` | 拆 4 窄模板 + withWeight helper, 保留 DAILY/WEEKLY 兜底 | L2 (模块内扩展) |
| `src/lib/llm-router.ts` | ROUTE_TABLE 加 3 个 task (entity_extract / event_rank / embedding) | L2 |
| `src/lib/llm-minimax/adapters/request.ts` + `response.ts` | 加 embedTexts 实现 | L2 (adapters/ 内部) |
| `src/lib/storage-cache.ts` | 加 setCachedEvent / getEventsInRange / getTopEventsByScore (兼容现有 IntelItem 接口) | L2 (扩展) |
| `src/stores/intel.store.ts` | triggerFetch 走 event 流程, 但保留 classify 兜底 (feature flag `?legacy=classify`) | L3 (改调度逻辑) |
| `src/views/BriefView.vue` | 渲染 EventCard, fallback 到 IntelCard (legacy 模式) | L2 |

### 3.3 配置变更

#### `vite.config.ts` (dev proxy 加 2 个)

```ts
server: {
  proxy: {
    // ... 现有 6 个 ...
    '/api/tavily': {
      target: 'https://api.tavily.com',
      changeOrigin: true,
      rewrite: (p) => p.replace(/^\/api\/tavily/, '')
    },
    '/api/rss-mirror': {
      // 不需要 proxy, rss-mirror 走自己的 /api/rss/{id} 路径
      // 由 nginx 反代到具体 RSS 上游
    }
  }
}
```

#### `.env` 新增

```bash
# Tavily API (https://tavily.com, 注册免费 1000 calls/月)
VITE_TAVILY_API_KEY=tvly-xxxxx
```

#### nginx 配置 (prod, 用户手动加)

完整配置文件: `docs/deploy/nginx-v2-rss-tavily.conf.example`

```nginx
# Tavily API
location /api/tavily/ {
    proxy_pass https://api.tavily.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host api.tavily.com;
}

# RSS 镜像 (4 个官方源, Anthropic RSS 已下线改用 Tavily 抓)
location = /api/rss/openai {
    proxy_pass https://openai.com/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host openai.com;
}
location = /api/rss/deepmind {
    proxy_pass https://deepmind.google/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host deepmind.google;
}
location = /api/rss/arxiv-cs.AI {
    proxy_pass http://export.arxiv.org/rss/cs.AI;
    proxy_set_header Host export.arxiv.org;
}
location = /api/rss/hf-trending {
    proxy_pass https://huggingface.co/blog/feed.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host huggingface.co;
}
```

**部署后验证**:
```bash
nginx -t  # 测试配置
nginx -s reload  # 重载
curl -I https://ai.yimingtalk.online/api/rss/openai  # 每个 location 都测
```

---

## 4. 实施步骤 (5-7 天, 按 Layer 分阶段)

### 阶段 1: Layer 0 采集层 (2 天)

**Day 1**: 来源权重 + Query 窄化
- [ ] 新建 `lib/source-weights.ts` (含 computeTimeDecay)
- [ ] 改 `sources-search-templates.ts`: 拆 4 窄模板 + withWeight helper
- [ ] 单测 `source-weights.test.ts`

**Day 2**: Tavily + RSS 镜像
- [ ] 新建 `lib/sources-tavily.ts` (含 mock)
- [ ] 新建 `lib/rss-mirror.ts` (含 mock)
- [ ] 单测 `sources-tavily.test.ts` / `rss-mirror.test.ts`
- [ ] vite.config.ts 加 2 个 proxy
- [ ] 用户配置 Tavily API key + nginx 5 个 RSS 块

### 阶段 2: Layer 1 事件发现 (2 天)

**Day 3**: Embedding 接口
- [ ] 改 `llm-minimax/adapters/`: 加 embedTexts
- [ ] 改 `llm-router.ts`: 加 3 个 task
- [ ] 新建 `lib/llm-embedding.ts` (cosine + findSimilarPairs)
- [ ] 单测 `llm-embedding.test.ts`

**Day 4**: 事件聚类
- [ ] 新建 `types/event.ts`
- [ ] 新建 `lib/event-cluster.ts` (clusterEvents + computeSignature + computeConfidence)
- [ ] 单测 `event-cluster.test.ts` (含 LLM mock + embedding mock)

### 阶段 3: Layer 2 事件评估 (1 天)

**Day 5**: 事件评估 + UI
- [ ] 新建 `lib/event-ranker.ts`
- [ ] 改 `storage-cache.ts`: 加 Event 存取
- [ ] 改 `intel.store.ts`: triggerFetch 走 event 流程 (feature flag)
- [ ] 新建 `components/intel/EventCard.vue`
- [ ] 改 `BriefView.vue`: 渲染 EventCard
- [ ] 单测 `event-ranker.test.ts` + `intel.store.test.ts` (event 流程)
- [ ] 端到端验证: `?debug=*` 看全链路 traceId

### 阶段 4: 上线 + 观察 (1 天)

**Day 6**: 部署 + 观察
- [ ] typecheck + lint + test 全过
- [ ] `npm run build` 产出 dist
- [ ] 部署到宝塔, curl 验证 `/api/tavily` `/api/rss/openai` 200
- [ ] 浏览器端 `?debug=*` 观察 1 个完整 fetch 流程
- [ ] 对比 v1 vs v2 的 Daily Brief 质量 (人工评估 3 天)

---

## 5. 风险评估 (PRD §10.11 要求)

| # | 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|---|
| R1 | **Tavily 外网不通** | 中 | 中 | `enabled: () => Boolean(VITE_TAVILY_API_KEY)`, 无 key 自动跳过; 兜底用豆包 + RSS 镜像 |
| R2 | **Minimax embedding API 改字段** | 低 | 中 | adapters/ 隔离, 只改 `response.ts`; 单测覆盖 |
| R3 | **LLM 抽 entity 出错率高** | 中 | 高 | signature 漏的由 embedding cosine 兜底; 双层防御 |
| R4 | **配额翻倍** (entity_extract + event_rank + embedding + 现有) | 高 | 高 | 见 §6 配额分析; 必要时砍 weekly 模板 |
| R5 | **聚类把不同事件合并** (false positive) | 中 | 中 | threshold 0.85 起步, 用户反馈后调; 保留 sources[] 可追溯 |
| R6 | **聚类把同事件拆开** (false negative) | 中 | 低 | 双层算法 (signature + embedding) 降低概率; 不影响其他事件 |
| R7 | **BriefView 改 EventCard 后旧数据丢失** | 中 | 高 | storage-cache 兼容 IntelItem; `?legacy=classify` feature flag 保留旧流程 |
| R8 | **Tavily free 1000 calls/月用完** | 中 | 低 | maxResults=8, 每天 2 fetch = 16 calls/天, 480/月, 余量 520 |
| R9 | **RSS 镜像某源挂了** (openai 历史换过 URL) | 中 | 低 | allSettled 兜底, 单源失败不影响; M2a §4.4 已知坑 |
| R10 | **Event schema 后续要扩** | 低 | 低 | optional 字段优先, 不破坏现有 |
| R11 | ** BriefView 渲染 EventCard 后用户不适应** | 中 | 中 | EventCard 设计保留 IntelItem 关键字段 (title/url/category/score), UX 平滑 |

---

## 6. 配额分析 (PRD §9 要求)

### 6.1 v2 新增 LLM 调用

| 操作 | Provider | 频率 | 单次 token | 月度 token |
|---|---|---|---|---|
| **entity_extract** (32 条 batch) | Minimax | 3 次/天 | ~2000 (in+out) | ~180k |
| **embedding** (32 条 × 768 dim) | Minimax | 3 次/天 | ~500 | ~45k |
| **event_rank** (10 个 event batch) | Ark | 3 次/天 | ~1500 | Ark ~135k (⚠️ 超 20k 配额!) |

### 6.2 配额风险评估

**Ark 严重超配额**:
- v1.1.7: Ark 月用 ~20k (score + weekly), 已打满
- v2 新增 event_rank: Ark 月 +135k, **总 155k, 超 20k 配额 7.75x**

**缓解方案** (3 选 1):

| 方案 | 描述 | 代价 |
|---|---|---|
| A | event_rank 改走 Minimax (不依赖 Ark) | 失去 Ark 的"质高"优势, 但配额可承受 |
| B | 升火山方舟 medium 档 (¥400/月, 200k token) | 多花钱, 但配额够 |
| C | event_rank 每天只跑 1 次 (而非 3 次), 月用 ~45k | 仍超 20k, 需配合 A |

**推荐**: A (event_rank 走 Minimax), 与 v1.1.1 weekly 改 Minimax 同款逻辑 (ArkCli 浏览器不可用 + 配额约束)。

### 6.3 v2 最终配额分配 (方案 A)

| Provider | v1.1.7 月用 | v2 新增 | v2 总计 | 配额 | 利用率 |
|---|---|---|---|---|---|
| **Ark** | ~20k (score + weekly) | 0 (event_rank 改 Minimax) | ~20k | 20k | 100% (维持) |
| **Minimax** | ~90k | +225k (entity_extract + embedding + event_rank) | ~315k | 6 亿 | 0.05% (远未满) |

**结论**: 方案 A 下, v2 配额健康, Ark 维持 100% 卡满, Minimax 余量海量。

---

## 7. 替代方案 (PRD §10.11 要求 ≥ 2 个)

### 方案 A: 完整 v2 (本 proposal)

- 3 层架构 (采集 / 事件 / 评估)
- 三源融合 (豆包 + RSS 镜像 + Tavily)
- LLM 抽 entity + embedding 聚类
- 工期 5-7 天, ~1800 行
- 收益: 从根上解决 5 个坑, Daily Brief 质量大幅提升
- 代价: 新增 6 lib + 改 5 文件, 1 个新依赖 (Tavily API)

### 方案 B: 渐进式 (先 Layer 0, 后 Layer 1+2)

- 第 1 周: 只做 Layer 0 (来源权重 + Query 窄化 + Tavily), 不动事件层
- 第 2 周: 观察效果, 决定是否上 Layer 1
- 第 3 周: 观察效果, 决定是否上 Layer 2
- 工期: 第 1 周 2 天, 后续看效果
- 收益: 快速验证, 风险低
- 代价: 只解决坑 #2 #3, 不解决 #4 #5 (核心问题)

### 方案 C: 最小改动 (只加来源权重)

- 只新建 `lib/source-weights.ts`, 在 classify 后加权 (llm_score * 0.7 + source_weight * 0.3)
- 工期 0.5 天
- 收益: 立即降低垃圾信息权重, 改动最小
- 代价: 不解决核心问题 (事件合并 + LLM 负责发现), 治标不治本

### 推荐: A (完整 v2)

**理由**:
1. 用户明确选 "全部 3 个一起做"
2. 5 个坑相互关联, 只解决部分效果有限 (e.g. 有源权重但无事件合并, 仍会 100 条文章 = 100 条情报)
3. 工期 5-7 天可接受, 配额方案 A 下不超限
4. v2 双层模型 (Event + IntelItem 兼容), 保留 v1 退路 (`?legacy=classify`)

---

## 8. L 级别判定 (PRD §10.9)

| 改动 | L 级 | 依据 |
|---|---|---|
| 新建 6 个 lib + 1 个 types | **L4** | 新增跨 3+ 模块的公共类型 (Event), 改模块依赖图 |
| 改 llm-router.ts (加 3 task) | L2 | 模块内扩展 (ROUTE_TABLE 加项) |
| 改 llm-minimax/adapters/ | L2 | adapters/ 内部 (M1 §10.8.2 明确 AI 主要改这里) |
| 改 storage-cache.ts (加 Event 存取) | L2 | 模块内扩展 (加新接口, 不改旧) |
| 改 intel.store.ts (triggerFetch 走 event 流程) | **L3** | 改 store 接口行为 (保留旧接口, 加新流程) |
| 改 BriefView.vue (EventCard) | L2 | view 内部 |
| 改 sources-search-templates.ts (4 窄模板) | L2 | 模块内扩展 |
| 改 vite.config.ts | **L4** | 改构建配置 (PRD §10.15 明确) |
| nginx 配置 | 非代码 | 部署基础设施 |
| 新增 Tavily 依赖 | **L4** | 新增外部 API 依赖 (M0 锁包原则的例外, 需用户拍板) |

**结论**: L4 级, 必须走 PRD §10.15 全局评审协议 -- 本 proposal 即为评审材料。

---

## 9. 验证方式

### 9.1 单元测试 (PRD §10.7 强制)

- `source-weights.test.ts`: baseWeight × dynamicScore × timeDecay 各分支
- `event-cluster.test.ts`: signature 算法 / cosine 阈值 / 多源验证 / 单源过滤
- `event-ranker.test.ts`: impact_score 加权 / final_score 计算 / Top N 排序
- `llm-embedding.test.ts`: embedTexts 调用 / cosine 计算
- `sources-tavily.test.ts`: API 调用 / mock 路径 / 失败兜底
- `rss-mirror.test.ts`: 多源并行 / 单源失败兜底 / weight 注入

### 9.2 集成测试

- `intelligence-pipeline-v2.test.ts`: RawItem[] -> clusterEvents -> rankEvents 全链路 (mock LLM)
- 对比 v1 vs v2 同输入下产出 (32 条文章 -> v1: 32 IntelItem vs v2: ~8 Event)

### 9.3 端到端验证 (用户跑)

```bash
cd G:\ai-hub-project\ai-hub

# 1) 全套测试
npm test

# 2) typecheck + lint
npm run typecheck
npm run lint

# 3) build
npm run build

# 4) 部署后验证
# 浏览器 https://ai.yimingtalk.online/?debug=*
# 观察 triggerFetch -> clusterEvents -> rankEvents 链路
# 对比 v1 (legacy) vs v2 (default) Daily Brief 质量
```

### 9.4 质量指标 (用户人工评估 3 天)

| 指标 | v1.1.7 基线 | v2 目标 |
|---|---|---|
| Daily Brief Top 1 信息密度 | "XX发布新模型" | "GPT-5 发布 + 多源验证 + impact" |
| 同事件重复条目数 | 3-5 条 | 1 条 (合并) |
| 单源未验证条目占比 | ~60% | < 20% |
| 官方源占比 (openai/anthropic) | ~10% | > 30% |
| LLM 误判 (营销号当大事) | 频繁 | 罕见 |

---

## 10. 决策记录 (实施时填)

> **状态: ✅ 用户已批准 (2026-07-21)** - Phase 1 开始实施

| # | 子决策 | 选项 | 选定 | 理由 |
|---|---|---|---|---|
| 1 | 升级路线 | A 完整 / B 渐进 / C 最小 | A | 用户拍板 "全部 3 个一起做" |
| 2 | 内网搜索方案 | A 豆包 / B 豆包+RSS / C 直接抓 / D 加 Tavily | **豆包 + RSS 镜像 + Tavily** | 用户拍板 (三源融合) |
| 3 | 事件聚类算法 | A 规则优先 / B 全 LLM+embedding / C 只去重 | B | 用户拍板 "高精度" |
| 4 | event_rank provider | A Ark / B Minimax (配额) | **B Minimax** (本 proposal 推荐) | Ark 超 20k 配额 7.75x, 改 Minimax |
| 5 | Tavily 依赖 | 引入 / 不引入 | 引入 (本 proposal 推荐) | 专为 AI agent 设计, 结构化结果, free 1000 calls/月够用 |
| 6 | Event vs IntelItem | Event 替代 / 双层共存 | 双层共存 (本 proposal 推荐) | 兼容 v1 数据, 保留退路 |
| 7 | BriefView 渲染 | EventCard 替代 / 双模式 | 双模式 (default v2, `?legacy=classify` v1) | 平滑过渡, 用户可对比 |
| 8 | Embedding 模型 | Minimax embe-1 / Tavily / 其他 | Minimax embe-1 (本 proposal 推荐) | 已有 Minimax 依赖, Plan 内免费 |

### Addendum (2026-07-21): 路由全切火山方舟 Agent Plan glm-5.2

> **状态: ✅ 用户已批准 (2026-07-21, Phase 5 后追加)**

用户决策: 废弃 Minimax M3, 所有 LLM task (chat + search + embedding) 全切火山方舟 agent plan:

- **chat 类 task** (summary/score/weekly/code/search/fallback/ranking/campaigns/pricing/entity_extract/event_rank) -> `ark` + `glm-5.2`
- **embedding** -> `ark` + `doubao-embedding-vision-250615` (多模态, 纯文本也支持)
- **search** -> 已有 `arkProvider.search()` (豆包 web_search), 路由表改 provider 即可

**原决策 #4 (event_rank 走 Minimax) 废弃** - agent plan 配额宽裕, 原 7.75x 担忧不再适用。
**原决策 #8 (embedding 走 Minimax embe-1) 废弃** - 改走 Ark doubao-embedding-vision-250615。

**Minimax adapter 保留** (`src/lib/llm-minimax/` 全目录, 84 个测试依赖) - 路由表不引用, 未来真要删走单独 cleanup PR。`VITE_MINIMAX_API_KEY` 保留作 fallback。

**实施文件** (5 步, 详见 `C:\Users\zym9855\.claude\plans\greedy-inventing-bubble.md`):
- `src/lib/llm-router.ts` - ROUTE_TABLE 全切 ark
- `src/lib/llm-embedding.ts` - 重写 Minimax -> Ark (endpoint/env/请求体 `input`/响应 OpenAI 格式/通用 Error)
- `src/types/llm.ts` + `src/types/event.ts` + `src/lib/event-cluster.ts` + `src/lib/event-ranker.ts` + `src/lib/llm-client.ts` - 注释更新
- `.env` - 新增 `VITE_ARK_EMBEDDING_MODEL=doubao-embedding-vision-250615`

**风险**:
1. doubao-embedding-vision-250615 纯文本效果未知 (vision 模型主要给图片+文本) - 效果差换 `doubao-embedding-text-240715` (改 .env 一个变量)
2. Ark agent plan embedding endpoint 假设 (`/api/ark/api/plan/v3/embeddings`) - 实测时第一个 embedding 调用会暴露
3. Ark 配额 - 全切后所有 task 用同一配额, 实测确认
4. Minimax adapter 保留的债务 - 未来 cleanup 需单独 PR

---

## 11. 关联文档

- `docs/proposals/2026-07-14-infra-ranking-v4.md` (v1.1.5 LLM-driven 模式, v2 复用)
- `docs/proposals/2026-07-17-prod-cors-relative-url.md` (prod CORS 相对路径, v2 复用)
- `docs/proposals/20260703-pricing-tier.md` (双源配额策略, v2 配额分析依据)
- 圣经 v1.2 §F 情报生命周期 (11 步, v2 补 2/3/4/6/10)
- PRD v1.5 §4.1 §4.2 §10.11 §10.15

---

## 12. 实施前置条件 (用户确认)

实施前需要用户:

1. **拍板本 proposal** (接受 / 拒绝 / 协商)
2. **决策 #4 (event_rank provider)**: 接受 Minimax 还是要升 Ark 档
3. **决策 #5 (Tavily)**: 是否引入 Tavily, 是否需要 API key (注册 https://tavily.com)
4. **决策 #6 (Event vs IntelItem)**: 接受双层共存还是单层替代
5. **配置准备**: Tavily API key + nginx 5 个 RSS 镜像块 (实施 Day 2 前)

---

> **本 proposal 是 L4 全局评审材料, 用户拍板后才实施。**
>
> 实施期间每个 Layer 完成 (Day 2 / Day 4 / Day 5) 写 handoff 更新 + session 记录。
>
> 实施完成后 CHANGELOG.md 顶层加 BREAKING CHANGE 标记。
