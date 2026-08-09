// tests/unit/lib/llm-deepseek/search-results.test.ts
// v1.1.45: DeepSeek 原生结构化搜索 (deepseekSearchResults) 纯函数测试
// 覆盖: extractSearchResultsJson 防御解析 (裸数组 / {items} / {results} / 代码块 / 截断 / 过滤非法项)

import { describe, it, expect } from 'vitest'
import { extractSearchResultsJson } from '@/lib/llm-deepseek/client'

describe('extractSearchResultsJson', () => {
  it('裸 JSON 数组解析', () => {
    const content = JSON.stringify([
      { title: 'A', url: 'https://a.com/x', snippet: '摘要', publishedAt: '2026-08-09' },
      { title: 'B', url: 'https://b.com/x', snippet: 's2' }
    ])
    const res = extractSearchResultsJson(content, 10)
    expect(res).toHaveLength(2)
    expect(res[0]).toMatchObject({ title: 'A', url: 'https://a.com/x', snippet: '摘要', publishedAt: '2026-08-09' })
  })

  it('markdown 代码块包裹解析', () => {
    const content = '```json\n' + JSON.stringify([{ title: 'A', url: 'https://a.com/x', snippet: 's' }]) + '\n```'
    const res = extractSearchResultsJson(content, 10)
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('A')
  })

  it('{items: [...]} 对象包裹解析', () => {
    const content = JSON.stringify({ items: [{ title: 'A', url: 'https://a.com/x', snippet: 's' }] })
    const res = extractSearchResultsJson(content, 10)
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('A')
  })

  it('{results: [...]} 对象包裹解析', () => {
    const content = JSON.stringify({ results: [{ title: 'A', url: 'https://a.com/x', snippet: 's' }] })
    const res = extractSearchResultsJson(content, 10)
    expect(res).toHaveLength(1)
  })

  it('link 字段兜底 (无 url 字段时用 link)', () => {
    const content = JSON.stringify([{ title: 'A', link: 'https://a.com/x', summary: '摘要' }])
    const res = extractSearchResultsJson(content, 10)
    expect(res[0]!.url).toBe('https://a.com/x')
    expect(res[0]!.snippet).toBe('摘要')
  })

  it('maxResults 截断', () => {
    const content = JSON.stringify([
      { title: '1', url: 'https://a.com/1', snippet: '' },
      { title: '2', url: 'https://a.com/2', snippet: '' },
      { title: '3', url: 'https://a.com/3', snippet: '' }
    ])
    const res = extractSearchResultsJson(content, 2)
    expect(res).toHaveLength(2)
    expect(res[0]!.title).toBe('1')
    expect(res[1]!.title).toBe('2')
  })

  it('非法项过滤 (缺 title 或 url)', () => {
    const content = JSON.stringify([
      { title: '', url: 'https://a.com/x', snippet: '无标题' },
      { title: '无URL', url: '', snippet: 's' },
      { title: 'OK', url: 'https://c.com/x', snippet: '合法' }
    ])
    const res = extractSearchResultsJson(content, 10)
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('OK')
  })

  it('snippet 截断到 500 字', () => {
    const content = JSON.stringify([{ title: 'A', url: 'https://a.com/x', snippet: 'x'.repeat(800) }])
    const res = extractSearchResultsJson(content, 10)
    expect(res[0]!.snippet).toHaveLength(500)
  })

  it('非 JSON 内容 → 空数组 (不抛错)', () => {
    expect(extractSearchResultsJson('模型返回的不是JSON', 10)).toEqual([])
    expect(extractSearchResultsJson('', 10)).toEqual([])
  })

  it('JSON 但缺数组片段 → 空数组', () => {
    expect(extractSearchResultsJson('{"error":"no data"}', 10)).toEqual([])
  })
})
