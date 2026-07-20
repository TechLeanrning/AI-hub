// tests/unit/lib/sources-search-templates.test.ts
// M2b-sources-llm-search: 3 模板的 buildQuery + toRawItems 单元测试

import { describe, it, expect } from 'vitest'
import type { SearchResult } from '@/types/llm'
import {
  PRICE_CHANGE_TEMPLATE,
  OFFICIAL_ANNOUNCEMENT_TEMPLATE,
  DAILY_PRODUCT_TEMPLATE,
  WEEKLY_PRODUCT_TEMPLATE,
  searchTemplates
} from '@/lib/sources-search-templates'

const sampleResults: SearchResult[] = [
  { title: 'GPT-5 announced', url: 'https://example.com/a', snippet: 'Released today', publishedAt: '2026-07-04T10:00:00Z' },
  { title: 'Claude 5 tier', url: 'https://example.com/b', snippet: 'New opus tier' }
]

describe('searchTemplates (export shape)', () => {
  it('至少导出 4 个模板, 含 spec §4.2 四个 id', () => {
    const ids = searchTemplates.map((t) => t.id)
    expect(ids).toContain('price-change')
    expect(ids).toContain('official-announcement')
    expect(ids).toContain('daily-product')
    expect(ids).toContain('weekly-product')
  })
})

describe('PRICE_CHANGE_TEMPLATE', () => {
  it('buildQuery 拼接 vendor / model / date', () => {
    expect(PRICE_CHANGE_TEMPLATE.buildQuery({
      vendor: 'OpenAI', model: 'GPT-5', date: '2026-07'
    })).toBe('OpenAI GPT-5 API price change 2026-07')
  })

  it('toRawItems 把 SearchResult 转 RawItem, source="llm-search", meta 含 query + source_template', () => {
    const items = PRICE_CHANGE_TEMPLATE.toRawItems(sampleResults, 'OpenAI GPT-5 API price change 2026-07')
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      source: 'llm-search',
      title: 'GPT-5 announced',
      url: 'https://example.com/a',
      snippet: 'Released today',
      published_at: '2026-07-04T10:00:00Z',
      meta: { query: 'OpenAI GPT-5 API price change 2026-07', source_template: 'price-change' }
    })
  })

  it('SearchResult 缺 publishedAt 时 fallback 到 now', () => {
    const items = PRICE_CHANGE_TEMPLATE.toRawItems(
      [{ title: 't', url: 'u', snippet: 's' }],
      'q'
    )
    // published_at 应该是 ISO 字符串, 不晚于 run time
    expect(typeof items[0]!.published_at).toBe('string')
    expect(new Date(items[0]!.published_at).getTime()).toBeLessThanOrEqual(Date.now())
  })

  it('external_id 前缀 "price-" 区分于其他模板', () => {
    const items = PRICE_CHANGE_TEMPLATE.toRawItems(sampleResults, 'q')
    expect(items[0]!.external_id).toMatch(/^price-/)
  })

  it('description / template 元字段', () => {
    expect(PRICE_CHANGE_TEMPLATE.id).toBe('price-change')
    expect(PRICE_CHANGE_TEMPLATE.template).toBe('{vendor} {model} API price change {date}')
    expect(typeof PRICE_CHANGE_TEMPLATE.description).toBe('string')
  })
})

describe('OFFICIAL_ANNOUNCEMENT_TEMPLATE', () => {
  it('buildQuery 用 vendor 拼接', () => {
    expect(OFFICIAL_ANNOUNCEMENT_TEMPLATE.buildQuery({ vendor: 'Anthropic' }))
      .toBe('Anthropic official blog latest announcement')
  })

  it('toRawItems 走同款 RawItem 转换, external_id 前缀 "announce-"', () => {
    const items = OFFICIAL_ANNOUNCEMENT_TEMPLATE.toRawItems(sampleResults, 'q')
    expect(items[0]!.source).toBe('llm-search')
    expect(items[0]!.external_id).toMatch(/^announce-/)
    expect(items[0]!.meta!.source_template).toBe('official-announcement')
  })

  it('description 字段', () => {
    expect(OFFICIAL_ANNOUNCEMENT_TEMPLATE.id).toBe('official-announcement')
    expect(OFFICIAL_ANNOUNCEMENT_TEMPLATE.template).toBe('{vendor} latest official announcement')
  })
})

describe('DAILY_PRODUCT_TEMPLATE', () => {
  // v1.1.7: buildQuery 注入今天日期, 给豆包 web_search 强时间锚点
  it('buildQuery 含今天中文日期 (YYYY年M月D日 today AI ...)', () => {
    const q = DAILY_PRODUCT_TEMPLATE.buildQuery({})
    // e.g. "2026年7月20日 today AI new model launch product API announcement"
    expect(q).toMatch(/\d{4}年\d+月\d+日 today AI new model launch product API announcement/)
    // 含今天
    const now = new Date()
    const todayStr = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`
    expect(q).toContain(todayStr)
  })

  it('toRawItems external_id 前缀 "daily-", source_template="daily-product"', () => {
    const items = DAILY_PRODUCT_TEMPLATE.toRawItems(sampleResults, 'q')
    expect(items[0]!.source).toBe('llm-search')
    expect(items[0]!.external_id).toMatch(/^daily-/)
    expect(items[0]!.meta!.source_template).toBe('daily-product')
  })

  it('description / template', () => {
    expect(DAILY_PRODUCT_TEMPLATE.id).toBe('daily-product')
    expect(DAILY_PRODUCT_TEMPLATE.template).toBe('{today} today AI new model launch product API announcement')
  })
})

describe('WEEKLY_PRODUCT_TEMPLATE', () => {
  // v1.1.7: buildQuery 改动态日期, 注入本周一~今天
  it('buildQuery 含本周一日期 + 今天日期 (YYYY年M月D日-YYYY年M月D日 this week ...)', () => {
    const q = WEEKLY_PRODUCT_TEMPLATE.buildQuery({})
    // e.g. "2026年7月14日-2026年7月20日 this week AI new product launches models APIs announcements"
    expect(q).toMatch(/\d{4}年\d+月\d+日-\d{4}年\d+月\d+日 this week AI new product launches models APIs announcements/)
    // 含本周一
    const now = new Date()
    const dayOfWeek = now.getDay()
    const offsetToThisMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1
    const monday = new Date(now)
    monday.setDate(now.getDate() - offsetToThisMonday)
    const mondayStr = `${monday.getFullYear()}年${monday.getMonth() + 1}月${monday.getDate()}日`
    expect(q).toContain(mondayStr)
  })

  it('toRawItems external_id 前缀 "weekly-"', () => {
    const items = WEEKLY_PRODUCT_TEMPLATE.toRawItems(sampleResults, 'q')
    expect(items[0]!.external_id).toMatch(/^weekly-/)
    expect(items[0]!.meta!.source_template).toBe('weekly-product')
  })

  it('description / template', () => {
    expect(WEEKLY_PRODUCT_TEMPLATE.id).toBe('weekly-product')
    expect(WEEKLY_PRODUCT_TEMPLATE.template).toBe('{weekStart}-{weekEnd} this week AI new product launches')
  })
})
