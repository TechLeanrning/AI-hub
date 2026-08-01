// tests/unit/lib/storage-cache-events.test.ts
// v2 (2026-07-21): Event 缓存往返测试 (proposal §2.5.3)
// 覆盖: setCachedEvents + upsertEventsBySignature (v1.1.16) + getEventsInRange + getTopEventsByScore + cleanupOldEvents

import { describe, it, expect, beforeEach } from 'vitest'
import type { Event } from '@/types/event'
import type { RawItem } from '@/types/intel'
import {
  setCachedEvents,
  upsertEventsBySignature,
  getEventsInRange,
  getTopEventsByScore,
  cleanupOldEvents
} from '@/lib/storage-cache'
import { resetDB } from '@/lib/storage-db'

function makeRaw(over: Partial<RawItem> = {}): RawItem {
  return {
    source: 'rss-mirror',
    external_id: 'raw-1',
    title: 'Mock raw',
    url: 'https://example.com/1',
    snippet: 'snippet',
    published_at: '2026-07-21T00:00:00.000Z',
    ...over
  }
}

function makeEvent(over: Partial<Event> = {}): Event {
  const raw = makeRaw()
  return {
    id: `evt-${Math.random().toString(36).slice(2, 8)}`,
    signature: 'evt:gpt5|openai|release|2026-07',
    title: 'GPT-5 发布',
    summary: 'OpenAI 发布 GPT-5, 1M context',
    sources: [{ raw, weight: 9.6, snippet: raw.snippet! }],
    entities: { model: 'GPT-5', vendor: 'openai', action: 'release' },
    embedding: [],
    first_seen: '2026-07-21T00:00:00.000Z',
    last_updated: '2026-07-21T00:00:00.000Z',
    source_count: 2,
    source_types: ['official', 'media'],
    confidence: 0.97,
    category: 'L0',
    impact: { model: 10, tool: 8, cost: 5, ecosystem: 9 },
    impact_score: 8.3,
    final_score: 8.69,
    why_it_matters: 'GPT-5 是行业里程碑, 1M context 改变应用形态',
    recommendation: 'act_now',
    timeframe: 'today',
    evaluated_at: '2026-07-21T08:00:00.000Z',
    ...over
  }
}

beforeEach(async () => {
  await resetDB()
})

describe('v2 storage-cache events', () => {
  it('setCachedEvents + getEventsInRange 往返', async () => {
    const a = makeEvent({ id: 'e1', evaluated_at: '2026-07-21T08:00:00.000Z' })
    const b = makeEvent({ id: 'e2', evaluated_at: '2026-07-22T08:00:00.000Z' })
    await setCachedEvents([a, b])

    const items = await getEventsInRange('2026-07-21', '2026-07-21')
    expect(items.map((i) => i.id)).toEqual(['e1'])
  })

  it('getEventsInRange date-only 范围跨日', async () => {
    const a = makeEvent({ id: 'a', evaluated_at: '2026-07-21T00:00:00.001Z' })
    const b = makeEvent({ id: 'b', evaluated_at: '2026-07-23T12:00:00.000Z' })
    const before = makeEvent({ id: 'before', evaluated_at: '2026-07-20T23:59:59.999Z' })
    const after = makeEvent({ id: 'after', evaluated_at: '2026-07-24T00:00:00.000Z' })
    await setCachedEvents([a, b, before, after])

    const items = await getEventsInRange('2026-07-21', '2026-07-23')
    expect(items.map((i) => i.id).sort()).toEqual(['a', 'b'])
  })

  it('getTopEventsByScore 按 final_score 降序 Top N', async () => {
    const high = makeEvent({ id: 'high', final_score: 9.5 })
    const mid = makeEvent({ id: 'mid', final_score: 7.0 })
    const low = makeEvent({ id: 'low', final_score: 5.5 })
    await setCachedEvents([low, high, mid])

    const top = await getTopEventsByScore(2)
    expect(top.map((e) => e.id)).toEqual(['high', 'mid'])
  })

  it('getTopEventsByScore 默认 limit=10', async () => {
    const events = Array.from({ length: 15 }, (_, i) =>
      makeEvent({ id: `e${i}`, final_score: 10 - i * 0.1 })
    )
    await setCachedEvents(events)

    const top = await getTopEventsByScore()
    expect(top).toHaveLength(10)
    expect(top[0]!.id).toBe('e0')
    expect(top[9]!.id).toBe('e9')
  })

  it('setCachedEvents 空数组 -> no-op, 不抛', async () => {
    await expect(setCachedEvents([])).resolves.toBeUndefined()
    const all = await getTopEventsByScore()
    expect(all).toEqual([])
  })

  it('cleanupOldEvents -> 删 N 天前评估的', async () => {
    const old = makeEvent({
      id: 'old',
      evaluated_at: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString()
    })
    const recent = makeEvent({
      id: 'recent',
      evaluated_at: new Date().toISOString()
    })
    await setCachedEvents([old, recent])

    const cleaned = await cleanupOldEvents(30)
    expect(cleaned).toBe(1)
    const top = await getTopEventsByScore()
    expect(top.map((e) => e.id)).toEqual(['recent'])
  })

  it('upsert: 同 id 写两次 -> 覆盖不新增', async () => {
    const e1 = makeEvent({ id: 'dup', final_score: 7.0, title: 'Old title' })
    const e2 = makeEvent({ id: 'dup', final_score: 9.0, title: 'New title' })
    await setCachedEvents([e1])
    await setCachedEvents([e2])

    const top = await getTopEventsByScore()
    expect(top).toHaveLength(1)
    expect(top[0]!.title).toBe('New title')
    expect(top[0]!.final_score).toBe(9.0)
  })

  describe('v1.1.16 upsertEventsBySignature (跨轮去重)', () => {
    it('同 signature 新轮事件 → 覆盖更新但保留旧 id (详情链接稳定)', async () => {
      const oldEvent = makeEvent({ id: 'evt-old', signature: 'evt:gpt5|openai|release|2026-07', title: 'GPT-5 发布 (旧)', final_score: 7.0 })
      await setCachedEvents([oldEvent])

      const newEvent = makeEvent({
        id: 'evt-new',
        signature: 'evt:gpt5|openai|release|2026-07',
        title: 'GPT-5 发布 (新轮)', final_score: 9.2
      })
      await upsertEventsBySignature([newEvent])

      const all = await getTopEventsByScore(10)
      expect(all).toHaveLength(1) // 不新增
      expect(all[0]!.id).toBe('evt-old') // 保留旧 id
      expect(all[0]!.title).toBe('GPT-5 发布 (新轮)') // 数据用新的
      expect(all[0]!.final_score).toBe(9.2)
    })

    it('不同 signature → 正常新增 (不误合并)', async () => {
      const a = makeEvent({ id: 'a', signature: 'evt:sig-a', title: '事件 A' })
      const b = makeEvent({ id: 'b', signature: 'evt:sig-b', title: '事件 B' })
      await setCachedEvents([a])
      await upsertEventsBySignature([b])

      const all = await getTopEventsByScore(10)
      expect(all.map((e) => e.id).sort()).toEqual(['a', 'b'])
    })

    it('空数组 → no-op 不抛', async () => {
      await expect(upsertEventsBySignature([])).resolves.toBeUndefined()
      expect(await getTopEventsByScore()).toEqual([])
    })
  })
})
