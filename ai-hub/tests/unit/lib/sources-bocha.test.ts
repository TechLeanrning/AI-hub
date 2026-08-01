// tests/unit/lib/sources-bocha.test.ts
// v1.1.19 (2026-08-01): 博查客户端测试
// 覆盖: 无 key 抛错 / 正常请求转换 / 失败 safeCall 兜底 / searchBocha 空数组

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SearchResult } from '@/types/llm'

describe('sources-bocha', () => {
  const originalFetch = globalThis.fetch
  const originalEnv = { ...import.meta.env }

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    globalThis.fetch = originalFetch
  })

  it('无 API key → fetchBocha 抛错, searchBocha safeCall 兜底返 []', async () => {
    // 动态 import (模块顶层读 env, 需重置)
    vi.stubGlobal('import.meta.env', { ...originalEnv, VITE_BOCHA_API_KEY: undefined })
    const { searchBocha } = await import('@/lib/sources-bocha')
    const r = await searchBocha('test')
    expect(r).toEqual([])
  })

  it('正常请求 → 转换 SearchResult (summary 优先, 带 publishedAt)', async () => {
    vi.stubGlobal('import.meta.env', { ...originalEnv, VITE_BOCHA_API_KEY: 'test-key' })
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        // 实测响应: { code, data: { webPages: { value } } } — data 包层
        code: 200,
        data: {
          webPages: {
            value: [
              {
                name: 'DeepSeek 发布 V4',
                url: 'https://api-docs.deepseek.com/news/v4',
                siteName: 'DeepSeek',
                snippet: '短摘要',
                summary: '长摘要: DeepSeek V4 发布, 支持 1M context, 价格 1 元/百万',
                datePublished: '2026-08-01T00:00:00+08:00'
              }
            ]
          }
        }
      })
    })
    vi.stubGlobal('fetch', mockFetch)

    const { fetchBocha, bochaToSearchResult } = await import('@/lib/sources-bocha')
    const pages = await fetchBocha({ query: 'DeepSeek V4 发布', count: 5 })
    expect(pages).toHaveLength(1)

    const result: SearchResult = bochaToSearchResult(pages[0]!)
    expect(result.title).toBe('DeepSeek 发布 V4')
    expect(result.url).toBe('https://api-docs.deepseek.com/news/v4')
    // summary 优先于 snippet
    expect(result.snippet).toContain('长摘要')
    expect(result.publishedAt).toBe('2026-08-01T00:00:00+08:00')
  })

  it('博查 API 错误 → fetchBocha 抛错', async () => {
    vi.stubGlobal('import.meta.env', { ...originalEnv, VITE_BOCHA_API_KEY: 'test-key' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429, text: async () => 'rate limit' }))

    const { fetchBocha } = await import('@/lib/sources-bocha')
    await expect(fetchBocha({ query: 'q' })).rejects.toThrow(/429/)
  })
})
