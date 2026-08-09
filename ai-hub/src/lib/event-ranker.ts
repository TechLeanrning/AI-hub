// src/lib/event-ranker.ts
// v2 (2026-07-21) - 事件价值评估 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.4.1)
//
// 设计要点:
// - 解决坑 #5 (LLM 做发现): LLM 只负责"判断"不负责"发现"
//   输入: EventCandidate[] (已聚类, 已过滤单源, LLM 不再看 32 条 raw, 只看 5-10 个事件)
//   输出: Event[] (带 impact + recommendation, Top N)
// - LLM 评估走新 task 'event_rank' (v1.1.25 起 DeepSeek; 原 Ark glm-5.2 / Minimax 配额担忧已废弃)
// - final_score = impact_score * 0.7 + avg(sources.weight) * 0.3 (源权重融入)
// - 排序按 final_score desc, 截 Top N (默认 10, 对齐圣经 §B.4 Daily Pick Top 10)
//
// 错误兜底:
// - LLM event_rank 失败 -> 用 confidence 作 final_score 兜底, 标 recommendation='wait_for_more_info'
// - 整体失败 -> 返 [] (上层 safeCall 兜底, 不阻塞 v1 classify 流程)
//
// 不引入新依赖 (M0 锁包)

import type { IntelCategory } from '@/types/intel'
import type { Event, EventCandidate } from '@/types/event'
import { chatWithRetry, parseJSON } from './llm-client'
import { createLogger } from './debug-logger'
import { withTrace } from './debug-trace'
import { safeCall } from './debug-error-boundary'

const log = createLogger('M3-ranker')

// === event_rank prompt ===

const EVENT_RANK_PROMPT = `你是 AI 行业情报评估器。评估事件的影响力 + 推荐动作。

返回 JSON 数组, 每条对应输入的一个事件, 格式:
[
  {
    "id": "输入的 id",
    "category": "L0 | L1 | L2 | L3 | L4",
    "impact": {
      "model": 1-10,
      "tool": 1-10,
      "cost": 1-10,
      "ecosystem": 1-10
    },
    "why_it_matters": "100-200 字中文, 为什么重要",
    "recommendation": "act_now | monitor | ignore | wait_for_more_info",
    "impact_level": 1-5,
    "action_items": ["3-5 条具体行动建议"],
    "risks": ["1-3 条主要风险"],
    "timeframe": "today | this_week | this_month | watch"
  }
]

category 定义:
- L0: 行业里程碑 (e.g. GPT-5 发布, 新 SOTA)
- L1: 重要更新 (e.g. API 降价, 新功能)
- L2: 常规动态 (e.g. 版本迭代, 集成)
- L3: 周边信息 (e.g. 招聘, 融资)
- L4: 噪音 (e.g. 营销, 传闻)

impact 维度 (1-10, 10=最强):
- model: 模型能力影响 (新 SOTA=10, 小版本迭代=3)
- tool: 工具/Agent 生态影响 (新 API=8, 工具更新=5)
- cost: 成本影响 (大降价=9, 小调整=3)
- ecosystem: 生态影响 (新标准=9, 补丁=2)

recommendation 定义:
- act_now: 立即行动 (e.g. API 大降价, 限时免费)
- monitor: 持续关注 (e.g. 新模型发布, 值得跟踪)
- ignore: 可忽略 (e.g. 营销, 噪音)
- wait_for_more_info: 待更多信息 (e.g. 传闻, 单源未验证)

action_items 规则 (圣经 §E.5 金标准):
- 必须是"具体可执行的下一步", 针对目标读者 (开发者/创业者/PM) 写得清楚
- 禁止 "保持关注" / "持续跟踪" 这类空话
- 至少 1 条是"今天或本周就能开始做"的
- 无法给出时省略该字段

risks 规则:
- 主要风险 1-3 条 (成本上升 / 兼容性 / 生态不确定等)
- 无法给出时省略该字段

impact_level 规则:
- 1-5 单值影响等级 (5=时代级, 4=战略级, 3=重要, 2=一般, 1=边缘)

规则:
- id 必须与输入一一对应, 不可省略
- why_it_matters 100-200 字, 基于事件 summary + entities, 不要编造
- impact_level / action_items / risks 都是可选字段, 无法判断时省略
- 只返回 JSON, 不要 markdown 包裹`

// === 内部类型 ===

interface EventRankResult {
  id: string
  category: IntelCategory
  impact: {
    model: number
    tool: number
    cost: number
    ecosystem: number
  }
  why_it_matters: string
  recommendation: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
  // v1.1.15: 决策卡可选字段 (LLM 可省略)
  impact_level?: unknown
  action_items?: unknown
  risks?: unknown
  timeframe: 'today' | 'this_week' | 'this_month' | 'watch'
}

