// tests/unit/lib/prefetch.test.ts
// v1.1.17 (2026-08-01): 服务端预抓取数据合并测试
// 覆盖: 404 降级 / 新鲜合并 / 过期跳过 / 空 events / fetch 错误降级

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Event } from '@/types/event'
import type { RawItem } from '@/types/intel'

const mocks = vi.hoisted(() => ({
  fetchImpl: vi.fn(),
  upsertEventsBySignature: vi.fn()
}))

vi.mock('@/lib/storage-cache', () => ({
  upsertEventsBySignature: (...args: unknown[]) => mocks.upsertEventsBySignature(...args)
}))

import { fetchPrefetchEvents } from '@/lib/prefetch'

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
