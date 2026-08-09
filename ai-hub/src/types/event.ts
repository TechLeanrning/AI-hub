// src/types/event.ts
// v2 (2026-07-21) - 事件层类型 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.5.1)
//
// 设计要点:
// - 不破坏现有 IntelItem (文章级), Event 是事件级, 双层共存 (proposal §2.5.2)
// - EventCandidate = Layer 1 聚类输出 (多源关联, 已过滤单源)
// - Event = Layer 2 评估输出 (带 impact + recommendation, Top N)
// - Entity = LLM 抽取的实体 (model/vendor/action/date/version/benchmark)
// - source_types 用 SourceType[] (不用 Set, 便于 IndexedDB JSON 序列化)
//
// 关键:
// - IntelItem 仍保留, 作为"原始文章级情报" (InsightDetailView 用)
// - BriefView 改用 Event (事件卡, 不是文章卡)
// - 走 §10.11 L3 扩展, 不破坏现有数据契约

import type { RawItem, IntelCategory } from './intel'
import type { SourceType } from '../lib/source-weights'

/**
 * LLM 抽取的事件实体
 * - 由 task 'entity_extract' (v1.1.25 起 DeepSeek; 原 Ark glm-5.2) 从 RawItem.title + snippet 抽出
 * - 用于 signature 生成 (同事件 = 同 model + vendor + action + month)
 *
 * @example
 * // "OpenAI 发布 GPT-5, 支持 1M context"
 * { model: 'GPT-5', vendor: 'openai', action: 'release', version: '5.0', date: '2026-07-21' }
 *
 * // "Anthropic 推出 Claude Opus 5"
 * { model: 'Claude Opus 5', vendor: 'anthropic', action: 'release', version: '5', date: '2026-07-21' }
 */
export interface Entity {
  /** 模型名 (e.g. 'GPT-5' | 'Claude Opus 5' | 'DeepSeek V4') */
  model?: string
  /** 厂商 (e.g. 'openai' | 'anthropic' | 'deepseek') */
  vendor?: string
  /** 动作枚举 (决定 signature 一部分) */
  action?: 'release' | 'announce' | 'update' | 'price_drop' | 'price_raise' | 'paper' | 'funding' | 'hire' | 'other'
  /** ISO 8601, 事件发生日期 (不是抓取日期) */
  date?: string
  /** 版本号 (e.g. '5.0' | '4.1') */
  version?: string
  /** 基准测试结果 (e.g. ['SWE-bench 78%', 'MMLU 92%']) */
  benchmark?: string[]
}

/**
 * 事件候选 - Layer 1 (event-cluster) 输出
 * - 由 clusterEvents(raws, traceId) 生成
 * - 多源关联 (source_count >= 2 才晋升为 candidate, 单源过滤)
 * - 含 embedding (Ark doubao-embedding-vision-250615, 维度由模型决定) 用于 cosine 聚类兜底
 * - confidence 由 computeConfidence(candidate) 计算 (多源验证)
 */
export interface EventCandidate {
  /** 'evt-' + uuid */
  id: string
  /** 聚类 key (hash(canonicalTitle + model + vendor + action + month)), 同 sig = 同事件 */
  signature: string
  /** LLM 生成的事件标题 (e.g. "GPT-5 发布") */
  title: string
  /** LLM 合并多源后的描述 */
  summary: string
  /** 关联的文章 (≥2 才能晋升为 event) */
  sources: Array<{
    raw: RawItem
    /** 该源的 source_weight (来自 source-weights.computeSourceWeight) */
    weight: number
    /** 该源对该事件的描述 (通常用 raw.snippet) */
    snippet: string
  }>
  /** LLM 抽取的实体 (model/vendor/action/date 组合, 单个) */
  entities: Entity
  /** Ark doubao-embedding-vision-250615 向量 (维度由模型决定), 用于 cosine 聚类兜底 */
  embedding: number[]
  /** 事件首次发现时间 (ISO 8601) */
  first_seen: string
  /** 事件最后更新时间 (ISO 8601, 有新源加入就更新) */
  last_updated: string
  /** = sources.length, 多源验证用 */
  source_count: number
  /** 多源类型覆盖度 (official+media > media+media, 用 SourceType[] 便于 JSON 序列化) */
  source_types: SourceType[]
  /** 0-1, 多源验证程度 (见 event-cluster.computeConfidence) */
  confidence: number
}

/**
 * 事件 - Layer 2 (event-ranker) 输出
 * - 由 rankEvents(candidates, opts) 生成
 * - 带 impact 评估 + recommendation + timeframe
 * - Top N (默认 10) 作为 Daily Brief 候选
 *
 * final_score 计算 (event-ranker):
 *   impact_score = 0.4*model + 0.3*tool + 0.2*cost + 0.1*ecosystem
 *   final_score = impact_score * 0.7 + avg(sources.weight) * 0.3
 */
export interface Event extends EventCandidate {
  /** L0-L4 分类 (复用 IntelCategory) */
  category: IntelCategory
  /** 4 维影响分 (LLM 评估, 1-10) */
  impact: {
    model: number
    tool: number
    cost: number
    ecosystem: number
  }
  /** 加权: 0.4*model + 0.3*tool + 0.2*cost + 0.1*ecosystem */
  impact_score: number
  /** 加权: impact_score * 0.7 + avg(sources.weight) * 0.3 (源权重融入) */
  final_score: number
  /** LLM 生成, 100-200 字, 为什么重要 */
  why_it_matters: string
  /** 推荐动作 */
  recommendation: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
  /** 时间窗口 */
  timeframe: 'today' | 'this_week' | 'this_month' | 'watch'
  /**
   * v1.1.15 (2026-08-01, proposal 2026-08-01-decision-card.md): 决策卡闭环字段
   * - optional: LLM 未输出 / IDB 旧数据 时无该字段, UI 降级不渲染
   */
  /** 1-5 影响等级 (圣经 §E.2, 与 impact 4 维并存, 展示用单值) */
  impact_level?: number
  /** 3-5 条具体行动建议 (圣经 §E.2, 禁"保持关注"空话) */
  action_items?: string[]
  /** 1-3 条主要风险 (圣经 §E.2) */
  risks?: string[]
  /** 评估时间 (ISO 8601) */
  evaluated_at: string
}
