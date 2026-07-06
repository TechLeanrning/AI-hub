// tests/unit/lib/sources-pricing-minimax.test.ts
// M2c-sources-pricing: Minimax 价格数据源 单测 (覆盖目标 ≥ 80%)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let mockSourcesEnabled = false
vi.mock('@/lib/debug-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/debug-flags')>()
  return {
    ...actual,
    getDebugFlags: () => ({ mocks: { sources: mockSourcesEnabled }, modules: [], resetDb: false })
  }
})

import {
  fetchMinimaxPricing,
  getMinimaxPricing,
  minimaxPricingConfig,
  minimaxPricingSource
} from '@/lib/sources-pricing-minimax'

beforeEach(() => {
  mockSourcesEnabled = false
  vi.restoreAllMocks()
})
afterEach(() => {
  mockSourcesEnabled = false
})

describe('minimaxPricingConfig', () => {
  it('id=minimax-pricing, interval=24h, 默认 maxItems=10', () => {
    expect(minimaxPricingConfig.id).toBe('minimax-pricing')
    expect(minimaxPricingConfig.interval.hours).toBe(24)
    expect(minimaxPricingConfig.maxItems).toBe(10)
  })
  it('指定 mockPath', () => {
    expect(minimaxPricingConfig.mockPath).toBe('/tests/mocks/sources/pricing-minimax-mock.json')
  })
})

describe('fetchMinimaxPricing (硬编码 v1)', () => {
  it('返回 2 条: M2.7 + M2.7-highspeed', async () => {
    const records = await fetchMinimaxPricing()
    expect(records).toHaveLength(2)
    expect(records.every((r) => r.vendor === 'minimax')).toBe(true)
  })

  it('M2.7: inputPrice=1.0, outputPrice=8.0, contextWindow=128000', async () => {
    const records = await fetchMinimaxPricing()
    const m27 = records.find((r) => r.model === 'MiniMax-M2.7')!
    expect(m27.inputPrice).toBe(1.0)
    expect(m27.outputPrice).toBe(8.0)
    expect(m27.contextWindow).toBe(128000)
  })

  it('M2.7-highspeed: inputPrice=0.5, outputPrice=4.0', async () => {
    const records = await fetchMinimaxPricing()
    const fast = records.find((r) => r.model === 'MiniMax-M2.7-highspeed')!
    expect(fast.inputPrice).toBe(0.5)
    expect(fast.outputPrice).toBe(4.0)
  })

  it('changedAt = 2026-07-03 baseline (写死)', async () => {
    const records = await fetchMinimaxPricing()
    expect(records.every((r) => r.changedAt === '2026-07-03T00:00:00.000Z')).toBe(true)
  })

  it('meta.source = "hardcoded-v1" (标记数据来源)', async () => {
    const records = await fetchMinimaxPricing()
    expect(records.every((r) => r.meta?.source === 'hardcoded-v1')).toBe(true)
  })
})

describe('getMinimaxPricing (mock 开关)', () => {
  it('默认走硬编码 fetchMinimaxPricing', async () => {
    const records = await getMinimaxPricing()
    expect(records).toHaveLength(2)
    expect(records[0]!.meta?.source).toBe('hardcoded-v1')
  })

  it('?mock=sources=true 走 mock loader', async () => {
    mockSourcesEnabled = true
    const mock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [
        { vendor: 'minimax', model: 'MiniMax-M2.7', inputPrice: 0.9, outputPrice: 7.5, changedAt: '2026-07-05T00:00:00.000Z', meta: { source: 'manual-mock' } }
      ] })
    })
    vi.stubGlobal('fetch', mock)
    const records = await getMinimaxPricing()
    expect(records).toHaveLength(1)
    expect(records[0]!.meta?.source).toBe('manual-mock')
    expect(records[0]!.inputPrice).toBe(0.9)
    const calledUrl = mock.mock.calls[0]![0] as string
    expect(calledUrl).toContain('/tests/mocks/sources/pricing-minimax-mock.json')
  })

  it('mock fetch 失败 → safeCall 返回 []', async () => {
    mockSourcesEnabled = true
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const records = await getMinimaxPricing()
    expect(records).toEqual([])
  })
})

describe('minimaxPricingSource (Source 接口适配)', () => {
  it('id="minimax-pricing"', () => {
    expect(minimaxPricingSource.id).toBe('minimax-pricing')
  })

  it('fetch() 返回 [] + warn 日志 (PricingRecord != RawItem)', async () => {
    const items = await minimaxPricingSource.fetch(new Date('2026-07-04'))
    expect(items).toEqual([]) // 占位: 真数据走 fetchMinimaxPricing()
    // warn 记录到 localStorage
    const raw = localStorage.getItem('ai-hub:logs:M2c-minimax')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; message: string }>
    expect(logs.some((l) => l.level === 'warn' && l.message.includes('use fetchMinimaxPricing'))).toBe(true)
  })
})
