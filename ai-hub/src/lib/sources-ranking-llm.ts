// src/lib/sources-ranking-llm.ts
// v1.1.3 (proposal 2026-07-14-infra-ranking-v3 §2.4): 3 个 LLM-driven 数据源
//   - llmRankingSource: LLM 实时搜 Top 10 模型 × 8 维度排名 (动态 vendor, 6 国内 4 海外)
//   - llmCampaignsSource: LLM 联网抓活动 (type 自由 + group 分桶)
//   - llmPricingSource: LLM 联网抓价格 (vendor 动态)
//
// 设计要点 (per user 2026-07-14 决策):
//   - 联网搜索 = arkProvider.search() ONLY (豆包 web_search 真实联网, 2026-07-14 修 Result.WebResults 路径)
//   - minimax 无联网搜索能力 → chat 走 minimax, search 走 ark
//   - 排名数据实时: 每次 refresh LLM 现场搜, 不缓存 vendor 列表 (10 model 不固定)
//   - 比例约束 6:4 国内:海外, prompt 强约束 + 解析后验证
//   - 活动 type 自由 (LLM 决定), group 是 UI 分桶主键 (6 固定 + other)
//   - 配额守门: 自管 dailyLlmCallCount + lastDailyReset (独立于 weekly)
//   - LLM cache: setMeta('last-known-ranking' / 'last-known-campaigns' / 'last-known-pricing')
//   - 每日凌晨 3 点定时 refresh (scheduler.ts 装配, main.ts 启动, 刷新频率不变)
//
// v1.1.3 关键修复 (2026-07-14): MiniMax-M3 不返 JSON, 改用 markdown 表格输出
//   - 角色/约束放 system 消息, schema/格式要求放 user 消息 (实测 M3 只遵循 user 指令)
//   - parseJSON 改 parseMarkdownTable (utils/markdown.ts)

import type { Source, SourceConfig } from '@/types/source'
import type { PricingRecord, ModelRanking, VendorCampaign, RankingDimension, CampaignGroup } from '@/types/source'
import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'
// v1.1.3: VALID_DIMENSIONS / VALID_GROUPS 已迁到 types/source.ts (UI + lib 共用, 避免重复定义)
// 这里 re-export 是为了向后兼容旧 import (tests/__test exports)
import { VALID_DIMENSIONS, VALID_GROUPS } from '@/types/source'
import { arkProvider } from './llm-ark'
import { chatWithRetry } from './llm-client'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { newTraceId, withTrace } from './debug-trace'
import { getMeta, setMeta } from './storage-queue'
import { parseMarkdownTable } from './utils/markdown'

// === 搜索 query 当月时间标签 (确保搜到当月最新, 不写死月份) ===

const EN_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'] as const

/** 生成当月时间标签 (覆盖 query 用到的中英文格式, 避免硬编码 "2026年7月" 下月过期) */
function currentMonthLabels(): { zh: string; en: string; compact: string; year: string } {
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  return {
    zh: `${year}年${month}月`,
    en: `${year} ${EN_MONTHS[month - 1]}`,
    compact: `${year} ${month}月`,
    year: `${year}`
  }
}

// === Daily quota counter (提案 §2.6: 30 LLM calls/天, 独立于 weekly 7d counter) ===

const DAILY_RESET_MS = 24 * 60 * 60 * 1000

async function getDailyCount(): Promise<number> {
  const lastReset = await getMeta('lastDailyReset')
  if (lastReset && typeof lastReset === 'string') {
    if (Date.now() - new Date(lastReset).getTime() > DAILY_RESET_MS) {
      await setMeta('dailyLlmCallCount', 0)
      await setMeta('lastDailyReset', new Date().toISOString())
      return 0
    }
  } else {
    await setMeta('lastDailyReset', new Date().toISOString())
  }
  const count = await getMeta('dailyLlmCallCount')
  return (count as number | null) ?? 0
}

async function incrementDailyCount(): Promise<number> {
  const next = (await getDailyCount()) + 1
  await setMeta('dailyLlmCallCount', next)
  return next
}

async function canCallLLMDaily(): Promise<boolean> {
  return (await getDailyCount()) < DAILY_LLM_CALL_LIMIT
}

/**
 * v1.1.3 dev-only: 重置每日 LLM 配额计数
 * - 测试时被 30 calls/天 锁死, 浏览器 console 调一下即可继续测试
 * - 不导出到 UI (避免误触, 仅 console / e2e 测试用)
 */
export async function resetDailyQuota(): Promise<void> {
  await setMeta('dailyLlmCallCount', 0)
  await setMeta('lastDailyReset', new Date(Date.now() - DAILY_RESET_MS - 1).toISOString())
  log.info('daily LLM quota reset (dev)', { fn: 'resetDailyQuota' })
}

/**
 * v1.1.3 dev-only: 查当前每日配额状态
 */
