// tests/unit/scripts/prefetch.mjs.test.mjs
// v1.1.43 (2026-08-02): 服务端预抓取周报生成 helper 单测 (纯函数, 不调 LLM / 不碰网络)
// 注: scripts/README 无 prefetch.mjs 测试约定, 这里对纯函数 helper 做最小覆盖;
//     generateWeeklyReport 注入 chatFn (默认 deepseekChat) 避免真实网络调用

import { describe, it, expect, vi } from 'vitest'
import {
  getCurrentWeekRange,
  countByCategory,
  eventsToIntelItems,
  generateWeeklyReport
} from '../../../scripts/prefetch.mjs'

function makeEvent(over = {}) {
  return {
    id: 'evt-1',
    signature: 'evt:gpt5|openai|release|2026-08',
    title: 'GPT-5 发布',
    summary: 'OpenAI 发布 GPT-5, 1M context',
    sources: [
      {
        raw: {
          source: 'official',
          external_id: 'r1',
          title: 'GPT-5',
          url: 'https://example.com/1',
          snippet: 's',
          published_at: '2026-08-01T00:00:00.000Z'
        },
        weight: 9,
        snippet: 's'
      }
    ],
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
    why_it_matters: 'why it matters',
    recommendation: 'act_now',
    timeframe: 'this_week',
    evaluated_at: '2026-08-01T00:00:00.000Z',
    ...over
  }
}

describe('prefetch.mjs 周报 helper (v1.1.43)', () => {
  it('getCurrentWeekRange: 本周一~今天 (ISO date, weekStart <= weekEnd)', () => {
    const { weekStart, weekEnd } = getCurrentWeekRange()
    expect(weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(weekEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(weekStart <= weekEnd).toBe(true)
  })

  it('countByCategory: L0-L4 计数, 未知分类忽略', () => {
    const events = [
      { category: 'L0' }, { category: 'L0' }, { category: 'L2' }, { category: 'L4' }, { category: 'L9' }
    ]
    expect(countByCategory(events)).toEqual({ L0: 2, L1: 0, L2: 1, L3: 0, L4: 1 })
  })

  it('eventsToIntelItems: Event → IntelItem 形状 (score=final_score, meta.fromEvent)', () => {
    const items = eventsToIntelItems([makeEvent()])
    expect(items).toHaveLength(1)
    const it = items[0]
    expect(it.id).toBe('evt-1')
    expect(it.category).toBe('L0')
    expect(it.score).toBe(8.51)
    expect(it.impact_area).toEqual(['model', 'tool', 'ecosystem'])
    expect(it.time_sensitivity).toBe('short') // this_week → short
    expect(it.meta).toEqual({ fromEvent: true, event_id: 'evt-1', source_count: 2 })
  })

  it('generateWeeklyReport: events 为空 → 跳过返 null (不调 LLM)', async () => {
    const chatFn = vi.fn()
    const r = await generateWeeklyReport({}, [], chatFn)
    expect(r).toBeNull()
    expect(chatFn).not.toHaveBeenCalled()
  })

  it('generateWeeklyReport: 有 events → 调 chatFn (jsonMode:false) + 组装 insight 契约', async () => {
    const chatFn = vi.fn().mockResolvedValue('# 周报\n本周要点...')
    const r = await generateWeeklyReport(
      {},
      [makeEvent(), makeEvent({ id: 'evt-2', category: 'L2', final_score: 7.2 })],
      chatFn
    )
    expect(chatFn).toHaveBeenCalledTimes(1)
    const [, , , opts] = chatFn.mock.calls[0]
    expect(opts.jsonMode).toBe(false) // markdown 非 JSON, 不走 json_object
    expect(r).not.toBeNull()
    expect(r.id).toBeTruthy()
    expect(r.weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(r.weekEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(r.markdown).toBe('# 周报\n本周要点...')
    expect(r.generated_at).toBeTruthy()
    expect(r.meta.itemCount).toBe(2)
    expect(r.meta.byCategory).toEqual({ L0: 1, L1: 0, L2: 1, L3: 0, L4: 0 })
    expect(r.meta.topItems).toHaveLength(2)
    expect(r.meta.topItems[0].id).toBe('evt-1')
  })
})
