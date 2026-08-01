// tests/unit/lib/event-ranker.test.ts
// v1.1.15 (2026-08-01, proposal 2026-08-01-decision-card.md): 新建 event-ranker 独立测试
// 覆盖: rankEvents happy path (决策卡字段透传) / LLM 缺失兜底 / 非法值丢弃 / sanitize helpers / topN
//
// mock 策略: vi.hoisted mockChat 脚本化返 JSON, 保留真实 parseJSON (与 sources-ranking-llm.test.ts 同款)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { EventCandidate } from '@/types/event'
import type { RawItem } from '@/types/intel'

const { mockChat } = vi.hoisted(() => ({
  mockChat: vi.fn()
}))

vi.mock('@/lib/llm-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-client')>()
  return {
    ...actual,
    chatWithRetry: (task: unknown, req: unknown) => mockChat(task, req)
  }
})

import { rankEvents, computeImpactScore, computeFinalScore, sanitizeImpactLevel, sanitizeStringArray, sanitizeRecommendation, sanitizeTimeframe } from '@/lib/event-ranker'

function makeCandidate(id: string, over: Partial<EventCandidate> = {}): EventCandidate {
  const raw: RawItem = {
    source: 'rss-mirror',
    external_id: `e-${id}`,
    title: `源文章 ${id}`,
    url: `https://example.com/${id}`,
    snippet: 'snippet',
    published_at: new Date().toISOString()
  }
  return {
    id,
    signature: `evt:${id}`,
    title: `事件 ${id}`,
    summary: `摘要 ${id}`,
    sources: [{ raw, weight: 9, snippet: 'snippet' }],
    entities: { model: 'GPT-5', vendor: 'openai', action: 'release' },
    embedding: [],
    first_seen: new Date().toISOString(),
    last_updated: new Date().toISOString(),
    source_count: 2,
    source_types: ['official', 'media'],
    confidence: 0.9,
    ...over
  }
}

beforeEach(() => {
  mockChat.mockReset()
})

describe('rankEvents (v1.1.15 决策卡)', () => {
  it('happy path: LLM 返 action_items/risks/impact_level → Event 字段透传 + final_score 计算', async () => {
    mockChat.mockResolvedValue({
      content: JSON.stringify([
        {
          id: 'evt-0',
          category: 'L0',
          impact: { model: 10, tool: 8, cost: 5, ecosystem: 9 },
          why_it_matters: 'GPT-5 是行业里程碑',
          recommendation: 'act_now',
          impact_level: 5,
          action_items: ['评估升级成本', '5% 流量 A/B 测', '本周更新依赖'],
          risks: ['API 成本 +20%'],
          timeframe: 'this_week'
        }
      ]),
      usage: { input: 1, output: 1 }
    })

    const events = await rankEvents([makeCandidate('c1')], { traceId: 'tr-test' })
    expect(events).toHaveLength(1)
    const e = events[0]!
    expect(e.recommendation).toBe('act_now')
    expect(e.impact_level).toBe(5)
    expect(e.action_items).toEqual(['评估升级成本', '5% 流量 A/B 测', '本周更新依赖'])
    expect(e.risks).toEqual(['API 成本 +20%'])
    expect(e.timeframe).toBe('this_week')
    // final_score = 8.3 * 0.7 + 9 * 0.3 = 5.81 + 2.7 = 8.51
    expect(e.final_score).toBeCloseTo(8.51, 5)
  })

  it('LLM 缺失决策卡字段 → Event 无 impact_level/action_items/risks (optional)', async () => {
    mockChat.mockResolvedValue({
      content: JSON.stringify([
        {
          id: 'evt-0',
          category: 'L1',
          impact: { model: 5, tool: 5, cost: 5, ecosystem: 5 },
          why_it_matters: '常规更新',
          recommendation: 'monitor',
          timeframe: 'watch'
        }
      ]),
      usage: { input: 1, output: 1 }
    })

    const events = await rankEvents([makeCandidate('c1')], { traceId: 'tr-test' })
    expect(events[0]!.recommendation).toBe('monitor')
    expect(events[0]!.impact_level).toBeUndefined()
    expect(events[0]!.action_items).toBeUndefined()
    expect(events[0]!.risks).toBeUndefined()
  })

  it('LLM 返非法 impact_level (6) → 字段丢弃', async () => {
    mockChat.mockResolvedValue({
      content: JSON.stringify([
        {
          id: 'evt-0',
          category: 'L1',
          impact: { model: 5, tool: 5, cost: 5, ecosystem: 5 },
          why_it_matters: 'x',
          recommendation: 'monitor',
          impact_level: 6,
          action_items: ['行动'],
          risks: [],
          timeframe: 'today'
        }
      ]),
      usage: { input: 1, output: 1 }
    })

    const events = await rankEvents([makeCandidate('c1')], { traceId: 'tr-test' })
    expect(events[0]!.impact_level).toBeUndefined()
    expect(events[0]!.action_items).toEqual(['行动'])
  })

  it('LLM 返非法 recommendation → fallback wait_for_more_info', async () => {
    mockChat.mockResolvedValue({
      content: JSON.stringify([
        {
          id: 'evt-0',
          category: 'L1',
          impact: { model: 5, tool: 5, cost: 5, ecosystem: 5 },
          why_it_matters: 'x',
          recommendation: 'buy_now',
          timeframe: 'today'
        }
      ]),
      usage: { input: 1, output: 1 }
    })

    const events = await rankEvents([makeCandidate('c1')], { traceId: 'tr-test' })
    expect(events[0]!.recommendation).toBe('wait_for_more_info')
  })

  it('LLM 整体失败 → safeCall 兜底, 用 confidence 作 final_score 基线 + 中性字段', async () => {
    mockChat.mockRejectedValue(new Error('mock LLM 500'))

    const events = await rankEvents([makeCandidate('c1')], { traceId: 'tr-test' })
    expect(events).toHaveLength(1)
    const e = events[0]!
    expect(e.recommendation).toBe('wait_for_more_info')
    expect(e.timeframe).toBe('watch')
    expect(e.impact_level).toBeUndefined()
  })

  it('空 candidates → 返 [] (不调 LLM)', async () => {
    const events = await rankEvents([], { traceId: 'tr-test' })
    expect(events).toEqual([])
    expect(mockChat).not.toHaveBeenCalled()
  })

  it('topN 截断 (5 候选 → topN=2 只返 2)', async () => {
    const rankResult = Array.from({ length: 5 }, (_, i) => ({
      id: `evt-${i}`,
      category: 'L1' as const,
      impact: { model: 5 + i, tool: 5, cost: 5, ecosystem: 5 },
      why_it_matters: `w${i}`,
      recommendation: 'monitor' as const,
      impact_level: 3,
      action_items: [`行动${i}`],
      risks: [`风险${i}`],
      timeframe: 'watch' as const
    }))
    mockChat.mockResolvedValue({
      content: JSON.stringify(rankResult),
      usage: { input: 1, output: 1 }
    })

    const events = await rankEvents(
      Array.from({ length: 5 }, (_, i) => makeCandidate(`c${i}`)),
      { traceId: 'tr-test', topN: 2 }
    )
    expect(events).toHaveLength(2)
  })
})

