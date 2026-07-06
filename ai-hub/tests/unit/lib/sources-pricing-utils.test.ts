// tests/unit/lib/sources-pricing-utils.test.ts
// M2c-sources-pricing: detectPriceChanges 单测 (覆盖目标 ≥ 80%)
//
// 3 个 case:
//   1) 首次抓取 (previous 空) → 全部无 delta
//   2) 价格变化 → 有 delta + meta.old*Price
//   3) 价格不变 → 无 delta, meta.old*Price 仍写入

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createLogger } from '@/lib/debug-logger'
import { detectPriceChanges, indexByVendorModel } from '@/lib/sources-pricing-utils'
import type { PricingRecord } from '@/types/source'

const rec = (over: Partial<PricingRecord> = {}): PricingRecord => ({
  vendor: 'minimax',
  model: 'MiniMax-M2.7',
  inputPrice: 1.0,
  outputPrice: 8.0,
  changedAt: '2026-07-04T00:00:00.000Z',
  ...over
})

const log = createLogger('M2c-utils-test')

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

// === case 1: 首次抓取 (previous 空) ===

describe('detectPriceChanges — 首次抓取', () => {
  it('previous=[] 时, current 全部原样返回, 不设 delta', async () => {
    const current = [rec({ inputPrice: 1.0, outputPrice: 8.0 })]
    const out = await detectPriceChanges(current, [], log)
    expect(out).toHaveLength(1)
    expect(out[0]!.delta).toBeUndefined()
    expect(out[0]!.meta?.oldInputPrice).toBeUndefined()
  })

  it('previous=[] 时, model 在 current 中全部出现, 不抛错', async () => {
    const current = [
      rec({ vendor: 'minimax', model: 'm-a' }),
      rec({ vendor: 'ark', model: 'm-b' })
    ]
    const out = await detectPriceChanges(current, [], log)
    expect(out).toHaveLength(2)
    expect(out.every((r) => r.delta === undefined)).toBe(true)
  })
})

// === case 2: 价格变化 ===

describe('detectPriceChanges — 价格变化', () => {
  it('inputPrice 涨 20% → delta = 0.2, log.info(price changed)', async () => {
    const previous = [rec({ inputPrice: 1.0 })]
    const current = [rec({ inputPrice: 1.2 })]
    const out = await detectPriceChanges(current, previous, log)
    expect(out[0]!.delta).toBeCloseTo(0.2, 5)
    expect(out[0]!.meta?.oldInputPrice).toBe(1.0)
    // log.info 写入 localStorage
    const raw = localStorage.getItem('ai-hub:logs:M2c-utils-test')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; message: string }>
    expect(logs.some((l) => l.level === 'info' && l.message.includes('price changed'))).toBe(true)
  })

  it('outputPrice 跌 50% → delta = -0.5', async () => {
    const previous = [rec({ outputPrice: 8.0 })]
    const current = [rec({ outputPrice: 4.0 })]
    const out = await detectPriceChanges(current, previous, log)
    expect(out[0]!.delta).toBeCloseTo(-0.5, 5)
    expect(out[0]!.meta?.oldOutputPrice).toBe(8.0)
  })

  it('vendor+model 都匹配的才算 "same"', async () => {
    // 同样的 model 在不同 vendor, 应不算变化
    const previous = [rec({ vendor: 'minimax', model: 'MiniMax-M2.7', inputPrice: 1.0 })]
    const current = [rec({ vendor: 'ark', model: 'MiniMax-M2.7', inputPrice: 1.2 })]
    const out = await detectPriceChanges(current, previous, log)
    expect(out[0]!.delta).toBeUndefined()
  })

  it('? 已知限制: inputDelta 优先于 outputDelta (单 delta 字段)', async () => {
    const previous = [rec({ inputPrice: 1.0, outputPrice: 8.0 })]
    const current = [rec({ inputPrice: 2.0, outputPrice: 4.0 })] // input +100%, output -50%
    const out = await detectPriceChanges(current, previous, log)
    // delta 取 inputDelta (1.0) 而非 outputDelta (-0.5)
    expect(out[0]!.delta).toBeCloseTo(1.0, 5)
  })

  it('current 多了新 model, previous 没 → delta undefined, 不算变化', async () => {
    const previous = [rec({ model: 'MiniMax-M2.7' })]
    const current = [
      rec({ model: 'MiniMax-M2.7' }),
      rec({ model: 'MiniMax-M2.7-highspeed' })
    ]
    const out = await detectPriceChanges(current, previous, log)
    const newOne = out.find((r) => r.model === 'MiniMax-M2.7-highspeed')!
    expect(newOne.delta).toBeUndefined()
    const existing = out.find((r) => r.model === 'MiniMax-M2.7')!
    expect(existing.delta).toBeUndefined() // 完全一致
  })
})

// === case 3: 价格不变 ===

describe('detectPriceChanges — 价格不变', () => {
  it('inputPrice + outputPrice 都完全一致 → delta undefined', async () => {
    const previous = [rec({ inputPrice: 1.0, outputPrice: 8.0 })]
    const current = [rec({ inputPrice: 1.0, outputPrice: 8.0 })]
    const out = await detectPriceChanges(current, previous, log)
    expect(out[0]!.delta).toBeUndefined()
  })

  it('meta.oldInputPrice / oldOutputPrice 仍然写入 (用于审计)', async () => {
    const previous = [rec({ inputPrice: 1.0, outputPrice: 8.0 })]
    const current = [rec({ inputPrice: 1.0, outputPrice: 8.0 })]
    const out = await detectPriceChanges(current, previous, log)
    expect(out[0]!.meta?.oldInputPrice).toBe(1.0)
    expect(out[0]!.meta?.oldOutputPrice).toBe(8.0)
  })

  it('不调 log.info(price changed) — 没真变化', async () => {
    const previous = [rec({ inputPrice: 1.0 })]
    const current = [rec({ inputPrice: 1.0 })]
    await detectPriceChanges(current, previous, log)
    const raw = localStorage.getItem('ai-hub:logs:M2c-utils-test')
    const logs = raw ? JSON.parse(raw) as Array<{ message: string }> : []
    expect(logs.some((l) => l.message === 'price changed')).toBe(false)
  })
})

// === indexByVendorModel helper ===

describe('indexByVendorModel', () => {
  it('key = "vendor:model"', async () => {
    const records = [
      rec({ vendor: 'ark', model: 'a', inputPrice: 1 }),
      rec({ vendor: 'ark', model: 'b', inputPrice: 2 }),
      rec({ vendor: 'minimax', model: 'a', inputPrice: 3 })
    ]
    const map = indexByVendorModel(records)
    expect(map.size).toBe(3)
    expect(map.get('ark:a')!.inputPrice).toBe(1)
    expect(map.get('ark:b')!.inputPrice).toBe(2)
    expect(map.get('minimax:a')!.inputPrice).toBe(3)
  })
})
