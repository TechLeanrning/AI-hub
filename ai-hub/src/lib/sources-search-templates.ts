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
// 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'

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

/**
 * 内置模板列表 - 给上层 (M4 调度 / DebugPanel) 选择用
 * 顺序按 spec §4.2 排 (v1.1.7: 加 daily-product 在 weekly 前)
 */
export const searchTemplates: readonly SearchTemplate[] = [
  PRICE_CHANGE_TEMPLATE,
  OFFICIAL_ANNOUNCEMENT_TEMPLATE,
  DAILY_PRODUCT_TEMPLATE,
  WEEKLY_PRODUCT_TEMPLATE
] as const
