// src/lib/sources-search-templates.ts
// M2b-sources-llm-search: 内置搜索模板库 (PRD v1.4 §8.2, module-specs/M2b §4.2)
//
// 设计要点:
// - 模板对象把"如何问" (buildQuery) 与"如何转 raw" (toRawItems) 分开, 给上层 (M4 / M8)
//   灵活调度 (同一 query 可换不同 RawItem meta)
// - 每个模板的 toRawItems 都把 source 设为 'llm-search', meta.query / source_template
//   用于 M3 parser 二次过滤 + M5 UI 显示
// - external_id 加前缀避免和 M2a 重复 (URL 同名也能区分)
//
// v1.1.7 (2026-07-20): DAILY + WEEKLY 模板 buildQuery 改动态日期
//   - 旧版 WEEKLY query 硬编码 "this week ..." -> 豆包 web_search 不知道是哪周, 返回泛泛结果
//   - 新版 DAILY 注入今天日期, WEEKLY 注入本周一~今天日期范围
//   - 让搜索引擎拿到强时间锚点, 返回真正当天/当周的内容
//
// v2 (2026-07-21, proposal 2026-07-21-intelligence-pipeline-v2.md §2.2.5): Query 窄化
//   - 诊断坑 #2: 旧 DAILY 模板塞 10+ 关键词 (AI/LLM/Agent/MCP/...) 太宽, 搜索引擎返回营销号
//   - 加 4 个 site 限定窄模板 (openai-official / anthropic-official / arxiv-papers / hf-trending)
//   - 每个窄模板带 source_weight / source_type / vendor meta (withWeight helper)
//   - 保留 DAILY/WEEKLY 作兜底 (覆盖面广, 营销号风险高但作为补充源)
//
// 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'
import type { SourceType } from './source-weights'

/**
 * 模板接口 (spec §2)
 * - template: 人读字符串, 显示在 Debug 日志 + 模板列表 UI
 * - buildQuery: 给 params (vendor/model/date) -> 实际查询字符串
 * - toRawItems: 把 SearchResult[] 转为带 meta 的 RawItem[]
 */
export interface SearchTemplate {
  id: string
  description: string
  template: string // 人读模板
  buildQuery: (params: Record<string, string>) => string
  toRawItems: (results: SearchResult[], query: string) => RawItem[]
}

// === 日期 helper (v1.1.7: 给 DAILY/WEEKLY buildQuery 用) ===

