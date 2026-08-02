// tests/unit/lib/prefetch.test.ts
// v1.1.17 (2026-08-01): 服务端预抓取数据合并测试
// 覆盖: 404 降级 / 新鲜合并 / 过期跳过 / 空 events / fetch 错误降级
// v1.1.43 (2026-08-02): + fetchPrefetchWeekly (周报合并: 写 meta store / 404 / 过期 / 无 insight / 坏 JSON / fetch 错误)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Event } from '@/types/event'
import type { RawItem } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  fetchImpl: vi.fn(),
  upsertEventsBySignature: vi.fn(),
  setMeta: vi.fn()
}))

vi.mock('@/lib/storage-cache', () => ({
  upsertEventsBySignature: (...args: unknown[]) => mocks.upsertEventsBySignature(...args)
}))

vi.mock('@/lib/storage-queue', () => ({
  setMeta: (...args: unknown[]) => mocks.setMeta(...args)
}))

import { fetchPrefetchEvents, fetchPrefetchWeekly } from '@/lib/prefetch'

function makeEvent(over: Partial<Event> = {}): Event {
  const raw: RawItem = {
    source: 'rss-mirror',
    external_id: 'raw-1',
    title: 'GPT-5 发布',
    url: 'https://example.com/1',
    snippet: 'snippet',
    published_at: '2026-08-01T00:00:00.000Z'
  }
  return {
    id: 'evt-1',
    signature: 'evt:gpt5|openai|release|2026-08',
    title: 'GPT-5 发布',
    summary: 'summary',
    sources: [{ raw, weight: 9, snippet: 'snippet' }],
    entities: { model: 'GPT-5', vendor: 'openai', action: 'release' },
    embedding: [],
    first_seen: '2026-08-01T00:00:00.000Z',
    last_updated: '2026-08-01T00:00:00.000Z',
    source_count: 2,
    source_types: ['official'],
    confidence: 0.9,
    category: 'L0',
    impact: { model: 10, tool: 8, cost: 5, ecosystem: 9 },
    impact_score: 8.3,
    final_score: 8.51,
    why_it_matters: 'why',
    recommendation: 'act_now',
    timeframe: 'today',
    evaluated_at: '2026-08-01T00:00:00.000Z',
    ...over
  }
}

function mockResponse(status: number, body?: unknown) {
  mocks.fetchImpl.mockResolvedValueOnce({
    status,
    ok: status >= 200 && status < 300,
    // v1.1.21: fetchPrefetchEvents 改用 res.text() (SPA fallback 防护, 校验 JSON 开头)
    text: async () => (body === undefined ? '' : JSON.stringify(body))
  })
}

beforeEach(() => {
  mocks.fetchImpl.mockReset()
  mocks.upsertEventsBySignature.mockReset()
  mocks.setMeta.mockReset()
})

describe('v1.1.17 fetchPrefetchEvents', () => {
  it('文件 404 → missing 降级, 不合并', async () => {
    mockResponse(404)
    const r = await fetchPrefetchEvents(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'missing', eventCount: 0 })
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
  })

  it('文件新鲜 (今天生成) → 合并进 IndexedDB, merged=true', async () => {
    const events = [makeEvent()]
    mockResponse(200, { generated_at: new Date().toISOString(), events })
    const r = await fetchPrefetchEvents(mocks.fetchImpl as unknown as typeof fetch)
    expect(r.merged).toBe(true)
    expect(r.reason).toBe('fresh')
    expect(r.eventCount).toBe(1)
    expect(mocks.upsertEventsBySignature).toHaveBeenCalledWith(events)
  })

  it('文件过期 (2 天前) → stale 跳过, 不合并', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    mockResponse(200, { generated_at: twoDaysAgo, events: [makeEvent()] })
    const r = await fetchPrefetchEvents(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'stale', eventCount: 1 })
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
  })

  it('events 空数组 → missing 降级', async () => {
    mockResponse(200, { generated_at: new Date().toISOString(), events: [] })
    const r = await fetchPrefetchEvents(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'missing', eventCount: 0 })
  })

  it('generated_at 缺失 → 按过期处理 (stale)', async () => {
    mockResponse(200, { events: [makeEvent()] })
    const r = await fetchPrefetchEvents(mocks.fetchImpl as unknown as typeof fetch)
    expect(r.reason).toBe('stale')
  })

  it('fetch 抛错 (dev 无文件) → error 降级, 不阻塞', async () => {
    mocks.fetchImpl.mockRejectedValueOnce(new Error('network down'))
    const r = await fetchPrefetchEvents(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'error', eventCount: 0 })
    expect(mocks.upsertEventsBySignature).not.toHaveBeenCalled()
  })
})