// === v1.1.15: 决策卡字段校验 (optional, 非法值丢弃不写) ===

const VALID_RECOMMENDATIONS = ['act_now', 'monitor', 'ignore', 'wait_for_more_info'] as const
const VALID_TIMEFRAMES = ['today', 'this_week', 'this_month', 'watch'] as const

/**
 * 校验 LLM 返回的 recommendation (非法值 → undefined, 上层 fallback)
 */
export function sanitizeRecommendation(v: unknown): Event['recommendation'] | undefined {
  return VALID_RECOMMENDATIONS.includes(v as Event['recommendation'])
    ? (v as Event['recommendation'])
    : undefined
}

/**
 * 校验 LLM 返回的 timeframe (非法值 → undefined, 上层 fallback)
 */
export function sanitizeTimeframe(v: unknown): Event['timeframe'] | undefined {
  return VALID_TIMEFRAMES.includes(v as Event['timeframe'])
    ? (v as Event['timeframe'])
    : undefined
}

/**
 * 校验 LLM 返回的 impact_level (1-5 数字, 否则 undefined)
 */
export function sanitizeImpactLevel(v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  if (v < 1 || v > 5) return undefined
  return Math.round(v)
}

/**
 * 校验 LLM 返回的字符串数组 (过滤非字符串, trim 空格, 空结果 → undefined)
 */
export function sanitizeStringArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const cleaned = v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter((x) => x.length > 0)
  return cleaned.length > 0 ? cleaned : undefined
}

// === impact_score 计算 ===

/**
 * 加权影响力评分
 * - 0.4*model + 0.3*tool + 0.2*cost + 0.1*ecosystem
 * - 范围 1-10 (各维度 1-10, 加权后仍 1-10)
 *
 * @example
 * // GPT-5 发布: model=10, tool=8, cost=5, ecosystem=9
 * // -> 0.4*10 + 0.3*8 + 0.2*5 + 0.1*9 = 4 + 2.4 + 1 + 0.9 = 8.3
 */
export function computeImpactScore(impact: {
  model: number
  tool: number
  cost: number
  ecosystem: number
}): number {
  return 0.4 * impact.model + 0.3 * impact.tool + 0.2 * impact.cost + 0.1 * impact.ecosystem
}

/**
 * 最终评分 = 影响力 * 0.7 + 源权重 * 0.3
 * - impact_score: 1-10 (LLM 评估)
 * - source_weight_avg: 0-10 (source-weights.computeSourceWeight 平均)
 * - 范围 1-10, 用于排序
 *
 * @example
 * // impact_score=8.3, source_weight_avg=9.6 (官方源)
 * // -> 8.3 * 0.7 + 9.6 * 0.3 = 5.81 + 2.88 = 8.69
 */
export function computeFinalScore(impactScore: number, sourceWeightAvg: number): number {
  return impactScore * 0.7 + sourceWeightAvg * 0.3
}

// === LLM event_rank ===

/**
 * 调 LLM 评估事件
 * - 走 task 'event_rank' (v1.1.25 起 DeepSeek; 原 Ark glm-5.2 / Minimax 已废弃)
 * - batch 10 个/次 (与 classifyIntel 一致), 顺序调用
 * - timeoutMs=60s: glm-5.2 处理 batch=10 可能接近 30s 边缘 (与 entity_extract 同理)
 * - 失败兜底: 返空数组, 用 confidence 作 final_score
 */
async function rankCandidates(
  candidates: EventCandidate[],
  traceId: string
): Promise<EventRankResult[]> {
  return withTrace(traceId, async () => {
    // 输入: 精简 EventCandidate, 不传 sources 全量 (太长), 只传 summary + entities + 计数
    const inputs = candidates.map((c, i) => ({
      id: `evt-${i}`,
      title: c.title,
      summary: c.summary,
      entities: c.entities,
      source_count: c.source_count,
      source_types: c.source_types,
      confidence: c.confidence
    }))

    log.info('event_rank start', {
      traceId,
      fn: 'rankCandidates',
      meta: { count: inputs.length }
    })

    // v1.1.21: batch 10→5 + maxTokens 3000→4000 (日志实测: 2 条候选输出即达 3000 上限截断)
    // v1.1.26: maxTokens 4000→60000 (用户拍板: 保留 thinking, 上限加一个量级; DeepSeek thinking 吃 token 多)
    const BATCH_SIZE = 5
    const results: EventRankResult[] = []

    for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
      const batch = inputs.slice(i, i + BATCH_SIZE)
      const batchResults = await safeCall(
        'M3-ranker',
        'rankCandidates.batch',
        async () => {
          const res = await chatWithRetry('event_rank', {
            system: EVENT_RANK_PROMPT,
            messages: [{ role: 'user', content: JSON.stringify(batch) }],
            jsonMode: true,
            maxTokens: 60000,
            timeoutMs: 60000,
            reasoning: { effort: 'none' }  // v1.1.30 方案 C: JSON 任务关 thinking (生产实测散文输出/空输出均来自 thinking)
          }, traceId)
          const parsed = parseJSON<EventRankResult[]>(
            res.content,
            [],
            'event_rank'
          )
          return parsed
        },
        [] as EventRankResult[]
      )
      results.push(...batchResults)
    }

    log.info('event_rank done', {
      traceId,
      fn: 'rankCandidates',
      meta: { inputCount: inputs.length, outputCount: results.length }
    })

    return results
  })
}