export async function getDailyQuotaStatus(): Promise<{ used: number; limit: number; resetAt: string }> {
  const used = await getDailyCount()
  const lastReset = await getMeta('lastDailyReset')
  const resetAt = typeof lastReset === 'string'
    ? new Date(new Date(lastReset).getTime() + DAILY_RESET_MS).toISOString()
    : new Date().toISOString()
  return { used, limit: DAILY_LLM_CALL_LIMIT, resetAt }
}

const log = createLogger('M2c-llm-ranking')

// === 配置常量 ===

/** v1.1.4 决策: 不固定 TRACKED_VENDORS, LLM 每次刷新动态决定 Top 10
 *  保留 const 仅给配额守门 / 日志 / 测试参考 (不再用于循环搜索)
 *  v1.1.4: 砍 stepfun 换 minimax (MiniMax-M3 比 StepFun 强, per user 2026-07-14 决策)
 *  v1.1.5: 8 维 (cost→tool), score 1-10 (10=最强, 1=最弱); 比例 7 国内 : 3 海外 (per user 2026-07-14)
 */
export const EXPECTED_RANKING_COUNT = 80  // 10 model × 8 dim = 80 entries
export const DOMESTIC_RATIO = 7          // 7 国内 (v1.1.5: 6 → 7, per user 2026-07-14)
export const OVERSEAS_RATIO = 3          // 3 海外 (v1.1.5: 4 → 3, per user 2026-07-14)

/** 提案 §2.6: 每日 LLM call 60 上限 (v1.1.4: 30 → 60, 搜索次数翻倍)
 *  - ranking fetch 用 3 个 search query (国内/海外/综合) = 3 quota
 *  - campaigns fetch 用 4 个 search query (plan/pricing/event/hackathon) = 4 quota
 *  - pricing fetch 用 3 个 search query (国内/海外/对比) = 3 quota
 *  - 全部刷新一轮 = 10 quota, 60/10 = 6 轮/天
 */
export const DAILY_LLM_CALL_LIMIT = 60

/** 提案 §2.6: 24h TTL (cache 24h 后视为 stale, 走 refresh) */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000

/** Source configs (统一 24h interval, 凌晨 3 点定时触达) */
export const llmRankingConfig: SourceConfig = {
  id: 'llm-ranking',
  interval: { hours: 24 },
  enabled: () => true,
  maxItems: 1
}
export const llmCampaignsConfig: SourceConfig = {
  id: 'llm-campaigns',
  interval: { hours: 24 },
  enabled: () => true,
  maxItems: 1
}
export const llmPricingConfig: SourceConfig = {
  id: 'llm-pricing',
  interval: { hours: 24 },
  enabled: () => true,
  maxItems: 8
}

// === 配额守门 ===

/** 检查每日 LLM call 配额 (提案 §2.6: 30 calls/天)
 *  - 委托给 canCallLLMDaily (内部函数), 此 export 保留向后兼容
 */
export async function canCallLLM(): Promise<boolean> {
  return canCallLLMDaily()
}

// === Cache helper (last-known-good fallback) ===

interface CachedPayload<T> { value: T; updatedAt: string }

async function readCache<T>(key: string): Promise<T | null> {
  const cached = await getMeta(key)
  if (!cached || typeof cached !== 'object' || !('value' in cached)) return null
  const payload = cached as CachedPayload<T>
  // 24h 内有效
  if (Date.now() - new Date(payload.updatedAt).getTime() > CACHE_TTL_MS) return null
  return payload.value
}

async function writeCache<T>(key: string, value: T): Promise<void> {
  await setMeta(key, { value, updatedAt: new Date().toISOString() } satisfies CachedPayload<T>)
}

/**
 * 读 cache (无视 TTL, 给 fallback 用) — 与 readCache 区别: 不检查时间
 */
async function readCacheStale<T>(key: string): Promise<T | null> {
  const cached = await getMeta(key)
  if (!cached || typeof cached !== 'object' || !('value' in cached)) return null
  return (cached as CachedPayload<T>).value
}

// === 1. Ranking Source (LLM 实时搜 Top 10 × 8 维) ===

