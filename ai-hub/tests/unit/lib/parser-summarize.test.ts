// tests/unit/lib/parser-summarize.test.ts
// M3 parser-summarize 单元测试 (6 case, 覆盖目标 ≥ 85%)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { IntelCategory, IntelItem } from '@/types/intel'

// === Mock llm-client BEFORE importing SUT ===
vi.mock('@/lib/llm-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-client')>()
  return {
    ...actual,
    generateWeekly: vi.fn()
  }
})

// SUT import (必须在 mock 之后)
import { summarize } from '@/lib/parser-summarize'
import * as llmClient from '@/lib/llm-client'

// === helpers ===

function makeIntelItem(category: IntelCategory, id = `intel-${Math.random().toString(36).slice(2, 6)}`): IntelItem {
  return {
    source: 'hn',
    external_id: 'e-1',
    title: `Mock ${category}`,
    url: `https://example.com/${id}`,
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    id,
    category,
    summary: 'mock summary',
    why_it_matters: 'mock why',
    impact_area: ['model'],
    time_sensitivity: 'medium',
    score: 7.5,
    fetched_at: '2026-07-06T00:00:00.000Z',
    ai_processed_at: '2026-07-06T00:00:00.000Z'
  }
}

beforeEach(() => {
  vi.mocked(llmClient.generateWeekly).mockReset()
})

// === 测试矩阵 ===

describe('M3 parser-summarize', () => {
  it('空输入 → 返空字符串, 不调 M1d', async () => {
    const result = await summarize([])

    expect(result).toBe('')
    expect(llmClient.generateWeekly).not.toHaveBeenCalled()
  })

  it('focusCategory=L0 → 过滤掉 L1-L4, 只传 L0', async () => {
    const l0a = makeIntelItem('L0', 'intel-L0-a')
    const l0b = makeIntelItem('L0', 'intel-L0-b')
    const l1 = makeIntelItem('L1', 'intel-L1')
    const l2 = makeIntelItem('L2', 'intel-L2')
    const l3 = makeIntelItem('L3', 'intel-L3')
    const l4 = makeIntelItem('L4', 'intel-L4')
    vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## mock weekly')

    await summarize([l0a, l1, l0b, l2, l3, l4], { focusCategory: 'L0' })

    expect(llmClient.generateWeekly).toHaveBeenCalledWith(
      expect.objectContaining({ items: [l0a, l0b] })
    )
  })

  it('maxItems=3 → 只取前 3 条', async () => {
    const items = [
      makeIntelItem('L0', 'i-1'),
      makeIntelItem('L0', 'i-2'),
      makeIntelItem('L0', 'i-3'),
      makeIntelItem('L0', 'i-4'),
      makeIntelItem('L0', 'i-5')
    ]
    vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## mock')

    await summarize(items, { maxItems: 3 })

    expect(llmClient.generateWeekly).toHaveBeenCalledWith(
      expect.objectContaining({ items: items.slice(0, 3) })
    )
  })

  it('focusCategory + maxItems 组合 → 先过滤后截断', async () => {
    const l0Items = [
      makeIntelItem('L0', 'l0-1'),
      makeIntelItem('L0', 'l0-2'),
      makeIntelItem('L0', 'l0-3'),
      makeIntelItem('L0', 'l0-4')
    ]
    const l1Item = makeIntelItem('L1', 'l1-1')
    vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## mock')

    await summarize([...l0Items, l1Item], { focusCategory: 'L0', maxItems: 2 })

    // 4 条 L0 过滤掉 1 条 L1 → 前 2 条
    expect(llmClient.generateWeekly).toHaveBeenCalledWith(
      expect.objectContaining({ items: [l0Items[0], l0Items[1]] })
    )
  })

  it('generateWeekly 抛错 → 返空字符串, log error (不抛)', async () => {
    const items = [makeIntelItem('L0')]
    vi.mocked(llmClient.generateWeekly).mockRejectedValueOnce(new Error('mock LLM 500'))

    const result = await summarize(items)

    expect(result).toBe('')
  })

  it('正常调用 → 透传 generateWeekly 的 markdown 字符串', async () => {
    const items = [makeIntelItem('L0')]
    vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 模拟周报内容')

    const result = await summarize(items)

    expect(result).toBe('## 模拟周报内容')
    // startDate/endDate 必须是有效 ISO date 字符串
    const call = vi.mocked(llmClient.generateWeekly).mock.calls[0]![0]
    expect(call.startDate).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(call.endDate).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})
