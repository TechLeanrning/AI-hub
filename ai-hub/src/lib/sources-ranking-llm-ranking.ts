// src/lib/sources-ranking-llm-ranking.ts
// v1.1.44 (2026-08-09): 从 sources-ranking-llm.ts 拆分 — Ranking 源 (LLM 实时搜 Top 10 × 8 维排名)
// 对外: getLlmRanking() / llmRankingSource; 测试辅助: isValidDimension
import type { ModelRanking, RankingDimension, Source, PricingRecord } from '@/types/source'
import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'
import { VALID_DIMENSIONS } from '@/types/source'
import { chatWithRetry, parseJSON } from './llm-client'
import { safeCall } from './debug-error-boundary'
import { newTraceId, withTrace } from './debug-trace'
import { deepseekWebSearch } from './llm-deepseek'
import { fetchOpenRouterPricing } from './sources-pricing-openrouter'
import {
  searchAll, currentMonthLabels, isOldModel, isDomestic, OVERSEAS_WHITELIST,
  enforceDomesticOverseasRatio, extractLatestModelsFromSearch, LLM_VENDOR_NORMALIZE,
  identifyFlagshipModels,
  readCacheStale, writeCache, canCallLLM, log, type LlmRankingResult
} from './infra-llm-shared'

// === 1. Ranking Source (LLM 实时搜 Top 10 × 8 维) ===