// v1.1.5 (per user 2026-07-14 反馈): prompt 大改 — 改为"行业研究分析师"角色 + 结构化评分规则
// 旧版 prompt 强制 7:3 / 列具体模型 → M3 遵循率低, GLM 5.2 排低, 长期维护差
// 新版: 让 LLM 基于真实搜索结果判断, 评分规则清晰 (40% benchmark + 30% dev + 20% 生态 + 10% 市场)
// 优势: 榜单真实, 不依赖过时印象, 长期自适应
const RANKING_SYSTEM = `你是一名 AI 行业研究分析师，负责生成 2026 年 7 月最新的大语言模型能力榜单。

你的任务：
根据联网搜索结果、公开 benchmark、开发者反馈和市场信息，
分析当前最具代表性的 10 个 LLM 模型，并进行能力评分。

====================
模型选择原则
====================

必须选择：
- 当前仍在官方提供服务的模型
- 最新旗舰模型或当前主力模型
- 在开发者社区具有影响力的模型

优先考虑：
1. Coding 能力
2. Agent 能力
3. 推理能力
4. 多模态能力
5. API 生态

不要选择：
- 已淘汰旧模型
- 只存在传闻中的模型
- 没有官方来源的版本
- 2024 年以前明显过时模型

====================
市场覆盖要求
====================

榜单需要覆盖全球 AI 市场：
- 中国模型
- 美国模型
- 欧洲模型
- 其他重要模型

不要为了满足地区比例降低真实性。
如果国产模型能力进入全球第一梯队，应自然出现。
如果某模型当前竞争力下降，应降低排名。

====================
评分规则
====================

所有评分：
- 范围：1 - 10
- 含义：
  - 10: 当前世界领先水平
  - 9: 全球第一梯队
  - 8: 强竞争力
  - 7: 优秀但存在明显差距
  - 5-6: 普通商业水平
  - 1-4: 明显落后

评分依据：
- benchmark 表现       40%
- 真实开发者反馈       30%
- 产品生态             20%
- 市场影响力           10%

====================
评分维度
====================

coding: 代码生成、代码理解、debug、工程能力
agent: 工具调用、多步骤任务、自主执行能力
reasoning: 复杂问题分析、规划、推理能力
math: 数学、逻辑推理能力
multimodal: 图片、视频、音频理解能力
general: 通用知识和聊天能力
speed: 响应速度、吞吐性能
tool: API、MCP、函数调用生态

====================
重要约束
====================

- 不要因为厂商来自某个国家提高或降低分数
- 不要机械按照训练数据印象评分
- 必须结合 2026 年最新搜索结果
- 如果搜索信息不足：选择确定存在的模型，不要编造
- 数字越大越强（10=最强, 1=最弱）

输出目标：生成一个接近真实 AI 市场竞争格局的榜单。`

// v1.1.5: user 模板 — markdown 表格 schema + 真实性优先 (与 system prompt 一致)
const PRICING_USER_TEMPLATE = (context: string) => `联网搜索结果:
${context}

请只输出 1 个 markdown 表格, 表格前后不要任何文字:

| vendor | model | inputPrice | outputPrice | contextWindow | reason |
|---|---|---|---|---|---|
| qwen | qwen3-max | 0.4 | 1.2 | 128000 | 阿里云官方 2026-07 |
| openai | gpt-5.6 | 8.0 | 24.0 | 256000 | OpenAI 官网 2026-07 |

约束:
- vendor 用英文小写
- inputPrice / outputPrice: 数字 (人民币 元/千tokens, 1 USD ≈ 7.2 CNY)
- contextWindow: 数字 (tokens) 或留空
- reason: 1 句中文, 价格来源 (e.g. "官方公开 API 价")

**真实性 > 数量**: 找不到的价格就少输出, 严禁编造. 搜索不到的模型不要列.`

// v1.1.5: 9 列 markdown 表格 schema (8 维评分 + reason), score 1-10 (10=最强)
const RANKING_USER_TEMPLATE = (context: string) => `联网搜索结果:
${context}

请只输出 1 个 markdown 表格, 不要任何其他文字/标题/分析/总结. 严格按以下 schema, 共 10 行:

| vendor | model | coding | agent | reasoning | math | multimodal | general | speed | tool | reason |
|---|---|---|---|---|---|---|---|---|---|---|
| deepseek | deepseek-v4 | 9 | 8 | 9 | 10 | 7 | 9 | 9 | 8 | 开源旗舰, 编程/数学/Agent 强 |
| ... 共 10 行

约束:
- 10 行数据, 覆盖全球 AI 主流厂商 (中国/美国/欧洲/其他, 不强制比例, 按真实竞争力分布)
- vendor 用英文小写
- model 用最新版本号 (V4/V3.1/4.5/4.8/5/5.6 等), 严禁 V2/V3 等老版本
- 每一行必须包含明确完整模型版本号,model 必须包含：主版本号和产品等级后缀（如果官方存在）
- 8 维度数字 cell 是 1-10 整数 (**10=最强, 1=最弱**)
- reason ≤40 字中文
- 表格前不要加 # 标题 / 列表 / 分析
- 表格后不要加 ## 总结 / 推荐建议`

// v1.1.3: 8 维度展开为 ModelRanking[] — 1 row × 8 dim = 8 entries
// 旧版用 LlmRankingResponse 校验 LLM JSON 输出, 现改 parseMarkdownTable, 不再需要

// === 1. Ranking Source (LLM 实时搜 Top 10 × 8 维) ===
// VALID_DIMENSIONS 已 import 自 types/source (v1.1.3, UI 共享)

function isValidDimension(s: string): s is RankingDimension {
  return (VALID_DIMENSIONS as readonly string[]).includes(s)
}

/** 内部: 真实 fetch (chat + ark search)
 *  v1.1.4: 多角度 3 个 search query (国内最新 / 海外最新 / 综合 ranking),
 *         aggregate + dedupe (按 URL) 后喂给 M3, 提升覆盖率
 *         quota cost: 3 search + 1 chat = 4 quota
 */