/** 格式化日期为中文 YYYY年M月D日 (不加前导零, 更接近搜索习惯) */
function formatZhDate(d: Date): string {
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/**
 * 计算本周一~今天的日期范围 (与 parser-weekly.ts:getCurrentWeekRange 同款逻辑)
 * - 周一: weekStart=weekEnd=今天 (1 天窗口)
 * - 周日: weekStart=周一, weekEnd=今天=周日 (7 天窗口)
 * 不 import parser-weekly 避免 circular dep (RawItem -> ... 链)
 */
function getCurrentWeekRange(): { weekStart: Date; weekEnd: Date } {
  const now = new Date()
  const dayOfWeek = now.getDay() // 0=Sun, 1=Mon, ..., 6=Sat
  const offsetToThisMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1
  const thisMonday = new Date(now)
  thisMonday.setDate(now.getDate() - offsetToThisMonday)
  return { weekStart: thisMonday, weekEnd: now }
}

// === v2 (2026-07-21) helper: 月份标签 + withWeight ===

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']

/**
 * 当前月份标签 (中/英/紧凑/年)
 * - 与 sources-ranking-llm.ts currentMonthLabels 同款逻辑, 不 export 避免改 lib 公开接口
 * - 窄模板 buildQuery 用 en 字段 (site:openai.com new model release announcement July 2026)
 */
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

/**
 * v2 withWeight helper: 生成带 source_weight / source_type / vendor meta 的 toRawItems
 * - 包装 SearchResult -> RawItem 转换, 自动注入可信度元数据
 * - source_weight 用于 event-ranker.final_score 加权 (proposal §2.4.1)
 * - source_type 用于 event-cluster.computeConfidence 多源验证 (proposal §2.3.5)
 * - vendor 用于 entity_extract LLM 抽取锚点
 *
 * @param prefix         external_id 前缀 (避免和 M2a 重复)
 * @param templateId     source_template 值 (M3 parser 二次过滤用)
 * @param weight         1-10, 静态权重 (official=10, paper=9, repo=7)
 * @param sourceType     源类型 (进 meta.source_type)
 * @param vendor         厂商名 (进 meta.vendor)
 */
function withWeight(
  prefix: string,
  templateId: string,
  weight: number,
  sourceType: SourceType,
  vendor: string
): (results: SearchResult[], query: string) => RawItem[] {
  return (results, query) =>
    results.map((r, i) => ({
      source: 'llm-search',
      external_id: `${prefix}-${Date.now()}-${i}`,
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      published_at: r.publishedAt ?? new Date().toISOString(),
      meta: {
        query,
        source_template: templateId,
        source_weight: weight,
        source_type: sourceType,
        vendor
      }
    }))
}

// === Template 1: 价格变化追踪 ===
// 用于 L2 /infra 页面 + 用户主动触发, 配合 M2c pricing 监控

export const PRICE_CHANGE_TEMPLATE: SearchTemplate = {
  id: 'price-change',
  description: '追踪 LLM API 价格变化',
  template: '{vendor} {model} API price change {date}',
  buildQuery: ({ vendor, model, date }) =>
    `${vendor} ${model} API price change ${date}`,
  toRawItems: (results, query) =>
    results.map((r, i) => ({
      source: 'llm-search',
      external_id: `price-${Date.now()}-${i}`,
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      published_at: r.publishedAt ?? new Date().toISOString(),
      meta: { query, source_template: 'price-change' }
    }))
}

// === Template 2: 官方公告兜底 ===
// 当 M2a 的 hn/github/arxiv + 5 个 blog 都拿不到时, 用联网搜索补

export const OFFICIAL_ANNOUNCEMENT_TEMPLATE: SearchTemplate = {
  id: 'official-announcement',
  description: '官方公告兜底',
  template: '{vendor} latest official announcement',
  buildQuery: ({ vendor }) => `${vendor} official blog latest announcement`,
  toRawItems: (results, query) =>
    results.map((r, i) => ({
      source: 'llm-search',
      external_id: `announce-${Date.now()}-${i}`,
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      published_at: r.publishedAt ?? new Date().toISOString(),
      meta: { query, source_template: 'official-announcement' }
    }))
}

// === Template 3: 当天 AI 产品发布 (v1.1.7 新增) ===
// Daily Brief 触发, 找今天新模型 / 新 API
// buildQuery 注入今天日期 -> 豆包 web_search 拿到强时间锚点, 返回真正当天内容

export const DAILY_PRODUCT_TEMPLATE: SearchTemplate = {
  id: 'daily-product',
  description: '当天 AI 产品发布综合',
  template: '{today} today AI new model launch product API announcement',
  buildQuery: () => {
    const today = formatZhDate(new Date())
    return `${today} today AI new model launch product API announcement`
  },
  toRawItems: (results, query) =>
    results.map((r, i) => ({
      source: 'llm-search',
      external_id: `daily-${Date.now()}-${i}`,
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      published_at: r.publishedAt ?? new Date().toISOString(),
      meta: { query, source_template: 'daily-product' }
    }))
}

// === Template 4: 本周 AI 产品发布 (v1.1.7 改: 静态 -> 动态日期范围) ===
// weekly 周报触发, 找本周新模型 / 新 API
// 旧版 buildQuery 返 "this week new AI product launches..." -> 搜索引擎不知是哪周
// 新版注入本周一~今天日期范围 -> 真正返回本周内容

export const WEEKLY_PRODUCT_TEMPLATE: SearchTemplate = {
  id: 'weekly-product',
  description: '本周 AI 产品发布综合',
  template: '{weekStart}-{weekEnd} this week AI new product launches',
  buildQuery: () => {
    const { weekStart, weekEnd } = getCurrentWeekRange()
    return `${formatZhDate(weekStart)}-${formatZhDate(weekEnd)} this week AI new product launches models APIs announcements`
  },
  toRawItems: (results, query) =>
    results.map((r, i) => ({
      source: 'llm-search',
      external_id: `weekly-${Date.now()}-${i}`,
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      published_at: r.publishedAt ?? new Date().toISOString(),
      meta: { query, source_template: 'weekly-product' }
    }))
}

// === v2 (2026-07-21) Template 5-8: 4 个 site 限定窄模板 ===
// proposal §2.2.5: 解决坑 #2 (query 太宽), 每个模板 site 限定 + 厂商锚点 + 月份动态
// - 走豆包 web_search (内网可达), site: 限定域名避免营销号
// - 每个模板带 source_weight / source_type / vendor (withWeight helper)
// - 与 DAILY/WEEKLY 兜底共存: 4 窄模板拿精准官方源, DAILY/WEEKLY 拿综合兜底

export const OPENAI_OFFICIAL_TEMPLATE: SearchTemplate = {
  id: 'openai-official',
  description: 'OpenAI 官方动态 (site 限定)',
  template: 'site:openai.com new model release announcement {month}',
  buildQuery: () => `site:openai.com new model release announcement ${currentMonthLabels().en}`,
  toRawItems: withWeight('openai-official', 'openai-official', 10, 'official', 'openai')
}

export const ANTHROPIC_OFFICIAL_TEMPLATE: SearchTemplate = {
  id: 'anthropic-official',
  description: 'Anthropic 官方动态 (site 限定)',
  template: 'site:anthropic.com news Claude release {month}',
  buildQuery: () => `site:anthropic.com news Claude release ${currentMonthLabels().en}`,
  toRawItems: withWeight('anthropic-official', 'anthropic-official', 10, 'official', 'anthropic')
}

export const ARXIV_PAPERS_TEMPLATE: SearchTemplate = {
  id: 'arxiv-papers',
  description: 'arXiv AI 论文 (site 限定)',
  template: 'arxiv cs.AI cs.LG {month} LLM agent benchmark',
  buildQuery: () => `arxiv cs.AI cs.LG ${currentMonthLabels().en} LLM agent benchmark`,
  toRawItems: withWeight('arxiv-papers', 'arxiv-papers', 9, 'paper', 'arxiv')
}

export const HF_TRENDING_TEMPLATE: SearchTemplate = {
  id: 'hf-trending',
  description: 'HuggingFace 新模型 (site 限定)',
  template: 'site:huggingface.co new model trending {month}',
  buildQuery: () => `site:huggingface.co new model trending ${currentMonthLabels().en}`,
  toRawItems: withWeight('hf-trending', 'hf-trending', 8, 'repo', 'huggingface')
}

/**
 * 内置模板列表 - 给上层 (M4 调度 / DebugPanel) 选择用
 * 顺序按 spec §4.2 排 (v1.1.7: 加 daily-product 在 weekly 前)
 * v2 (2026-07-21): 加 4 个 site 限定窄模板 (proposal §2.2.5)
 */
export const searchTemplates: readonly SearchTemplate[] = [
  PRICE_CHANGE_TEMPLATE,
  OFFICIAL_ANNOUNCEMENT_TEMPLATE,
  DAILY_PRODUCT_TEMPLATE,
  WEEKLY_PRODUCT_TEMPLATE,
  OPENAI_OFFICIAL_TEMPLATE,
  ANTHROPIC_OFFICIAL_TEMPLATE,
  ARXIV_PAPERS_TEMPLATE,
  HF_TRENDING_TEMPLATE
] as const
