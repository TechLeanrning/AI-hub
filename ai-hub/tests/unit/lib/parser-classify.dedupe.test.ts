// tests/unit/lib/parser-classify.dedupe.test.ts
// M3 parser-classify dedupe 单测 (4 case, spec §5 强制)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ClassifyResult } from '@/lib/llm-client'
import type { IntelItem, RawItem } from '@/types/intel'

// === Mock llm-client BEFORE importing SUT ===
// classify 不直接调 dedupe, 但需要 mock classifyIntel 否则会走真 LLM
vi.mock('@/lib/llm-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-client')>()
  return {
    ...actual,
    classifyIntel: vi.fn()
  }
})

// SUT import (必须在 mock 之后)
import { classify } from '@/lib/parser-classify'
import * as llmClient from '@/lib/llm-client'

// === helpers ===

function makeRawItem(url: string, source: RawItem['source'] = 'hn'): RawItem {
  return {
    source,
    external_id: `e-${Math.random().toString(36).slice(2, 8)}`,
    title: `Mock ${url}`,
    url,
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z'
  }
}

function makeIntelItem(url: string): IntelItem {
  return {
    source: 'hn',
    external_id: 'e-1',
    title: 'Mock',
    url,
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    id: `intel-${Math.random().toString(36).slice(2, 8)}`,
    category: 'L0',
    summary: 'mock',
    why_it_matters: 'mock',
    impact_area: ['model'],
    time_sensitivity: 'medium',
    score: 7.5,
    fetched_at: '2026-07-06T00:00:00.000Z',
    ai_processed_at: '2026-07-06T00:00:00.000Z'
  }
}

function makeResult(intelItems: IntelItem[]): ClassifyResult {
  return {
    intelItems,
    failed: [],
    stats: { total: intelItems.length, classified: intelItems.length, failed: 0 }
  }
}

beforeEach(() => {
  vi.mocked(llmClient.classifyIntel).mockReset()
})

// === 测试矩阵 ===

describe('M3 parser-classify dedupe', () => {
  it('完全相同 URL (跨源: HN + GitHub) → 去重, 保留第一条', async () => {
    const hn = makeRawItem('https://example.com/article', 'hn')
    const gh = makeRawItem('https://example.com/article', 'github')
    vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(makeResult([makeIntelItem('https://example.com/article')]))

    await classify([hn, gh])

    // 透传给 M1d 的 items 应只剩 1 条 (hn 第一条)
    expect(llmClient.classifyIntel).toHaveBeenCalledWith(
      expect.objectContaining({ items: [hn] })
    )
  })

  it('URL trailing slash 差异 → 视为相同 (https://a.com/x/ vs https://a.com/x)', async () => {
    const noSlash = makeRawItem('https://a.com/x')
    const withSlash = makeRawItem('https://a.com/x/')
    vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(makeResult([makeIntelItem('https://a.com/x')]))

    await classify([noSlash, withSlash])

    expect(llmClient.classifyIntel).toHaveBeenCalledWith(
      expect.objectContaining({ items: [noSlash] })
    )
  })

  it('URL 大小写差异 (host) → 视为相同 (host 自动 lowercase)', async () => {
    const lower = makeRawItem('https://example.com/article')
    const upper = makeRawItem('https://EXAMPLE.COM/article')
    vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(makeResult([makeIntelItem('https://example.com/article')]))

    await classify([lower, upper])

    expect(llmClient.classifyIntel).toHaveBeenCalledWith(
      expect.objectContaining({ items: [lower] })
    )
  })

  it('不同 URL (真正不同文章) → 保留全部', async () => {
    const a = makeRawItem('https://a.com/1')
    const b = makeRawItem('https://b.com/2')
    const c = makeRawItem('https://c.com/3')
    vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(makeResult([]))

    await classify([a, b, c])

    expect(llmClient.classifyIntel).toHaveBeenCalledWith(
      expect.objectContaining({ items: [a, b, c] })
    )
  })
})