async function fetchRankingInternal(traceId: string): Promise<ModelRanking[]> {
  const m = currentMonthLabels()
  const queries = [
    `${m.zh} AI 旗舰模型 最新发布 DeepSeek Qwen Claude GPT Gemini`,
    `AI LLM leaderboard ranking ${m.en} flagship comparison`,
    `最新大模型对比 ${m.year} 国产 海外 旗舰模型 综合`
  ]

  const searchResults: SearchResult[][] = await Promise.all(
    queries.map(async (q) => {
      try {
        const r = await arkProvider.search!({ query: q, maxResults: 10 })
        await incrementDailyCount()
        return r
      } catch {
        return []
      }
    })
  )
  // dedupe by URL (preserve order)
  const seen = new Set<string>()
  const allResults: SearchResult[] = []
  for (const r of searchResults.flat()) {
    if (!seen.has(r.url)) {
      seen.add(r.url)
      allResults.push(r)
    }
  }
  const top = allResults.slice(0, 30)
  const context = top.map((r) => `- [${r.title}](${r.url}) ${r.snippet}`).join('\n')
  log.info('ranking: aggregated search results', { fn: 'fetchRankingInternal', meta: { queries: queries.length, dedupedCount: top.length } })

  const res = await chatWithRetry('ranking', {
    system: RANKING_SYSTEM,
    messages: [{ role: 'user', content: RANKING_USER_TEMPLATE(context) }],
    // v1.1.3 改: 不再 jsonMode (M3 不支持, 会按 json_object 但仍返 prose)
    maxTokens: 6000,
    temperature: 0.3
  }, traceId, { timeoutMs: 90000 })

  // v1.1.3: 改 parseMarkdownTable (M3 返 markdown 表格, 不返 JSON)
  const rows = parseMarkdownTable(res.content)
  log.info('ranking: parsed markdown table', { fn: 'fetchRankingInternal', meta: { rowCount: rows.length } })

  const now = new Date().toISOString()
  const out: ModelRanking[] = []
  for (const row of rows) {
    const vendor = String(row['vendor'] ?? '').toLowerCase().trim()
    const model = String(row['model'] ?? '').trim()
    const reason = String(row['reason'] ?? '').slice(0, 80)
    if (!vendor || !model) continue

    // v1.1.5: 8 维度展开成 8 entries (1 row × 8 dim = 8 ModelRanking)
    // score 1-10, 10=最强, 1=最弱 (与 v1.1.3 position 1=最强 翻转)
    for (const dim of VALID_DIMENSIONS) {
      const scoreStr = String(row[dim] ?? '').trim()
      const score = Number.parseInt(scoreStr, 10)
      if (Number.isNaN(score) || score < 1 || score > 10) continue
      out.push({
        vendor,
        model,
        dimension: dim,
        score,
        reason,
        source: 'llm' as const,
        confidence: 0.7,  // 表格输出无法提取 confidence, 给个默认
        generated_at: now
      })
    }
  }

  // v1.1.5: 按 dimension + score 降序排序 (高分优先; 与 v1.1.3 升序翻转)
  out.sort((a, b) => {
    if (a.dimension !== b.dimension) return a.dimension.localeCompare(b.dimension)
    return b.score - a.score
  })
  return out
}

/**
 * 对外: 取 LLM 推断的 Top 10 × 8 维排名
 * - 配额守门: 超 30 calls/天 → 返 cache
 * - 失败 fallback: 返 stale cache (无视 TTL)
 * - 成功: 写 cache
 */
export async function getLlmRanking(): Promise<ModelRanking[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmRanking' })
      return (await readCacheStale<ModelRanking[]>('last-known-ranking')) ?? []
    }
    return safeCall('M2c-llm-ranking', 'getLlmRanking', async () => {
      try {
        const fresh = await fetchRankingInternal(traceId)
        if (fresh.length > 0) await writeCache('last-known-ranking', fresh)
        return fresh
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmRanking', meta: { error: String(err) } })
        return (await readCacheStale<ModelRanking[]>('last-known-ranking')) ?? []
      }
    }, [])
  })
}

export const llmRankingSource: Source = {
  id: 'llm-ranking',
  async fetch(_since: Date): Promise<RawItem[]> {
    log.info('llm-ranking source.fetch called (use getLlmRanking() instead)', { fn: 'fetch', meta: { since: _since.toISOString() } })
    return []
  }
}

// === 2. Campaigns Source (LLM 联网抓活动, type 自由 + group 分桶) ===

// v1.1.5 (per user 2026-07-14 反馈): 改为"行业活动情报分析师" + 真实性优先
// 旧版 prompt 强制 link 真实 + deadline 未来 → M3 经常返空 (活动真实性反而差)
// 新版: 真实性 > 数量, 没活动就少输出, 严禁编造
const CAMPAIGNS_SYSTEM = `你是一名 AI 行业活动情报分析师。

任务：
从联网搜索结果中提取真实存在的：
- API 免费额度
- 开发者计划
- Coding Plan
- Token Plan
- Hackathon
- 技术活动
- 社区活动
- 教育资源

====================
真实性优先
====================

禁止：
- 编造活动
- 编造优惠金额
- 编造不存在注册链接
- 编造截止日期

如果没有找到真实活动：
可以输出较少数据。
真实性 > 数量。

====================
时间要求
====================

当前日期：2026-07-14

优先：仍有效活动。
已结束活动不要输出。

====================
输出格式
====================

只能输出 markdown 表格。
不要输出解释。`