describe('sanitize helpers (v1.1.15)', () => {
  it('sanitizeImpactLevel: 1-5 数字通过 (含小数取整), 越界/非数字/NaN → undefined', () => {
    expect(sanitizeImpactLevel(5)).toBe(5)
    expect(sanitizeImpactLevel(3.6)).toBe(4)
    expect(sanitizeImpactLevel(0)).toBeUndefined()
    expect(sanitizeImpactLevel(6)).toBeUndefined()
    expect(sanitizeImpactLevel('3' as unknown)).toBeUndefined()
    expect(sanitizeImpactLevel(NaN)).toBeUndefined()
  })

  it('sanitizeStringArray: 过滤非字符串/空串, 空结果 → undefined', () => {
    expect(sanitizeStringArray(['a', ' b ', 3, '', null])).toEqual(['a', 'b'])
    expect(sanitizeStringArray([])).toBeUndefined()
    expect(sanitizeStringArray(['  '])).toBeUndefined()
    expect(sanitizeStringArray('not-array' as unknown)).toBeUndefined()
  })

  it('sanitizeRecommendation / sanitizeTimeframe: 合法枚举通过, 非法 → undefined', () => {
    expect(sanitizeRecommendation('act_now')).toBe('act_now')
    expect(sanitizeRecommendation('buy_now' as never)).toBeUndefined()
    expect(sanitizeTimeframe('this_week')).toBe('this_week')
    expect(sanitizeTimeframe('next_year' as never)).toBeUndefined()
  })
})

describe('computeImpactScore / computeFinalScore (v2 公式回归)', () => {
  it('impact_score = 0.4*model + 0.3*tool + 0.2*cost + 0.1*ecosystem', () => {
    expect(computeImpactScore({ model: 10, tool: 8, cost: 5, ecosystem: 9 })).toBe(8.3)
  })
  it('final_score = impact_score * 0.7 + sourceWeightAvg * 0.3', () => {
    expect(computeFinalScore(8.3, 9.6)).toBeCloseTo(8.69, 5)
  })
})
