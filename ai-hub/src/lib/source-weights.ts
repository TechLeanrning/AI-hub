// src/lib/source-weights.ts
// v2 (2026-07-21) - 来源可信度评分 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.3.1)
//
// 设计要点:
// - 解决坑 #3 (源无权重): 4 个 blog 源 perSource=ceil(8/4)=2 全平等, 没有可信度分级
// - 三层加权: 静态权重 (source_type) × 动态分 (Tavily score / search rank) × 时间衰减
// - baseWeight 来自 source_type, 是"先验"可信度 (官方>论文>repo>媒体>社交)
// - dynamicScore 来自 Tavily / search 返回的相关性分, 是"后验"可信度
// - timeDecay 7 天衰减曲线, 防止老新闻挤掉新动态
//
// 不引入新依赖 (M0 锁包)

/**
 * 源类型枚举 - 决定 baseWeight
 * - official: 官方博客 (openai/anthropic/deepmind) - 一手信息, 最高可信
 * - paper:    学术论文 (arxiv) - 同行评审, 可信高
 * - repo:     代码仓库 (github/huggingface) - 可验证, 可信中
 * - media:    科技媒体 (leiphone/36kr/oschina) - 二手加工, 可信中低
 * - social:   社交平台 (twitter/zhihu) - 未验证, 可信低
 * - aggregator: 聚合站 (HN/reddit) - 噪音多, 可信低
 */
export type SourceType = 'official' | 'paper' | 'repo' | 'media' | 'social' | 'aggregator'

export interface SourceWeightRule {
  type: SourceType
  /** 1-10, 静态权重 (官方=10, 论文=9, repo=7, 媒体=5, social=3, aggregator=4) */
  baseWeight: number
  description: string
}

/**
 * 源类型 -> 静态权重表
 * - 这是"宪法", 改这里之前必须走 PRD §10.11 接口变更协议
 * - 数值依据 proposal §2.3.1 决策表
 */
export const SOURCE_TYPE_WEIGHTS: Readonly<Record<SourceType, SourceWeightRule>> = Object.freeze({
  official: { type: 'official', baseWeight: 10, description: '官方博客 (openai/anthropic/deepmind)' },
  paper: { type: 'paper', baseWeight: 9, description: '学术论文 (arxiv)' },
  repo: { type: 'repo', baseWeight: 7, description: '代码仓库 (github/huggingface)' },
  media: { type: 'media', baseWeight: 5, description: '科技媒体 (leiphone/36kr/oschina)' },
  social: { type: 'social', baseWeight: 3, description: '社交平台 (twitter/zhihu)' },
  aggregator: { type: 'aggregator', baseWeight: 4, description: '聚合站 (HN/reddit)' }
})

/**
 * 时间衰减 - 24h 内 = 1.0, 7 天 = 0.7, 30 天 = 0.4, 更早 = 0.2
 *
 * 曲线设计:
 *   - 0-24h:   1.0 (当天新闻, 不衰减)
 *   - 1-7 天:  线性 1.0 -> 0.7 (本周热点)
 *   - 7-30 天: 线性 0.7 -> 0.4 (本月动态)
 *   - >30 天:  0.2 (历史归档, 保留但权重极低)
 *
 * @param publishedAt ISO 8601 字符串
 * @returns 0.2-1.0 的衰减系数
 */
export function computeTimeDecay(publishedAt: string): number {
  const now = Date.now()
  const pub = new Date(publishedAt).getTime()
  if (Number.isNaN(pub)) return 0.2 // 解析失败兜底, 不直接返 0 防止误杀
  const hoursAgo = (now - pub) / (1000 * 60 * 60)

  if (hoursAgo <= 24) return 1.0
  if (hoursAgo <= 24 * 7) {
    // 1-7 天: 1.0 -> 0.7 线性
    const dayProgress = (hoursAgo - 24) / (24 * 6) // 0-1
    return 1.0 - 0.3 * dayProgress
  }
  if (hoursAgo <= 24 * 30) {
    // 7-30 天: 0.7 -> 0.4 线性
    const dayProgress = (hoursAgo - 24 * 7) / (24 * 23) // 0-1
    return 0.7 - 0.3 * dayProgress
  }
  return 0.2
}

/**
 * 计算单条 RawItem 的综合权重
 *
 * 公式: (baseWeight × 0.6 + dynamicScore × 10 × 0.4) × timeDecay
 *
 * @param sourceType   源类型 (决定 baseWeight)
 * @param dynamicScore 0-1, 来自 Tavily score / search rank (默认 0.5, 无动态分时)
 * @param publishedAt  ISO 8601, 用于计算 timeDecay
 * @returns 0-10 的综合权重, 用于 final_score 加权
 *
 * @example
 * // 官方源 + 高动态分 + 当天
 * computeSourceWeight('official', 0.9, new Date().toISOString())
 * // -> (10 × 0.6 + 0.9 × 10 × 0.4) × 1.0 = (6 + 3.6) × 1.0 = 9.6
 *
 * // 媒体源 + 中动态分 + 7 天前
 * computeSourceWeight('media', 0.5, '2026-07-14T00:00:00Z')
 * // -> (5 × 0.6 + 0.5 × 10 × 0.4) × 0.7 = (3 + 2) × 0.7 = 3.5
 */
export function computeSourceWeight(
  sourceType: SourceType,
  dynamicScore: number,
  publishedAt: string
): number {
  const base = SOURCE_TYPE_WEIGHTS[sourceType].baseWeight
  const decay = computeTimeDecay(publishedAt)
  // 钳制 dynamicScore 到 [0, 1] 防止异常输入
  const ds = Math.max(0, Math.min(1, dynamicScore))
  return (base * 0.6 + ds * 10 * 0.4) * decay
}