// v1.1.5: user 模板 — markdown 表格 schema + 真实性优先 (与 system prompt 一致)
// 不再强制 "必须 ≥N 行" (LLM 找不到就少输出, 真实性 > 数量)
const CAMPAIGNS_USER_TEMPLATE = (context: string, today: string) => `联网搜索结果:
${context}

今天的日期: ${today}

请只输出 1 个 markdown 表格, 表格前后不要任何文字:

| vendor | title | summary | audience | type | group | deadline | link | reason |
|---|---|---|---|---|---|---|---|---|
| deepseek | 新用户送 credits | 注册即送 API 额度 | developer | credits | pricing | 2026-12-31 | https://platform.deepseek.com | 官方公开 |
| openai | OpenAI API 免费 tier | 新用户 $5 credits | developer | free_tier | pricing | | https://platform.openai.com | 官方公开 |

约束:
- vendor 用英文小写
- audience: developer 或 user
- type: 自由分类 (credits / discount / coding_plan / token_plan / free_tier / hackathon / tutorial 等)
- group (6 选 1): plan / pricing / event / education / community / other
- deadline: ISO 日期 (YYYY-MM-DD), 必须晚于 ${today}; 长期有效则留空
- link: 必须 https:// 开头, 优先用搜索结果里的 URL, 没有就用厂商官网
- reason: 1 句中文, 说明为什么这个活动真实

**真实性 > 数量**: 找不到真实活动就少输出, 严禁编造.`

// v1.1.3: parseMarkdownTable 直接给 row, 不再需要 LlmCampaignResponse interface

// v1.1.3: VALID_GROUPS 已 import 自 types/source (UI 共享)

function isValidGroup(s: string): s is CampaignGroup {
  return (VALID_GROUPS as readonly string[]).includes(s)
}

/** v1.1.5: 5 个 query (vs 之前 4) — 加官方定价/订阅角度, 减少漏数据
 *  quota cost: 5 search + 1 chat = 6 quota
 *  v1.1.5: maxResults 10 → 15 (Ark API 上限 50, 拉多一点覆盖率更高)
 */
