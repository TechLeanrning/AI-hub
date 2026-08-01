// tests/unit/lib/web-search.test.ts
// v1.1.29 (2026-08-01): 独立联网搜索入口 — 博查 + Tavily 双源并行 (DeepSeek web_search 生产挂起弃用后)
// 覆盖: 双源合并 + URL 去重 / 单源失败隔离 / 空结果

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { searchWeb } from '@/lib/web-search'

vi.mock('@/lib/sources-bocha', () => ({
  searchBocha: vi.fn()
}))
vi.mock('@/lib/sources-tavily', () => ({
  fetchTavily: vi.fn()
}))

import { searchBocha } from '@/lib/sources-bocha'
import { fetchTavily } from '@/lib/sources-tavily'

const mockBocha = vi.mocked(searchBocha)
const mockTavily = vi.mocked(fetchTavily)

beforeEach(() => {
  mockBocha.mockReset()
  mockTavily.mockReset()
})

describe('searchWeb (v1.1.29 双源搜索)', () => {
  it('博查 + Tavily 结果合并 + URL 去重 (同 URL 保留博查优先)', async () => {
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

  it('博查失败 → 只用 Tavily (失败隔离)', async () => {
    mockBocha.mockRejectedValue(new Error('bocha down'))
    mockTavily.mockResolvedValue([
      { title: 'T', url: 'https://t.com/x', content: 's', score: 0.5 }
    ])
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('T')
  })

  it('Tavily 失败 → 只用博查 (失败隔离)', async () => {
    mockBocha.mockResolvedValue([
      { title: 'B', url: 'https://b.com/x', snippet: 's' }
    ])
    mockTavily.mockRejectedValue(new Error('tavily down'))
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toHaveLength(1)
    expect(res[0]!.title).toBe('B')
  })

  it('双源全失败 → 返 [] (不抛错)', async () => {
    mockBocha.mockRejectedValue(new Error('down'))
    mockTavily.mockRejectedValue(new Error('down'))
    const res = await searchWeb('q', 5, 'tr-1')
    expect(res).toEqual([])
  })

  it('maxResults 截断', async () => {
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
