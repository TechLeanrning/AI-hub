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
// 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'

/**
 * 模板接口 (spec §2)
 * - template: 人读字符串, 显示在 Debug 日志 + 模板列表 UI
 * - buildQuery: 给 params (vendor/model/date) → 实际查询字符串
 * - toRawItems: 把 SearchResult[] 转为带 meta 的 RawItem[]
 */
export interface SearchTemplate {
  id: string
  description: string
  template: string // 人读模板
  buildQuery: (params: Record<string, string>) => string
  toRawItems: (results: SearchResult[], query: string) => RawItem[]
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

// === Template 3: 本周 AI 产品发布 ===
// weekly 周报触发, 找本周新模型 / 新 API

export const WEEKLY_PRODUCT_TEMPLATE: SearchTemplate = {
  id: 'weekly-product',
  description: '本周 AI 产品发布综合',
  template: 'this week new AI product launches',
  buildQuery: () => 'this week new AI product launches models APIs announcements',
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
 * 内置模板列表 — 给上层 (M4 调度 / DebugPanel) 选择用
 * 顺序按 spec §4.2 排
 */
export const searchTemplates: readonly SearchTemplate[] = [
  PRICE_CHANGE_TEMPLATE,
  OFFICIAL_ANNOUNCEMENT_TEMPLATE,
  WEEKLY_PRODUCT_TEMPLATE
] as const
