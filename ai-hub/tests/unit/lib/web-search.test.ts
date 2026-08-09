// tests/unit/lib/web-search.test.ts
// v1.1.29 (2026-08-01): 独立联网搜索入口 — 博查 + Tavily 双源并行
// v1.1.45 (2026-08-09): DeepSeek 原生搜索优先 → 博查/Tavily fallback
// 覆盖: DeepSeek 优先 / DeepSeek 失败或空 → fallback / 双源合并去重 / 失败隔离 / 空结果
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { searchWeb } from '@/lib/web-search'

vi.mock('@/lib/llm-deepseek', () => ({
  deepseekSearchResults: vi.fn()
}))
vi.mock('@/lib/sources-bocha', () => ({
  searchBocha: vi.fn()
}))
vi.mock('@/lib/sources-tavily', () => ({
  fetchTavily: vi.fn()
}))

import { deepseekSearchResults } from '@/lib/llm-deepseek'
import { searchBocha } from '@/lib/sources-bocha'
import { fetchTavily } from '@/lib/sources-tavily'

const mockDS = vi.mocked(deepseekSearchResults)
const mockBocha = vi.mocked(searchBocha)
const mockTavily = vi.mocked(fetchTavily)

beforeEach(() => {
  mockDS.mockReset()
  mockBocha.mockReset()
  mockTavily.mockReset()
})

describe('searchWeb (v1.1.45 DeepSeek 优先 + fallback)', () => {
  it('DeepSeek 成功 → 只返回 DeepSeek 结果 (不调博查/Tavily)', async () => {
    mockDS.mockResolvedValue([
      { title: 'DS A', url: 'https://x.com/a', snippet: 'ds' },
      { title: 'DS B', url: 'https://x.com/b', snippet: 'ds' }
    ])
    const res = await searchWeb('AI 新闻', 5, 'tr-1')
    expect(res).toHaveLength(2)
    expect(res[0]!.title).toBe('DS A')
    expect(mockBocha).not.toHaveBeenCalled()
    expect(mockTavily).not.toHaveBeenCalled()
  })

  it('DeepSeek 空结果 → fallback 博查 + Tavily', async () => {
    mockDS.mockResolvedValue([])
    mockBocha.mockResolvedValue([
      { title: 'B', url: 'https://b.com/x', snippet: 'bocha' }
    ])
    mockTavily.mockResolvedValue([])
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('B')
  })

  it('DeepSeek 抛错 → fallback 博查 + Tavily (失败隔离)', async () => {
    mockDS.mockRejectedValue(new Error('ds down'))
    mockBocha.mockResolvedValue([
      { title: 'B', url: 'https://b.com/x', snippet: 's' }
    ])
    mockTavily.mockResolvedValue([])
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('B')
  })

  it('fallback: 博查 + Tavily 结果合并 + URL 去重 (重复 URL 保留博查优先)', async () => {
    mockDS.mockRejectedValue(new Error('ds down'))
    mockBocha.mockResolvedValue([
      { title: 'A', url: 'https://x.com/a', snippet: 'bocha' }
    ])
    mockTavily.mockResolvedValue([
      { title: 'A 重复', url: 'https://x.com/a', content: 'tavily 同 URL', score: 0.9 },
      { title: 'B', url: 'https://x.com/b', content: 'tavily 独家', score: 0.8 }
    ])
    const res = await searchWeb('AI 新闻', 5, 'tr-1')
    expect(res).toHaveLength(2)
    expect(res[0]!.title).toBe('A')          // 博查优先 (信息量降序)
    expect(res[1]!.title).toBe('B')
  })

  it('fallback: 博查失败 → 只用 Tavily (失败隔离)', async () => {
    mockDS.mockRejectedValue(new Error('ds down'))
    mockBocha.mockRejectedValue(new Error('bocha down'))
    mockTavily.mockResolvedValue([
      { title: 'T', url: 'https://t.com/x', content: 's', score: 0.5 }
    ])
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('T')
  })

  it('fallback: Tavily 失败 → 只用博查 (失败隔离)', async () => {
    mockDS.mockRejectedValue(new Error('ds down'))
    mockBocha.mockResolvedValue([
      { title: 'B', url: 'https://b.com/x', snippet: 's' }
    ])
    mockTavily.mockRejectedValue(new Error('tavily down'))
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('B')
  })

  it('全链路失败 → 返 [] (不抛错)', async () => {
    mockDS.mockRejectedValue(new Error('ds down'))
    mockBocha.mockRejectedValue(new Error('down'))
    mockTavily.mockRejectedValue(new Error('down'))
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toEqual([])
  })

  it('maxResults 截断 (DeepSeek 路径)', async () => {
    mockDS.mockResolvedValue([
      { title: '1', url: 'https://a.com/1', snippet: '' },
      { title: '2', url: 'https://a.com/2', snippet: '' }
    ])
    const res = await searchWeb('q', 1, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('1')
  })

  it('maxResults 截断 (fallback 路径)', async () => {
    mockDS.mockRejectedValue(new Error('ds down'))
    mockBocha.mockResolvedValue([
      { title: '1', url: 'https://a.com/1', snippet: '' },
      { title: '2', url: 'https://a.com/2', snippet: '' }
    ])
    mockTavily.mockResolvedValue([])
    const res = await searchWeb('q', 1, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('1')
  })
})