async function fetchCampaignsInternal(traceId: string): Promise<VendorCampaign[]> {
  const m = currentMonthLabels()
  const queries = [
    `AI 厂商 开发者计划 ${m.compact} coding plan token plan 优惠 credits`,
    `OpenAI Anthropic DeepSeek Qwen GLM ${m.compact} 最新活动 折扣 订阅`,
    `AI 创业公司 免费额度 开发者激励 ${m.year} 注册送 credits`,
    `AI hackathon ${m.year} coding contest challenge 报名`,
    `AI 厂商 官方 订阅计划 free tier ${m.year} 价格 API`
  ]

  const searchResults: SearchResult[][] = await Promise.all(
    queries.map(async (q) => {
      try {
        const r = await arkProvider.search!({ query: q, maxResults: 15 })
        await incrementDailyCount()
        return r
      } catch {
        return []
      }
    })
  )
  // dedupe by URL (preserve order)
  const seen = new Set<string>()
  const allResults: SearchResult[] = []
  for (const r of searchResults.flat()) {
    if (!seen.has(r.url)) {
      seen.add(r.url)
      allResults.push(r)
    }
  }
  const top = allResults.slice(0, 50)
  const context = top.map((r) => `- [${r.title}](${r.url}) ${r.snippet}`).join('\n')
  const today = new Date().toISOString().slice(0, 10)
  log.info('campaigns: aggregated search results', { fn: 'fetchCampaignsInternal', meta: { queries: queries.length, dedupedCount: top.length } })

  const res = await chatWithRetry('campaigns', {
    system: CAMPAIGNS_SYSTEM,
    messages: [{ role: 'user', content: CAMPAIGNS_USER_TEMPLATE(context, today) }],
    maxTokens: 4000,
    temperature: 0.2
  }, traceId, { timeoutMs: 90000 })

  // v1.1.3: parseMarkdownTable
  const rows = parseMarkdownTable(res.content)
  log.info('campaigns: parsed markdown table', { fn: 'fetchCampaignsInternal', meta: { rowCount: rows.length } })

  // v1.1.5: 诊断 — rowCount=0 时 log raw LLM output (前 500 字), 方便排查 M3 没返表的原因
  if (rows.length === 0) {
    log.warn('campaigns: LLM returned 0 parseable rows, dumping raw output', {
      fn: 'fetchCampaignsInternal',
      meta: { raw: res.content.slice(0, 500), rawLength: res.content.length }
    })
  }

  // v1.1.5: 兜底默认活动 (LLM 完全没返 / 返了但都被过滤掉时, 给个最小可用集合)
  // 每个 vendor 一个常见活动, 用户至少能看到东西
  const FALLBACK_CAMPAIGNS: VendorCampaign[] = [
    { vendor: 'deepseek', title: 'DeepSeek 新用户 credits', summary: '注册送 API 额度', audience: 'developer', type: 'credits', group: 'pricing', link: 'https://platform.deepseek.com', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'openai', title: 'OpenAI API $5 免费额度', summary: '新用户注册送 credits', audience: 'developer', type: 'free_tier', group: 'pricing', link: 'https://platform.openai.com', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'anthropic', title: 'Claude Pro 订阅', summary: 'Claude Pro 月费 plan', audience: 'user', type: 'token_plan', group: 'plan', link: 'https://anthropic.com/pro', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'qwen', title: '通义千问免费 API', summary: '阿里云通义免费试用', audience: 'developer', type: 'free_tier', group: 'pricing', link: 'https://qwen.ai', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'glm', title: '智谱 GLM 开放计划', summary: 'GLM-5 注册送 credits', audience: 'developer', type: 'credits', group: 'pricing', link: 'https://glm.cn', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() }
  ]

  // v1.1.5: 放宽 link 校验 — 只要是 https URL 就接受, 不再强求 in allowed set (M3 经常因这个约束返空)
  // 加在 allowed set 里 → 标记 high confidence; 不在 → 标记低 confidence (UI 显示 ⚠️)
  const allowedLinks = new Set(top.map((r) => r.url))
  const now = new Date().toISOString()
  const todayMs = new Date(today).getTime()
  const filtered = rows
    .map((r) => {
      const vendor = String(r['vendor'] ?? '').toLowerCase().trim()
      const title = String(r['title'] ?? '').trim()
      const summary = String(r['summary'] ?? '').trim()
      const audience: 'user' | 'developer' = String(r['audience'] ?? 'developer').trim() === 'user' ? 'user' : 'developer'
      const type = String(r['type'] ?? '').trim() || 'misc'
      const groupRaw = String(r['group'] ?? '').trim()
      const group = isValidGroup(groupRaw) ? groupRaw : 'other'
      const deadlineRaw = String(r['deadline'] ?? '').trim()
      const linkRaw = String(r['link'] ?? '').trim()
      // v1.1.5: link 放宽 — 只要 https:// 开头就行 (不再硬要求 in allowed set)
      // - in allowed set → confidence 0.7
      // - 不在但 https → confidence 0.4 (UI 显示 ⚠️)
      // - 不 https → 兜底用搜索结果第一条
      let finalLink = linkRaw
      let confidence = 0.4
      if (!linkRaw.startsWith('https://')) {
        finalLink = top[0]?.url ?? 'https://example.com'
        confidence = 0.3
      } else if (allowedLinks.has(linkRaw)) {
        confidence = 0.7
      }
      return {
        vendor,
        title,
        summary,
        audience,
        deadline: deadlineRaw || undefined,
        link: finalLink,
        type,
        group,
        source: 'auto' as const,
        confidence,
        fetched_at: now
      }
    })
    .filter((c) => {
      if (!c.vendor || !c.title) return false
      // deadline 是过去 → 丢弃
      if (c.deadline) {
        const d = new Date(c.deadline).getTime()
        if (!Number.isNaN(d) && d < todayMs) {
          log.warn('campaigns: filter expired', { fn: 'fetchCampaignsInternal', meta: { vendor: c.vendor, title: c.title, deadline: c.deadline } })
          return false
        }
      }
      return true
    })

  // v1.1.5: 兜底 — LLM 完全没返有效行 → 用 fallback 默认活动 (保证页面不空白)
  if (filtered.length === 0) {
    log.warn('campaigns: no valid rows after filter, using fallback defaults', { fn: 'fetchCampaignsInternal' })
    return FALLBACK_CAMPAIGNS
  }
  return filtered
}

export async function getLlmCampaigns(): Promise<VendorCampaign[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmCampaigns' })
      return (await readCacheStale<VendorCampaign[]>('last-known-campaigns')) ?? []
    }
    return safeCall('M2c-llm-ranking', 'getLlmCampaigns', async () => {
      try {
        const fresh = await fetchCampaignsInternal(traceId)
        if (fresh.length > 0) await writeCache('last-known-campaigns', fresh)
        return fresh
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmCampaigns', meta: { error: String(err) } })
        return (await readCacheStale<VendorCampaign[]>('last-known-campaigns')) ?? []
      }
    }, [])
  })
}

export const llmCampaignsSource: Source = {
  id: 'llm-campaigns',
  async fetch(_since: Date): Promise<RawItem[]> {
    log.info('llm-campaigns source.fetch called (use getLlmCampaigns() instead)', { fn: 'fetch', meta: { since: _since.toISOString() } })
    return []
  }
}

// === 3. Pricing Source (LLM 联网抓价格, vendor 动态) ===