// === 主入口: rankEvents ===

/**
 * 把 EventCandidate[] 评估成 Event[]
 *
 * 步骤 (proposal §2.4.1):
 * 1. LLM 评估 (batch 10, v1.1.25 起 DeepSeek): category + impact + why_it_matters + recommendation + timeframe
 * 2. impact_score = 0.4*model + 0.3*tool + 0.2*cost + 0.1*ecosystem
 * 3. final_score = impact_score * 0.7 + avg(sources.weight) * 0.3
 * 4. 排序按 final_score desc
 * 5. 截 Top N (默认 10, 对齐圣经 §B.4 Daily Pick Top 10)
 *
 * @param candidates EventCandidate[] (已聚类, 已过滤单源)
 * @param opts.traceId 调用方 traceId
 * @param opts.topN   返回 Top N, 默认 10
 * @returns Event[] 按 final_score desc 排序, 截 Top N
 */
export async function rankEvents(
  candidates: EventCandidate[],
  opts: { traceId: string; topN?: number }
): Promise<Event[]> {
  const traceId = opts.traceId
  const topN = opts.topN ?? 10

  return withTrace(traceId, async () => {
    if (candidates.length === 0) {
      log.info('rankEvents empty input', { traceId, fn: 'rankEvents' })
      return []
    }

    log.info('rankEvents start', {
      traceId,
      fn: 'rankEvents',
      meta: { candidateCount: candidates.length, topN }
    })

    // Step 1: LLM 评估
    const ranked = await rankCandidates(candidates, traceId)

    // 构造 id -> rank 映射 (LLM 可能不返回所有 id)
    const rankMap = new Map<string, EventRankResult>()
    for (const r of ranked) {
      rankMap.set(r.id, r)
    }

    // Step 2-3: 组装 Event + 计算 final_score
    const now = new Date().toISOString()
    const events: Event[] = candidates.map((c, i) => {
      const id = `evt-${i}`
      const rank = rankMap.get(id)

      // LLM 评估缺失时兜底 (impact=5 中性, recommendation=wait_for_more_info)
      const impact = rank?.impact ?? { model: 5, tool: 5, cost: 5, ecosystem: 5 }
      const category = rank?.category ?? 'L3'
      const why_it_matters = rank?.why_it_matters ?? c.summary.slice(0, 150)
      // v1.1.15: 决策卡字段 — recommendation/timeframe 校验兜底, optional 字段非法值丢弃
      const recommendation = sanitizeRecommendation(rank?.recommendation) ?? 'wait_for_more_info'
      const timeframe = sanitizeTimeframe(rank?.timeframe) ?? 'watch'
      const impactLevel = sanitizeImpactLevel(rank?.impact_level)
      const actionItems = sanitizeStringArray(rank?.action_items)
      const risks = sanitizeStringArray(rank?.risks)

      // source_weight_avg = avg(sources.weight)
      const sourceWeightAvg = c.sources.length
        ? c.sources.reduce((s, src) => s + src.weight, 0) / c.sources.length
        : 5 // 兜底中性权重

      const impactScore = computeImpactScore(impact)
      const finalScore = computeFinalScore(impactScore, sourceWeightAvg)

      const evt: Event = {
        ...c,
        category,
        impact,
        impact_score: impactScore,
        final_score: finalScore,
        why_it_matters,
        recommendation,
        timeframe,
        evaluated_at: now
      }
      // v1.1.15: 决策卡 optional 字段 (有值才写, 保持 Event 纯净)
      if (impactLevel !== undefined) evt.impact_level = impactLevel
      if (actionItems !== undefined) evt.action_items = actionItems
      if (risks !== undefined) evt.risks = risks

      return evt
    })

    // Step 4: 排序按 final_score desc
    events.sort((a, b) => b.final_score - a.final_score)

    // Step 5: 截 Top N
    const top = events.slice(0, topN)

    log.info('rankEvents done', {
      traceId,
      fn: 'rankEvents',
      meta: {
        candidateCount: candidates.length,
        rankedCount: ranked.length,
        eventCount: events.length,
        topN: top.length,
        topScore: top[0]?.final_score ?? 0,
        topTitle: top[0]?.title ?? '(empty)'
      }
    })

    return top
  })
}
