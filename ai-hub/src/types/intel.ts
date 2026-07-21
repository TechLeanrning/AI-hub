// src/types/intel.ts
// 情报核心类型 (PRD v1.4 §12.1 + §12.2)

export type IntelCategory = 'L0' | 'L1' | 'L2' | 'L3' | 'L4'

/** 原始情报 (数据源输出,未经 LLM 处理) */
export interface RawItem {
  // v2 (2026-07-21) 扩: 加 'tavily' | 'rss-mirror' (proposal §2.2.3 §2.2.4)
  // 走 §10.11 L3 扩展, 不破旧源 (hn/arxiv 保留为类型, v1.1.6 已从 ALL_SOURCES 移除但类型宽容)
  source: 'hn' | 'github' | 'arxiv' | 'blog' | 'pricing' | 'llm-search' | 'tavily' | 'rss-mirror'
  external_id: string
  title: string
  url: string
  snippet?: string
  published_at: string // ISO 8601
  meta?: Record<string, unknown>
}

/** 已处理情报 (LLM 解析输出,含分类+评分) */
export interface IntelItem extends RawItem {
  id: string // UUID, 本地生成
  category: IntelCategory
  summary: string // 80-150 字
  why_it_matters: string // 100-200 字
  impact_area: Array<'model' | 'tool' | 'cost' | 'ecosystem'>
  time_sensitivity: 'short' | 'medium' | 'long'
  score: number // 1-10, 1 位小数
  user_score_override?: number
  fetched_at: string
  ai_processed_at: string
}

/** 周报 (Weekly Insight) — v1.1.1 移入 types/ (之前误放在 lib/parser-weekly, 修复全项目 import path) */
export interface WeeklyInsight {
  id: string // UUID
  weekStart: string // ISO date YYYY-MM-DD, 周一
  weekEnd: string // ISO date YYYY-MM-DD, 周日
  markdown: string // 800-1500 字
  meta: {
    itemCount: number
    byCategory: Record<IntelCategory, number> // L0-L4 计数
    topItems: IntelItem[] // 分数 Top 5
  }
  generated_at: string // ISO 8601
  traceId: string
}