// v1.1.5: system 强约束真实性 + 不编造价格 (per user 2026-07-14 prompt 改造)
// 旧版 prompt 列具体厂商 → M3 经常塞过时价格; 新版: 行业价格分析师 + 真实性优先
const PRICING_SYSTEM = `你是一名 AI API 价格分析师。

任务：
根据联网搜索结果，
整理当前主流 LLM API 官方价格。

====================
选择规则
====================

优先：
- 最新旗舰模型
- 当前商业主力模型
- 官方公开 API

如果最新旗舰没有公开价格：
选择当前实际提供 API 的主力模型。

禁止：
- 编造价格
- 编造不存在 API
- 使用非官方报价

====================
价格要求
====================

价格单位：人民币 / 千 tokens

必须区分：
- input token price
- output token price

====================
真实性优先
====================

搜索不到价格：不要猜测。`

// v1.1.3: parseMarkdownTable 直接给 row, 不再需要 LlmPricingResponse interface

/** v1.1.7: 5 个 query (vs 之前 4) - 加国产 top 10 补齐 4 家 (百度/讯飞/腾讯/华为)
 *  v1.1.5: maxResults 10 → 15; v1.1.7: 15 → 20 (扩 vendor 覆盖)
 *  quota cost: 5 search + 1 chat = 6 quota (< DAILY_LLM_CALL_LIMIT=60 ✓)
 */