// v1.1.9 (per user 2026-07-21 反馈 "7 国内 3 国外"): prompt 严格 7:3 强约束
// v1.1.5 旧版 "不强制比例, 按真实竞争力分布" -> LLM 经常返 5:5 / 4:6, 不符合用户预期
// 改回严格 7:3 + v1.1.9 加 enforceDomesticOverseasRatio 解析后兜底
// v1.1.8: 月份动态化 (旧版 "2026 年 7 月最新" 下月过期), 改函数注入 ${m.zh}
const RANKING_SYSTEM = (m: { zh: string; year: string }) => `你是一名 AI 行业研究分析师，负责生成 ${m.zh} 最新的大语言模型能力榜单。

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
市场覆盖要求 (严格 7:3 比例)
====================

榜单必须严格遵循 7:3 国内:海外比例:
- 中国模型 7 个 (DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度文心/讯飞星火/腾讯混元/华为盘古/百川/零一万物/美团 LongCat 中选 7 个)
- 海外模型 3 个 (OpenAI/Anthropic/Google/Meta Llama/Mistral/Cohere 中选 3 个)

不要为了其他比例放弃这个 7:3 约束.
如果国产模型当前竞争力不强, 也要选 7 个 (取国内 top 7).
如果海外模型数量多, 也只选 3 个 (取海外 top 3).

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
- 必须结合 ${m.zh} 最新搜索结果
- 如果搜索信息不足：选择确定存在的模型，不要编造
- **优先从 OpenRouter 候选池选模型 (候选池是真实存在模型, 必含 glm-5.2/deepseek-v4/kimi-k2 等); 候选池外模型需搜索结果明确证实 2026 年新发布**
- **搜索证实的 ${m.year} 年最新发布模型, 核心维度 (coding/agent/reasoning) 评估时权重更高, 建议不低于 8 分, 但仍需基于真实能力评估, 不要机械加分**
- 数字越大越强（10=最强, 1=最弱）
- 严格 7:3 比例: 7 个中国模型 + 3 个海外模型

输出目标：生成一个接近真实 AI 市场竞争格局的榜单。`

  // v1.1.9: user 模板 - 严格 7:3 比例 (替代 v1.1.8 "不强制比例")
  // v1.1.10: 加 candidates 参数, 注入 OpenRouter 真实模型候选池 (解决 LLM 凭印象漏 glm-5.2 等真实存在模型)
  // v1.1.46: flagships 参数 — DeepSeek 搜索证实的"当前最新旗舰"名单 (替代硬编码示例 qwen3-max/kimi-k2 等)
  const RANKING_USER_TEMPLATE = (context: string, candidates: string[], latestModels: string[], flagships: string[]) => `联网搜索结果:
${context}

OpenRouter 真实模型候选池 (必选优先, ${candidates.length} 个, 来自 OpenRouter API 真实存在模型):
${candidates.length > 0 ? candidates.map((c) => `- ${c}`).join('\n') : '- (候选池为空, 凭搜索结果生成)'}

搜索证实的 ${new Date().getFullYear()} 年最新发布模型 (核心维度 coding/agent/reasoning 权重更高, 建议不低于 8 分, 但需基于真实能力):
${latestModels.length > 0 ? latestModels.map((m) => `- ${m}`).join('\n') : '- (搜索未提取到明确最新模型, 凭搜索结果判断)'}

DeepSeek 联网搜索证实的当前最新旗舰名单 (每个厂商只 1 个, 优先入选榜单):
${flagships.length > 0 ? [...flagships].map((m) => `- ${m}`).join('\n') : '- (旗舰名单获取失败, 凭搜索结果判断)'}

请只输出 1 个 JSON 数组, 不要任何其他文字/标题/分析/总结/markdown 包裹. 严格按以下 schema, 共 10 个对象:

[
  {
    "vendor": "deepseek",
    "model": "<当前最新旗舰模型, 从上方旗舰名单/搜索结果选择>",
    "scores": {
      "coding": 9,
      "agent": 8,
      "reasoning": 9,
      "math": 10,
      "multimodal": 7,
      "general": 9,
      "speed": 9,
      "tool": 8
    },
    "reason": "开源旗舰, 编程/数学/Agent 强"
  }
  // ... 共 10 个对象
]

约束:
- **严格 10 个对象: 7 个中国模型 + 3 个海外模型** (中国: DeepSeek/Qwen/GLM/Kimi/Doubao/MiniMax/百度/讯飞/腾讯/华为/百川/零一/美团; 海外: OpenAI/Anthropic/Google/Meta/Mistral/Cohere)
- **优先从上方旗舰名单选择 (搜索证实的当前最新旗舰); 其次 OpenRouter 候选池; 候选池外模型需搜索结果明确证实 ${new Date().getFullYear()} 年新发布**
- vendor 用英文小写
- model 用最新版本号 (V4/V3.1/4.5/4.8/5/5.6/5.2 等), 严禁 V2/V3 等老版本
- 每一个对象必须包含明确完整模型版本号, model 必须包含：主版本号和产品等级后缀（如果官方存在）
- scores 内 8 维度数字是 1-10 整数 (**10=最强, 1=最弱**)
- reason ≤40 字中文
- 数组前不要加 # 标题 / 列表 / 分析
- 数组后不要加 ## 总结 / 推荐建议
- 严禁输出 markdown 代码块包裹 (\`\`\`json), 直接输出 JSON 数组本身`
// v1.1.39: RANKING DS 联网搜索指令 (搜索+8维评分一步出 JSON, 非 thinking + json_object)
const RANKING_DS_PROMPT = `你是 AI 模型排名分析师。使用联网搜索查找当前最新主流大模型, 输出 10 条排名 (7 个中国模型 + 3 个海外模型)。
要求:
1. 模型必须来自搜索结果且真实存在, 每个厂商只 1 个最新旗舰 (不要旧版本/mini/lite/instruct/7b 等轻量变体; **DeepSeek 官方当前旗舰就是 v4-flash-0731, 必须包含**)
2. 输出 JSON 数组, 每条: {"vendor": "英文小写厂商名", "model": "模型名", "scores": {"coding": 1-10, "agent": 1-10, "reasoning": 1-10, "math": 1-10, "multimodal": 1-10, "general": 1-10, "speed": 1-10, "tool": 1-10}, "reason": "≤40字中文"}
3. 10=最强 1=最弱, 基于搜索到的真实能力评测/文档
只输出 JSON, 不要任何其他文字。`
// === 1. Ranking Source (LLM 实时搜 Top 10 × 8 维) ===
// VALID_DIMENSIONS 已 import 自 types/source (v1.1.3, UI 共享)

export function isValidDimension(s: string): s is RankingDimension {
  return (VALID_DIMENSIONS as readonly string[]).includes(s)
}

/** 内部: 真实 fetch (chat + ark search)
 *  v1.1.4: 多角度 3 个 search query (国内最新 / 海外最新 / 综合 ranking),
 *         aggregate + dedupe (按 URL) 后喂给 LLM, 提升覆盖率
 *         quota cost: 3 search + 1 chat = 4 quota
 *  v1.1.8: 扩 vendor (加 Llama/Mistral/Cohere/百川/零一万物), JSON 模式
 *  v1.1.9: 解析后 enforceDomesticOverseasRatio (强制 7:3, 不靠 LLM 自觉)
 */