// === v1.1.43: fetchPrefetchWeekly ===

describe('v1.1.43 fetchPrefetchWeekly', () => {
  const weekStart = '2026-07-28' // 周一
  const weekEnd = '2026-08-01' // 本周 (Monday-to-today, 与 prefetch.mjs getCurrentWeekRange 同语义)

  function makeInsight(over: Record<string, unknown> = {}) {
    return {
      id: 'prefetch-weekly-1',
      weekStart,
      weekEnd,
      markdown: '# 本周要点\n\n1. GPT-5 发布 (OpenAI)\n\n## 趋势分析\n\n...',
      meta: {
        itemCount: 5,
        byCategory: { L0: 1, L1: 2, L2: 1, L3: 1, L4: 0 },
        topItems: []
      },
      generated_at: new Date().toISOString(),
      ...over
    }
  }

  it('新鲜 weekly.json 含 insight → 写 meta (weekly:ws__we) + merged=true', async () => {
    const insight = makeInsight()
    mockResponse(200, { generated_at: new Date().toISOString(), weekStart, weekEnd, insight })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r.merged).toBe(true)
    expect(r.reason).toBe('fresh')
    expect(r.insight?.id).toBe(insight.id)
    expect(mocks.setMeta).toHaveBeenCalledWith(
      `weekly:${weekStart}__${weekEnd}`,
      expect.objectContaining({ id: insight.id, weekStart, weekEnd, markdown: insight.markdown })
    )
  })

  it('insight 缺 traceId (服务端契约) → 补默认 traceId 再写 meta', async () => {
    const insight = makeInsight({ traceId: undefined })
    mockResponse(200, { generated_at: new Date().toISOString(), weekStart, weekEnd, insight })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r.merged).toBe(true)
    expect(r.insight?.traceId).toBe('prefetch')
    const [, stored] = mocks.setMeta.mock.calls[0] as [string, { traceId?: string }]
    expect(stored.traceId).toBe('prefetch')
  })

  it('文件 404 → missing 降级, 不写 meta', async () => {
    mockResponse(404)
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'missing' })
    expect(r.insight).toBeUndefined()
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })

  it('文件过期 (2 天前) → stale 跳过, 不写 meta', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    mockResponse(200, { generated_at: twoDaysAgo, weekStart, weekEnd, insight: makeInsight() })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'stale' })
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })

  it('generated_at 缺失 → 按过期处理 (stale)', async () => {
    mockResponse(200, { weekStart, weekEnd, insight: makeInsight() })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r.reason).toBe('stale')
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })

  it('无 insight (周报未生成) → missing 降级', async () => {
    mockResponse(200, { generated_at: new Date().toISOString() })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'missing' })
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })

  it('insight 缺 markdown → missing 降级', async () => {
    mockResponse(200, { generated_at: new Date().toISOString(), weekStart, weekEnd, insight: { id: 'x', weekStart, weekEnd } })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'missing' })
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })

  it('坏 JSON → error 降级, 不写 meta', async () => {
    mocks.fetchImpl.mockResolvedValueOnce({
      status: 200,
      ok: true,
      text: async () => '{ broken json'
    })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'error' })
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })

  it('HTML (SPA fallback) → missing 降级', async () => {
    mocks.fetchImpl.mockResolvedValueOnce({
      status: 200,
      ok: true,
      text: async () => '<!DOCTYPE html><html>...'
    })
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'missing' })
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })

  it('fetch 抛错 → error 降级, 不阻塞', async () => {
    mocks.fetchImpl.mockRejectedValueOnce(new Error('network down'))
    const r = await fetchPrefetchWeekly(mocks.fetchImpl as unknown as typeof fetch)
    expect(r).toEqual({ merged: false, reason: 'error' })
    expect(mocks.setMeta).not.toHaveBeenCalled()
  })
})
