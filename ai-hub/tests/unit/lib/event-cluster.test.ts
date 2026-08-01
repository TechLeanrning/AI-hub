// tests/unit/lib/event-cluster.test.ts
// v1.1.22 (2026-08-01): 新建 event-cluster 独立测试 (营销号防晋升)
// 覆盖: isPromotable 晋升门槛 (纯 media ≥3 / 含官方|paper ≥2 / 单源不晋升) + computeConfidence 回归
//
// 纯函数测试: isPromotable/computeConfidence 不调 LLM, 无需 mock llm-client

import { describe, it, expect } from 'vitest'
import { isPromotable, computeConfidence } from '@/lib/event-cluster'
import type { RawItem } from '@/types/intel'
import type { EventCandidate } from '@/types/event'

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