async function fetchRankingInternal(traceId: string): Promise<ModelRanking[]> {
  const m = currentMonthLabels()
  // v1.1.10: 3 个 search query 加 GLM/智谱 (原 query 漏 GLM 导致 LLM 凭印象漏 glm-5.2)
  const queries = [
    `${m.zh} AI 旗舰模型 最新发布 DeepSeek Qwen GLM 智谱 Claude GPT Gemini Llama Mistral`,
    `AI LLM leaderboard ranking ${m.en} flagship comparison coding agent GLM Zhipu`,
    `最新大模型对比 ${m.year} 国产 海外 旗舰模型 综合 智谱 GLM 百川 零一万物 Cohere`
  ]

  // v1.1.10: 并行拉 OpenRouter 真实模型候选池 (复用 fetchOpenRouterPricing, 不消耗 LLM 配额)
  // 解决 LLM 凭印象漏 glm-5.2 等真实存在模型的问题 (Q4 决策: A+B 双路合并)
  // v1.1.19: 搜索改三源 (豆包 + 博查 + Tavily) — searchAll 内部处理失败隔离 + URL 去重
  const searchResultsPromise = Promise.all(
    queries.map((q) => searchAll(q, 10, traceId))
  )
  const openRouterCandidatesPromise = (async (): Promise<string[]> => {
    try {
      const orRecords = await fetchOpenRouterPricing(traceId)
      const filtered = orRecords
        .filter((r) => !isOldModel(r.model)) // 复用 v1.1.9 OLD_MODEL_PATTERNS
        .filter((r) => {
          const v = r.vendor.toLowerCase()
          return isDomestic(v) || OVERSEAS_WHITELIST.has(v)
        })
      // 按 vendor 取最贵那条 (旗舰候选), 收集 "vendor/model" 字符串
      const byVendor = new Map<string, PricingRecord>()
      for (const r of filtered) {
        const v = r.vendor.toLowerCase()
        const prev = byVendor.get(v)
        if (!prev || (r.outputPrice ?? 0) > (prev.outputPrice ?? 0)) byVendor.set(v, r)
      }
      const candidates = [...byVendor.values()].map((r) => `${r.vendor}/${r.model}`)
      log.info('ranking: OpenRouter candidates', {
        fn: 'fetchRankingInternal',
        meta: { totalPulled: orRecords.length, afterFilter: filtered.length, candidateCount: candidates.length }
      })
      return candidates
    } catch (err) {
      log.warn('ranking: OpenRouter candidates failed, will use search only', {
        fn: 'fetchRankingInternal',
        meta: { error: String(err) }
      })
      return [] // safe fallback: 空候选池, LLM 仍能凭搜索结果生成
    }
  })()

  // v1.1.39: DS 联网搜索通道 (搜索+8维评分一步出 JSON) — 失败静默降级
  const dsRankingPromise = safeCall('M2c-llm-ranking', 'fetchRankingInternal.dsWebSearch', async () => {
    const raw = await deepseekWebSearch(
      RANKING_DS_PROMPT,
      `查询 ${m.zh} AI 旗舰模型最新发布与综合能力排名 (DeepSeek Qwen GLM Kimi Doubao MiniMax Claude GPT Gemini Llama Mistral)`,
      traceId,
      { maxTokens: 8000, timeoutMs: 90000 }
    )
    return parseJSON<LlmRankingResult[]>(raw, [], 'ds-ranking')
  }, [] as LlmRankingResult[])

  const [searchResults, openRouterCandidates, dsRanking] = await Promise.all([searchResultsPromise, openRouterCandidatesPromise, dsRankingPromise])

  // v1.1.46: 先问 DeepSeek 当前旗舰名单 (缓存 24h), 注入 prompt 替代硬编码示例
  const flagshipMap = await safeCall('M2c', 'fetchRankingInternal.flagships', () => identifyFlagshipModels(traceId), new Map<string, string>())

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
  // v1.1.12: 从搜索结果提取 "2026 新发布" 模型名, 注入 prompt (新模型权重高)
  const latestModels = extractLatestModelsFromSearch(allResults, m.year)
  // v1.1.46: 旗舰名单 = DeepSeek 搜索证实 (优先) + 搜索结果提取的合并集
  const flagships = [...new Set([...latestModels, ...flagshipMap.values()])]
  log.info('ranking: aggregated search results', { fn: 'fetchRankingInternal', meta: { queries: queries.length, dedupedCount: top.length, candidateCount: openRouterCandidates.length, latestModelCount: latestModels.size, flagshipCount: flagships.length } })

  const res = await chatWithRetry('ranking', {
    system: RANKING_SYSTEM(m),
    messages: [{ role: 'user', content: RANKING_USER_TEMPLATE(context, openRouterCandidates, [...latestModels], flagships) }],
    // v1.1.8: 改回 jsonMode (glm-5.2 jsonMode 稳定, 不再需要 markdown 兜底)
    jsonMode: true,
    maxTokens: 60000,  // v1.1.26: 6000→60000 (上限加一个量级; 生产实测旧 6000 多次打满)
    temperature: 0.3,
    reasoning: { effort: 'none' }  // v1.1.30 方案 C: JSON 任务关 thinking
  }, traceId, { timeoutMs: 90000 })

  // v1.1.8: 改 parseJSON<LlmRankingResult[]> (替代 parseMarkdownTable)
  const parsed = parseJSON<LlmRankingResult[]>(res.content, [], 'ranking')
  log.info('ranking: parsed JSON', { fn: 'fetchRankingInternal', meta: { rowCount: parsed.length, dsCount: dsRanking.length } })

  // v1.1.39: 合并 DS 结果 (搜索证实, 优先) + 现有 LLM 结果 (按 vendor 去重, DS 先占)
  // v1.1.40: vendor 归一化 (moonshot→kimi / zhipu→glm, DS 实测输出别名) + 老模型过滤 (R2 等)
  const byVendorRank = new Map<string, LlmRankingResult>()
  for (const r of [...dsRanking, ...parsed]) {
    const vendorRaw = String(r.vendor ?? '').toLowerCase().trim()
    const vendor = LLM_VENDOR_NORMALIZE[vendorRaw] ?? vendorRaw
    if (!vendor) continue
    const model = String(r.model ?? '').trim()
    if (!model || isOldModel(model)) continue
    if (!byVendorRank.has(vendor)) byVendorRank.set(vendor, { ...r, vendor })
  }
  const mergedRanking = [...byVendorRank.values()]

  // v1.1.9: 强制 7:3 比例 (LLM 即使返 5:5 / 8:2, 这里按平均分 top 7 + top 3 重排)
  const enforced = enforceDomesticOverseasRatio(mergedRanking)

  const now = new Date().toISOString()
  const out: ModelRanking[] = []
  for (const row of enforced) {
    const vendor = String(row.vendor ?? '').toLowerCase().trim()
    const model = String(row.model ?? '').trim()
    const reason = String(row.reason ?? '').slice(0, 80)
    if (!vendor || !model) continue

    // v1.1.5: 8 维度展开成 8 entries (1 row × 8 dim = 8 ModelRanking)
    // score 1-10, 10=最强, 1=最弱 (与 v1.1.3 position 1=最强 翻转)
    // v1.1.8: scores 是嵌套对象 (JSON 模式), 从 row.scores[dim] 读
    const scores = row.scores ?? {}
    for (const dim of VALID_DIMENSIONS) {
      const score = Number(scores[dim])
      if (Number.isNaN(score) || score < 1 || score > 10) continue
      out.push({
        vendor,
        model,
        dimension: dim,
        score,
        reason,
        source: 'llm' as const,
        confidence: 0.7,  // JSON 输出无法提取 confidence, 给个默认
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
 * - 配额守门: 超 30 calls/天 -> 返 cache
 * - 失败 fallback: 返 stale cache (无视 TTL)
 * - 成功: 写 cache
 */
export async function getLlmRanking(): Promise<ModelRanking[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmRanking' })
      return (await readCacheStale<ModelRanking[]>('last-known-ranking-v3')) ?? []
    }
    return safeCall('M2c-llm-ranking', 'getLlmRanking', async () => {
      try {
        const fresh = await fetchRankingInternal(traceId)
        if (fresh.length > 0) await writeCache('last-known-ranking-v3', fresh)
        return fresh
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmRanking', meta: { error: String(err) } })
        return (await readCacheStale<ModelRanking[]>('last-known-ranking-v3')) ?? []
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
