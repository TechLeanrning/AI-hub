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
  /**
   * v1.1.15 (2026-08-01, proposal 2026-08-01-decision-card.md): 决策卡 (圣经 §E.2)
   * - optional: LLM 未输出 / IDB 旧数据 时无该字段, UI 降级不渲染
   * - 与 v2 Event 平铺字段 (impact_level/action_items/risks) 语义一致, 结构按圣经 E.2 嵌套
   */
  decision?: {
    recommendation: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
    impact_level: 1 | 2 | 3 | 4 | 5
    action_items: string[]
    risks: string[]
    timeframe: 'today' | 'this_week' | 'this_month' | 'this_quarter' | 'watch'
  }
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
    // v1.1.39: GitHub 周报板块 (language 类型占比 + 万星 Top3)
    //   optional: 旧周报缓存 / 抓取失败 / 用户关闭开关 时无该字段, 渲染端降级不展示
    github?: GitHubWeeklyStat
  }
  generated_at: string // ISO 8601
  traceId: string
}

// === v1.1.39 GitHub 周报板块类型 (proposal 2026-08-02) ===

/** 单个类型切片 (饼图扇区) — v1.1.42: label 为 AI 领域 (LLM/Agent/MCP 等), 非编程语言 */
export interface GitHubTypeSlice {
  label: string // AI 领域, '其他' 兜底
  count: number // 该领域 repo 数
  percent: number // 0-100, 1 位小数
  repos: Array<{ fullName: string; url: string; stars: number }> // 该类 Top 5 (交互展开用)
}

/** 热门 repo (万星 Top3 / 活跃兜底 Top1) */
export interface GitHubTopRepo {
  fullName: string // e.g. 'openai/agent-sdk'
  url: string // 可点击外链
  stars: number
  description?: string
  language: string | null
  fallback: boolean // true = 来自"本周活跃"兜底查询 (非本周新增 created)
}

/** GitHub 周报结构化数据 (由 sources-github-weekly 聚合, 纯统计不调 LLM) */
export interface GitHubWeeklyStat {
  weekStart: string
  weekEnd: string
  total: number // 本周新增 AI 相关 repo 总数 (GitHub search total_count 汇总)
  typeDistribution: GitHubTypeSlice[] // 按 count 降序, 最多 8 类 + 其余并入 '其他'
  topRepos: GitHubTopRepo[] // 万星 Top3; 无万星 → 本周活跃 Top1 (fallback=true)
  generatedAt: string
}
