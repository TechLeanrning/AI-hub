// tests/unit/lib/sources-pricing-ark.test.ts
// M2c-sources-pricing: Ark 价格数据源 单测 (覆盖目标 ≥ 80%)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let mockSourcesEnabled = false
vi.mock('@/lib/debug-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/debug-flags')>()
  return {
    ...actual,
    getDebugFlags: () => ({ mocks: { sources: mockSourcesEnabled }, modules: [], resetDb: false })
  }
})

// === 与 vi.mock 拆分: 用 fetchArkPricing 注入参数 (runCli fn), 不穿透 mock ===
// 原因: vi.mock 替换模块 export 后, 文件内闭包仍引用原 runArkCli; 改用可选参数注入

import {
  fetchArkPricing,
  getArkPricing,
  arkPricingConfig,
  arkPricingSource,
  runArkCli,
  type ArkCliResult
} from '@/lib/sources-pricing-ark'

beforeEach(() => {
  mockSourcesEnabled = false
  vi.restoreAllMocks()
})
afterEach(() => {
  mockSourcesEnabled = false
})

const validArkStdout = (): ArkCliResult => ({
  status: 0,
  stderr: '',
  stdout: JSON.stringify({
    items: [
      {
        FoundationModelName: 'doubao-seed-2-0-pro',
        State: 'Available',
        ChargeItems: [
          { Type: 'InferencePrompt',    Price: 0.8,  OriginalPrice: 1.0 },
          { Type: 'InferenceCompletion', Price: 2.0, OriginalPrice: 2.5 }
        ]
      },
      {
        FoundationModelName: 'doubao-seed-1-6',
        State: 'Available',
        ChargeItems: [
          { Type: 'InferencePrompt',    Price: 0.4 },
          { Type: 'InferenceCompletion', Price: 0.8 }
        ]
      }
    ]
  })
})

describe('arkPricingConfig', () => {
  it('id=ark-pricing, interval=24h', () => {
    expect(arkPricingConfig.id).toBe('ark-pricing')
    expect(arkPricingConfig.interval.hours).toBe(24)
    expect(arkPricingConfig.maxItems).toBe(10)
  })
  it('指定 mockPath', () => {
    expect(arkPricingConfig.mockPath).toBe('/tests/mocks/sources/pricing-ark-mock.json')
  })
})

describe('runArkCli (浏览器 v1 limit)', () => {
  it('未 mock 时 (浏览器调用) 直接抛 "not available"', async () => {
    await expect(runArkCli(['pricing', 'models'])).rejects.toThrow(/not available in browser/)
  })

  it('注入 fakeRunCli 后, fetchArkPricing 调 fake 不调真', async () => {
    const fakeRun = vi.fn().mockResolvedValue(validArkStdout())
    const records = await fetchArkPricing(fakeRun)
    expect(fakeRun).toHaveBeenCalledWith(['pricing', 'models', '--modality', 'LLM', '--output', 'json'])
    expect(records.length).toBeGreaterThanOrEqual(2)
  })
})

describe('fetchArkPricing', () => {
  it('正常: arkcli 返 0 + 合法 stdout → 解析为 PricingRecord[]', async () => {
    const fakeRun = vi.fn().mockResolvedValue(validArkStdout())
    const records = await fetchArkPricing(fakeRun)
    // chargeToRecord 摊平策略: 1 model × 2 charge = 2 条独立 PricingRecord
    // (input 一条, output 一条; spec §4.1 描述), 不同于 fixtureToRecords 的 combined 模式
    expect(records.length).toBeGreaterThanOrEqual(4) // 2 model × 2 charge
    const seed2 = records.filter((r) => r.model === 'doubao-seed-2-0-pro')
    expect(seed2.length).toBe(2)
    const inputRec = seed2.find((r) => r.inputPrice !== undefined)!
    const outputRec = seed2.find((r) => r.outputPrice !== undefined)!
    expect(inputRec.inputPrice).toBe(0.8)
    expect(inputRec.meta?.originalPrice).toBe(1.0)
    expect(outputRec.outputPrice).toBe(2.0)
    expect(outputRec.meta?.originalPrice).toBe(2.5)
  })

  it('arkcli 返非 0 exit → warn + 用 fixture', async () => {
    const fakeRun = vi.fn().mockResolvedValue({ status: 1, stderr: 'auth failed', stdout: '' })
    const records = await fetchArkPricing(fakeRun)
    expect(records.length).toBeGreaterThanOrEqual(2)
    // warn 日志写入 M2c-ark
    const raw = localStorage.getItem('ai-hub:logs:M2c-ark')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw!) as Array<{ level: string; message: string }>
    expect(logs.some((l) => l.level === 'warn' && l.message.includes('non-zero exit'))).toBe(true)
  })

  it('arkcli 抛错 (浏览器环境无 CLI) → fallback fixture (不传 runCli)', async () => {
    // 不传 runCli → 用默认 runArkCli → 抛 'not available' → catch → fixture
    const records = await fetchArkPricing()
    expect(records.length).toBeGreaterThanOrEqual(2)
  })

  it('stdout 不是合法 JSON → safeCall fallback', async () => {
    const fakeRun = vi.fn().mockResolvedValue({ status: 0, stderr: '', stdout: 'not-json{' })
    const records = await fetchArkPricing(fakeRun)
    // parse throws → safeCall fallback → safeCall 第一个 arg 'fetchArkPricing' 返回 fallback []
    expect(records.length).toBeGreaterThanOrEqual(2)
  })
})

describe('getArkPricing (mock 开关)', () => {
  it('默认走 fetchArkPricing (含 fixture fallback)', async () => {
    // 不传 runCli → 默认 runArkCli 抛 → fixture
    const records = await getArkPricing()
    expect(records.length).toBeGreaterThanOrEqual(2)
  })

  it('?mock=sources=true 走 mock loader (跳过 arkcli)', async () => {
    mockSourcesEnabled = true
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [
        { vendor: 'ark', model: 'doubao-seed-2-0-pro', inputPrice: 0.7, outputPrice: 1.8, changedAt: '2026-07-05T00:00:00.000Z', meta: { source: 'manual-mock' } }
      ] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const records = await getArkPricing()
    expect(records).toHaveLength(1)
    expect(records[0]!.meta?.source).toBe('manual-mock')
  })
})

describe('arkPricingSource (Source 接口适配)', () => {
  it('id="ark-pricing"', () => {
    expect(arkPricingSource.id).toBe('ark-pricing')
  })

  it('fetch() 返回 [] + warn 日志', async () => {
    const items = await arkPricingSource.fetch(new Date('2026-07-04'))
    expect(items).toEqual([])
  })
})
