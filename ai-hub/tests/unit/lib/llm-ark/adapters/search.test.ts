// tests/unit/lib/llm-ark/adapters/search.test.ts
// v1.1.1: 豆包 web search 端点 (open.feedcoopapi.com/search_api/web_search)
// v1.1.3 扩: 加 Result.WebResults 真实路径 + PascalCase 字段兼容 (实测 2026-07-14)
// 覆盖: extractResults 4 种响应路径 + 4 种 snippet 命名 + searchWithArk 错误兜底 + count 透传

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Logger } from '@/lib/debug-logger'
import { searchWithArk } from '@/lib/llm-ark/adapters/search'

const noopLogger: Logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn()
}

describe('llm-ark/adapters/search — searchWithArk (豆包 web_search)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // v1.1.3: 真实 API 响应结构 (PascalCase 字段)
  it('路径 0 (v1.1.3 真实): Result.WebResults[] PascalCase → 抠出 (Title/Url/Snippet)', async () => {
    const invoker = vi.fn(async () => ({
      ResponseMetadata: { RequestId: 'abc' },
      Result: {
        ResultCount: 2,
        WebResults: [
          { Id: '1', SortId: 1, Title: 'DeepSeek', SiteName: 'DeepSeek', Url: 'https://www.deepseek.com', Snippet: '官方主页', Summary: '深度求索' },
          { Id: '2', SortId: 2, Title: 'OpenAI', SiteName: 'OpenAI', Url: 'https://openai.com', Snippet: 'AI 研究', Summary: 'GPT 团队' }
        ]
      }
    }))
    const r = await searchWithArk('DeepSeek V3', 10, invoker, noopLogger)
    expect(r).toHaveLength(2)
    expect(r[0]).toEqual({ title: 'DeepSeek', url: 'https://www.deepseek.com', snippet: '官方主页' })
    expect(r[1]).toEqual({ title: 'OpenAI', url: 'https://openai.com', snippet: 'AI 研究' })
  })

  // v1.1.3: PascalCase 兼容 - Content/Summary 也可作 snippet
  it('路径 0: PascalCase 字段 Content/Summary 也可作 snippet (兼容)', async () => {
    const invoker = vi.fn(async () => ({
      Result: {
        WebResults: [
          { Title: 'A', Url: 'https://a.com', Content: 'via content' },
          { Title: 'B', Url: 'https://b.com', Summary: 'via summary' }
        ]
      }
    }))
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toHaveLength(2)
    expect(r[0]!.snippet).toBe('via content')
    expect(r[1]!.snippet).toBe('via summary')
  })

  it('路径 1: 顶层 results[] → 抠出 (title + url + content/snippet)', async () => {
    const invoker = vi.fn(async () => ({
      results: [
        { title: 'A', url: 'https://a.com', content: 'sa' },
        { title: 'B', url: 'https://b.com', snippet: 'sb' }
      ]
    }))
    const r = await searchWithArk('GPT-5', 10, invoker, noopLogger)
    expect(r).toHaveLength(2)
    expect(r[0]).toEqual({ title: 'A', url: 'https://a.com', snippet: 'sa' })
    expect(r[1]).toEqual({ title: 'B', url: 'https://b.com', snippet: 'sb' })
  })

  it('路径 2: data.results[] → 抠出', async () => {
    const invoker = vi.fn(async () => ({
      data: {
        results: [{ title: 'X', url: 'https://x.com', snippet: 'sx' }]
      }
    }))
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toHaveLength(1)
    expect(r[0]!.title).toBe('X')
  })

  it('路径 3: data.data.results[] (双层嵌套) → 抠出', async () => {
    const invoker = vi.fn(async () => ({
      data: {
        data: {
          results: [{ title: 'Y', url: 'https://y.com', snippet: 'sy' }]
        }
      }
    }))
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toHaveLength(1)
    expect(r[0]!.title).toBe('Y')
  })

  it('snippet 字段命名兼容: content > snippet > summary > description', async () => {
    const invoker = vi.fn(async () => ({
      results: [
        { title: 'a', url: 'https://a.com', content: 'via content' },
        { title: 'b', url: 'https://b.com', snippet: 'via snippet' },
        { title: 'c', url: 'https://c.com', summary: 'via summary' },
        { title: 'd', url: 'https://d.com', description: 'via description' },
        { title: 'e', url: 'https://e.com' } // 无 snippet 类字段 → 过滤掉
      ]
    }))
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toHaveLength(4)
    expect(r[0]!.snippet).toBe('via content')
    expect(r[1]!.snippet).toBe('via snippet')
    expect(r[2]!.snippet).toBe('via summary')
    expect(r[3]!.snippet).toBe('via description')
  })

  it('过滤掉不合规条目 (缺 title / url)', async () => {
    const invoker = vi.fn(async () => ({
      results: [
        { title: 'valid', url: 'https://v.com', snippet: 'sv' },
        { title: 'no url', snippet: 'sx' },
        { url: 'https://nt.com', snippet: 'sn' },           // no title
        null,
        'not an object'
      ]
    }))
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toHaveLength(1)
    expect(r[0]!.title).toBe('valid')
  })

  it('所有路径都没 results → 返 [], 走 warn 日志', async () => {
    const invoker = vi.fn(async () => ({
      message: 'no results'
    }))
    const r = await searchWithArk('Q', 10, invoker, noopLogger)
    expect(r).toEqual([])
    expect(noopLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('0 results'),
      expect.objectContaining({ fn: 'searchWithArk' })
    )
  })

  it('response 是 null → 返 []', async () => {
    const invoker = vi.fn(async () => null)
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toEqual([])
  })

  it('response 是字符串 (JSON 异常) → 返 []', async () => {
    const invoker = vi.fn(async () => 'not json')
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toEqual([])
  })

  it('invoker 抛错 → safeCall-style 兜底返 [], 走 warn', async () => {
    const invoker = vi.fn(async () => { throw new Error('network down') })
    const r = await searchWithArk('q', 10, invoker, noopLogger)
    expect(r).toEqual([])
    expect(noopLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('call failed'),
      expect.objectContaining({ fn: 'searchWithArk' })
    )
  })

  it('空 query → 不调 invoker, 返 []', async () => {
    const invoker = vi.fn(async () => [])
    const r = await searchWithArk('   ', 10, invoker, noopLogger)
    expect(r).toEqual([])
    expect(invoker).not.toHaveBeenCalled()
  })

  it('invoker 收到 trim 后的 query + count + 30000ms timeout', async () => {
    const invoker = vi.fn(async () => [])
    await searchWithArk('  GPT-5 release  ', 7, invoker, noopLogger)
    expect(invoker).toHaveBeenCalledWith('GPT-5 release', 7, 30000)
  })
})