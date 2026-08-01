// tests/unit/lib/event-cluster.test.ts
// v1.1.22 (2026-08-01): 新建 event-cluster 独立测试 (营销号防晋升)
// 覆盖: isPromotable 晋升门槛 (纯 media ≥3 / 含官方|paper ≥2 / 单源不晋升) + computeConfidence 回归
// v1.1.27: + clusterEvents 单源降级 (单源不再丢弃, confidence ≤0.3 — 生产实测全单源 → 0 候选 → 页面空白)
//
// 纯函数测试: isPromotable/computeConfidence 不调 LLM; clusterEvents 集成需 mock llm-client

import { describe, it, expect, vi } from 'vitest'
import { isPromotable, computeConfidence, clusterEvents } from '@/lib/event-cluster'
import type { RawItem } from '@/types/intel'
import type { EventCandidate } from '@/types/event'

// v1.1.27: clusterEvents 集成测试 mock — entity_extract 返回空 (全单源场景)
vi.mock('@/lib/llm-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-client')>()
  return {
    ...actual,
    chatWithRetry: () => Promise.resolve({ content: '[]', usage: { input: 1, output: 1 } })
  }
})

/** 构造最小 raw (meta.source_type 驱动晋升判定) */
function makeRaw(sourceType: string): RawItem {
  return {
    source: 'llm-search',
    external_id: 'e-1',
    title: 't',
    url: 'https://example.com',
    published_at: new Date().toISOString(),
    meta: { source_type: sourceType }
  }
}

function makeGroup(...sourceTypes: string[]): Array<{ raw: Pick<RawItem, 'meta'> }> {
  return sourceTypes.map((t) => ({ raw: makeRaw(t) }))
}

describe('isPromotable (v1.1.22 营销号防晋升)', () => {
  it('纯 media 单源 → 不晋升 (多源验证原则, 行为不变)', () => {
    expect(isPromotable(makeGroup('media'))).toBe(false)
  })
  it('纯 media 2 源 → 不晋升 (营销号/通稿 2 源互转, 本次修复核心)', () => {
    expect(isPromotable(makeGroup('media', 'media'))).toBe(false)
  })

  it('纯 media 3 源 → 晋升 (3 个独立媒体都报 = 真事件)', () => {
    expect(isPromotable(makeGroup('media', 'media', 'media'))).toBe(true)
  })

  it('official + media 2 源 → 晋升 (官方背书)', () => {
    expect(isPromotable(makeGroup('official', 'media'))).toBe(true)
  })

  it('paper + media 2 源 → 晋升 (论文背书)', () => {
    expect(isPromotable(makeGroup('paper', 'media'))).toBe(true)
  })

  it('media + social 2 源 → 不晋升 (无高信任源, 低信任 2 源不足证伪)', () => {
    expect(isPromotable(makeGroup('media', 'social'))).toBe(false)
  })

  it('repo 2 源 → 不晋升 (GitHub 仓库非新闻背书)', () => {
    expect(isPromotable(makeGroup('repo', 'repo'))).toBe(false)
  })

  it('meta 缺失时按 media 处理 (默认低信任)', () => {
    const group = [{ raw: { external_id: 'x' } as unknown as Pick<RawItem, 'meta'> }]
    expect(isPromotable(group)).toBe(false)
  })
})

describe('computeConfidence 回归', () => {
  // 注意: source_types 传**去重后**数组 (buildCandidate 已 includes 去重, 与真实调用一致)
  function candidate(source_count: number, source_types: EventCandidate['source_types']) {
    return { source_count, source_types }
  }

  it('2 纯 media 源 → 0.67 (base 2/3, 单类型无 typeBonus — 营销号场景)', () => {
    expect(computeConfidence(candidate(2, ['media']))).toBeCloseTo(2 / 3)
  })

  it('3 纯 media 源 → 1.0 (base 满分)', () => {
    expect(computeConfidence(candidate(3, ['media']))).toBe(1)
  })

  it('official + media 2 源 → 0.97 (base 0.67 + 跨类型 0.2 + 官方 0.1)', () => {
    expect(computeConfidence(candidate(2, ['official', 'media']))).toBeCloseTo(0.97)
  })

  it('2 官方同类型源 → 0.77 (base 0.67 + 官方 0.1, 无跨类型加成)', () => {
    expect(computeConfidence(candidate(2, ['official']))).toBeCloseTo(0.67 + 0.1)
  })
})

// v1.1.27: 单源组降级为低置信候选 (生产实测 2026-08-01: 数据源内容不同 → 全单源 → 晋升门槛全滤 → 0 候选 → 页面空白)
describe('clusterEvents 单源降级 (v1.1.27)', () => {
  it('3 条单源 raw → 3 个候选 (不再丢弃), confidence ≤ 0.3', async () => {
    // LLM entity_extract 返回空 (mock) → canonicalTitle 用 raw.title → 各不同 signature → 全单源组
    const raws = [
      { source: 'github' as const, external_id: 'a', title: '事件A', url: 'https://a.com', published_at: new Date().toISOString(), meta: { source_type: 'media' } },
      { source: 'tavily' as const, external_id: 'b', title: '事件B', url: 'https://b.com', published_at: new Date().toISOString(), meta: { source_type: 'media' } },
      { source: 'blog' as const, external_id: 'c', title: '事件C', url: 'https://c.com', published_at: new Date().toISOString(), meta: { source_type: 'media' } }
    ]
    const result = await clusterEvents(raws as never, 'tr-test')
    expect(result).toHaveLength(3)  // v1.1.27: 单源不再被滤掉
    for (const c of result) {
      expect(c.source_count).toBe(1)
      expect(c.confidence).toBeLessThanOrEqual(0.3)  // 低置信降级
    }
  })
})