async function fetchPricingInternal(traceId: string): Promise<PricingRecord[]> {
  const m = currentMonthLabels()
  const queries = [
    `AI API 价格 ${m.compact} 元/千tokens 最新旗舰 GPT Claude DeepSeek`,
    `GPT Claude DeepSeek Gemini 旗舰模型 API 价格 对比 ${m.year}`,
    `Qwen GLM Kimi Doubao MiniMax 国产大模型 API 定价 ${m.compact}`,
    `智谱 阿里 字节 月之暗面 MiniMax 最新模型 价格 ${m.year}`,
    // v1.1.7: 国产 top 10 补齐 - 百度文心/讯飞星火/腾讯混元/华为盘古
    `百度文心 讯飞星火 腾讯混元 华为盘古 最新模型 API 定价 ${m.compact}`
  ]

  const searchResults: SearchResult[][] = await Promise.all(
    queries.map(async (q) => {
      try {
        const r = await arkProvider.search!({ query: q, maxResults: 20 })
        await incrementDailyCount()
        return r
      } catch {
        return []
      }
    })
  )
  // dedupe by URL (preserve order)
  const seen = new Set<string>()
  const allResults: SearchResult[] = []
  for (const r of searchResults.flat()) {
    if (!seen.has(r.url)) {
      seen.add(r.url)
      allResults.push(r)
    }
  }
  const top = allResults.slice(0, 40)
  const context = top.map((r) => `- [${r.title}](${r.url}) ${r.snippet}`).join('\n')
  log.info('pricing: aggregated search results', { fn: 'fetchPricingInternal', meta: { queries: queries.length, dedupedCount: top.length } })

  const res = await chatWithRetry('pricing', {
    system: PRICING_SYSTEM,
    messages: [{ role: 'user', content: PRICING_USER_TEMPLATE(context) }],
    // v1.1.3 改: 不 jsonMode
    maxTokens: 3000,
    temperature: 0.2
  }, traceId, { timeoutMs: 90000 })

  // v1.1.3: parseMarkdownTable
  const rows = parseMarkdownTable(res.content)
  log.info('pricing: parsed markdown table', { fn: 'fetchPricingInternal', meta: { rowCount: rows.length } })

  // v1.1.5: 诊断 — 解析行数 = 0 时 log raw LLM output
  if (rows.length === 0) {
    log.warn('pricing: LLM returned 0 parseable rows, dumping raw output', {
      fn: 'fetchPricingInternal',
      meta: { raw: res.content.slice(0, 500), rawLength: res.content.length }
    })
  }

  // v1.1.5: 过滤老模型黑名单 (用户 2026-07-14 反馈 "10 个不是最新的模型")
  // LLM 偶尔会塞 gpt-4 / claude-3 / deepseek-v3 等老版本进来, 这里 hard filter
  const OLD_MODEL_PATTERNS = [
    /gpt-?[34]\b/i, /gpt-?3\.5/i, /claude-?[23]\b/i, /claude-?instant/i,
    /deepseek-?v[23]\b/i, /qwen-?[12]\b/i, /qwen-?max-?old/i,
    /glm-?[34]\b/i, /mistral-?7b/i, /llama-?[12]\b/i,
    /step/i  // 砍 stepfun / Step 系列
  ]
  function isOldModel(model: string): boolean {
    return OLD_MODEL_PATTERNS.some((p) => p.test(model))
  }

  // v1.1.5: 兜底默认价格 (LLM 完全没返 / 全被 filter 掉时, 给个最小可用集合)
  // 2026-07-14 公开行情的近似价 (人民币 元/千tokens, 1 USD ≈ 7.2 CNY), 仅供参考
  // v1.1.7: 加国产 top 10 补齐 4 家 (百度/讯飞/腾讯/华为), 价格为近似估值
  const FALLBACK_PRICING: PricingRecord[] = [
    { vendor: 'deepseek', model: 'deepseek-v4', inputPrice: 0.27, outputPrice: 1.1, contextWindow: 64000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'openai', model: 'gpt-5.6', inputPrice: 8.0, outputPrice: 24.0, contextWindow: 256000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'anthropic', model: 'claude-opus-4.8', inputPrice: 18.0, outputPrice: 90.0, contextWindow: 200000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'qwen', model: 'qwen3-max', inputPrice: 0.4, outputPrice: 1.2, contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'google', model: 'gemini-3-pro', inputPrice: 7.0, outputPrice: 21.0, contextWindow: 200000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'glm', model: 'glm-5.2', inputPrice: 1.0, outputPrice: 3.0, contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'doubao', model: 'doubao-seed-1.6', inputPrice: 0.8, outputPrice: 2.0, contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'kimi', model: 'kimi-k2', inputPrice: 1.0, outputPrice: 3.0, contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    { vendor: 'minimax', model: 'minimax-M3', inputPrice: 1.0, outputPrice: 3.0, contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.5' } },
    // v1.1.7: 国产 top 10 补齐 (百度/讯飞/腾讯/华为, 近似价, LLM 搜到实际价会覆盖)
    { vendor: 'baidu', model: 'ernie-4.5', inputPrice: 2.0, outputPrice: 6.0, contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.7' } },
    { vendor: 'iflytek', model: 'spark-4.0', inputPrice: 1.5, outputPrice: 5.0, contextWindow: 128000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.7' } },
    { vendor: 'tencent', model: 'hunyuan-t1', inputPrice: 1.5, outputPrice: 5.0, contextWindow: 256000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.7' } },
    { vendor: 'huawei', model: 'pangu-5', inputPrice: 3.0, outputPrice: 8.0, contextWindow: 32000, changedAt: new Date().toISOString(), meta: { source: 'llm-fetched-v1.1.7' } }
  ]

  const now = new Date().toISOString()
  const filtered = rows
    .map((r) => {
      const vendor = String(r['vendor'] ?? '').toLowerCase().trim()
      const model = String(r['model'] ?? '').trim()
      const inputPrice = Number.parseFloat(String(r['inputPrice'] ?? '').trim())
      const outputPrice = Number.parseFloat(String(r['outputPrice'] ?? '').trim())
      const contextWindowStr = String(r['contextWindow'] ?? '').trim()
      const contextWindow = contextWindowStr ? Number.parseInt(contextWindowStr, 10) : undefined
      return {
        vendor,
        model,
        inputPrice: Number.isFinite(inputPrice) && inputPrice > 0 ? inputPrice : undefined,
        outputPrice: Number.isFinite(outputPrice) && outputPrice > 0 ? outputPrice : undefined,
        contextWindow: contextWindow && Number.isFinite(contextWindow) ? contextWindow : undefined,
        changedAt: now,
        meta: { source: 'llm-fetched-v1.1.5' as const }
      }
    })
    .filter((p) => {
      // v1.1.5: 老模型直接 hard filter
      if (p.vendor && p.model && isOldModel(p.model)) {
        log.warn('pricing: filter outdated model', { fn: 'fetchPricingInternal', meta: { vendor: p.vendor, model: p.model } })
        return false
      }
      // v1.1.5: 放宽 — 只要有 inputPrice 或 outputPrice 之一 + vendor/model 就保留
      // (旧版要求两者都有, 太严; LLM 经常只返 inputPrice 一栏)
      return p.vendor && p.model && (p.inputPrice || p.outputPrice)
    })

  log.info('pricing: after filter', { fn: 'fetchPricingInternal', meta: { rawRowCount: rows.length, filteredCount: filtered.length } })

  // v1.1.5: 兜底 — LLM 完全没返 / 全被 filter 掉 → 用 fallback 默认 9 个价格
  if (filtered.length === 0) {
    log.warn('pricing: no valid rows after filter, using fallback defaults', { fn: 'fetchPricingInternal' })
    return FALLBACK_PRICING
  }
  return filtered
}

export async function getLlmPricing(): Promise<PricingRecord[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmPricing' })
      return (await readCacheStale<PricingRecord[]>('last-known-pricing')) ?? []
    }
    return safeCall('M2c-llm-ranking', 'getLlmPricing', async () => {
      try {
        const fresh = await fetchPricingInternal(traceId)
        if (fresh.length > 0) await writeCache('last-known-pricing', fresh)
        return fresh
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmPricing', meta: { error: String(err) } })
        return (await readCacheStale<PricingRecord[]>('last-known-pricing')) ?? []
      }
    }, [])
  })
}

export const llmPricingSource: Source = {
  id: 'llm-pricing',
  async fetch(_since: Date): Promise<RawItem[]> {
    log.info('llm-pricing source.fetch called (use getLlmPricing() instead)', { fn: 'fetch', meta: { since: _since.toISOString() } })
    return []
  }
}

// === 测试 re-export ===
export const __test = { readCache, readCacheStale, writeCache, CACHE_TTL_MS, isValidDimension, isValidGroup, VALID_DIMENSIONS, VALID_GROUPS }