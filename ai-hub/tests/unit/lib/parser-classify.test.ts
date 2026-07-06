// tests/unit/lib/parser-classify.test.ts
// M3 parser-classify 单元测试 (10 case, 覆盖目标 ≥ 85%)
// 策略: 直接 mock @/lib/llm-client 的 classifyIntel export, 控制其返回受控 ClassifyResult

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { IntelItem, RawItem } from '@/types/intel'
import type { ClassifyResult } from '@/lib/llm-client'

// === Mock llm-client BEFORE importing SUT ===
// importOriginal 保留其他 export (parseJSON / generateWeekly / searchIntel / pickRoute / re-exports)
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

function makeRawItem(over: Partial<RawItem> = {}): RawItem {
  return {
    source: 'hn',
    external_id: `e-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Mock item',
    url: 'https://example.com/a',
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    ...over
  }
}

function makeIntelItem(over: Partial<IntelItem> = {}): IntelItem {
  return {
    source: 'hn',
    external_id: 'e-1',
    title: 'Mock',
    url: 'https://example.com/a',
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    id: 'intel-test-1',
    category: 'L0',
    summary: 'mock summary',
    why_it_matters: 'mock why',
    impact_area: ['model'],
    time_sensitivity: 'medium',
    score: 7.5,
    fetched_at: '2026-07-06T00:00:00.000Z',
    ai_processed_at: '2026-07-06T00:00:00.000Z',
    ...over
  }
}

function makeResult(over: Partial<ClassifyResult> = {}): ClassifyResult {
  return {
    intelItems: [makeIntelItem()],
    failed: [],
    stats: { total: 1, classified: 1, failed: 0 },
    ...over
  }
}

beforeEach(() => {
  vi.mocked(llmClient.classifyIntel).mockReset()
})

// === 测试矩阵 ===

describe('M3 parser-classify', () => {
  describe('空输入短路', () => {
    it('空数组 → 不调 M1d, 返 { intelItems: [], failed: [] }', async () => {
      const result = await classify([])

      expect(result).toEqual({ intelItems: [], failed: [] })
      expect(llmClient.classifyIntel).not.toHaveBeenCalled()
    })
  })

  describe('正常路径', () => {
    it('单条正常 → M1d 返回正常 → 透传结果', async () => {
      const raw = makeRawItem()
      const intel = makeIntelItem()
      vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(
        makeResult({ intelItems: [intel], failed: [], stats: { total: 1, classified: 1, failed: 0 } })
      )

      const result = await classify([raw])

      expect(result.intelItems).toEqual([intel])
      expect(result.failed).toEqual([])
      expect(llmClient.classifyIntel).toHaveBeenCalledWith(
        expect.objectContaining({ items: [raw] })
      )
    })

    it('多条正常 → 透传所有 item, 顺序保留', async () => {
      const raws = [
        makeRawItem({ url: 'https://a.com/1' }),
        makeRawItem({ url: 'https://b.com/2' }),
        makeRawItem({ url: 'https://c.com/3' })
      ]
      const intels = raws.map((r, i) => makeIntelItem({ id: `intel-${i}`, url: r.url }))
      vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(
        makeResult({ intelItems: intels, failed: [], stats: { total: 3, classified: 3, failed: 0 } })
      )

      const result = await classify(raws)

      expect(result.intelItems).toHaveLength(3)
      expect(result.intelItems.map((i) => i.id)).toEqual(['intel-0', 'intel-1', 'intel-2'])
    })

    it('M1d 返 failed 项 → 上抛到 M3 的 failed[] (不丢)', async () => {
      const raws = [makeRawItem(), makeRawItem({ url: 'https://b.com/2' })]
      const failedRaw = raws[0]!
      const okIntel = makeIntelItem({ id: 'intel-ok', url: raws[1]!.url })
      vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce({
        intelItems: [okIntel],
        failed: [failedRaw],
        stats: { total: 2, classified: 1, failed: 1 }
      })

      const result = await classify(raws)

      expect(result.intelItems).toEqual([okIntel])
      expect(result.failed).toEqual([failedRaw])
    })
  })

  describe('失败兜底 (不抛)', () => {
    it('M1d 抛错 → 返空 + log error (不抛)', async () => {
      const raws = [makeRawItem(), makeRawItem({ url: 'https://b.com/2' })]
      vi.mocked(llmClient.classifyIntel).mockRejectedValueOnce(new Error('mock LLM 500'))

      // 不抛
      const result = await classify(raws)

      expect(result.intelItems).toEqual([])
      // 失败时整批 raw 进 failed, 上层决定
      expect(result.failed).toEqual(raws)
    })
  })

  describe('traceId 透传', () => {
    it('opts.traceId 透传给 M1d', async () => {
      const raw = makeRawItem()
      vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(makeResult())

      await classify([raw], { traceId: 'tr-test-123' })

      expect(llmClient.classifyIntel).toHaveBeenCalledWith(
        expect.objectContaining({ traceId: 'tr-test-123' })
      )
    })

    it('不传 traceId → M1d 仍被调 (M3 兜底生成 traceId 后透传)', async () => {
      const raw = makeRawItem()
      vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(makeResult())

      await classify([raw])

      // 不传时 M3 自己 newTraceId() 兜底, 然后透传给 M1d (而不是 undefined)
      expect(llmClient.classifyIntel).toHaveBeenCalledWith(
        expect.objectContaining({ items: [raw] })
      )
      const call = vi.mocked(llmClient.classifyIntel).mock.calls[0]![0]
      expect(typeof call.traceId).toBe('string')
      expect(call.traceId).toMatch(/^tr-\d+-[a-z0-9]+$/)
    })
  })

  describe('onProgress 回调', () => {
    it('M1d 成功 → 调 onProgress(classified, total)', async () => {
      const raw = makeRawItem()
      vi.mocked(llmClient.classifyIntel).mockResolvedValueOnce(
        makeResult({ stats: { total: 5, classified: 4, failed: 1 } })
      )
      const onProgress = vi.fn()

      await classify([raw], { onProgress })

      expect(onProgress).toHaveBeenCalledWith(4, 5)
    })

    it('M1d 失败 → 调 onProgress(0, count) 兜底', async () => {
      const raws = [makeRawItem(), makeRawItem({ url: 'https://b.com/2' }), makeRawItem({ url: 'https://c.com/3' })]
      vi.mocked(llmClient.classifyIntel).mockRejectedValueOnce(new Error('mock fail'))
      const onProgress = vi.fn()

      await classify(raws, { onProgress })

      expect(onProgress).toHaveBeenCalledWith(0, 3)
    })

    it('空输入 → 不调 onProgress', async () => {
      const onProgress = vi.fn()

      await classify([], { onProgress })

      expect(onProgress).not.toHaveBeenCalled()
    })
  })

  describe('prompt re-export 占位 (方案 A)', () => {
    it('SUMMARY_SYSTEM_PROMPT 从 llm-client re-export', async () => {
      const { SUMMARY_SYSTEM_PROMPT } = await import('@/lib/parser-classify')
      // 真实字符串在 M1d 内部, M3 是 re-export
      expect(typeof SUMMARY_SYSTEM_PROMPT).toBe('string')
      expect(SUMMARY_SYSTEM_PROMPT.length).toBeGreaterThan(0)
    })

    it('SCORE_SYSTEM_PROMPT 从 llm-client re-export', async () => {
      const { SCORE_SYSTEM_PROMPT } = await import('@/lib/parser-classify')
      expect(typeof SCORE_SYSTEM_PROMPT).toBe('string')
      expect(SCORE_SYSTEM_PROMPT.length).toBeGreaterThan(0)
    })
  })
})
