// src/lib/sources-pricing-ark.ts
// M2c-sources-pricing: 火山方舟 (Ark) 价格数据源 (PRD v1.4 §4.1 §8.3, module-specs/M2c §4.1)
//
// 设计要点:
// - v1 spec §4.1 要求调 `arkcli pricing models` 命令, 但 arkcli 是 Node CLI 工具,
//   纯浏览器 Vite 环境跑不动 → v1 改硬编码 fixture (与 minimax 同款), 留 v2 hook
// - 暴露 runArkCli(args) 内部 helper, 抽象命令调用, 单测时 vi.mock 替换
// - runArkCli 当前直接抛 'not available in browser' (Node 环境会用 child_process exec)
// - 暴露 arkPricingSource (Source) + fetchArkPricing() + getArkPricing() (mock 开关)
// - 与 minimax 同款: Source.fetch 返回 [] (PricingRecord ≠ RawItem),
//   上层 (M4 / M5 UI) 走 fetchArkPricing() / getArkPricing()
//
// 不引入新依赖 (M0 锁包)

import type { Source, SourceConfig } from '@/types/source'
import type { PricingRecord } from '@/types/source'
import type { RawItem } from '@/types/intel'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'

const log = createLogger('M2c-ark')

// === arkcli 抽象 (单测可 mock) ===

export interface ArkCliResult {
  stdout: string
  stderr: string
  status: number
}

/**
 * 调用 arkcli 命令
 * v1: 浏览器环境抛 'not available'; 由 getArkPricing() 走 fixture fallback
 * v2: 改 http API 直连火山方舟 (走 OAuth token)
 */
export async function runArkCli(args: string[]): Promise<ArkCliResult> {
  void args
  throw new Error('runArkCli not available in browser environment (M2c-ark v1 limit; use fixture fallback)')
}

// === 硬编码 fixture (v1 baseline) ===
// 真实数据见 https://www.volcengine.com/docs/82379 但 WebFetch 受拒
// v1 写死预估, v2 直连 API 后会替换

interface ArkChargeItem {
  Type: 'InferencePrompt' | 'InferenceCompletion'
  Price: number           // 元/千 tokens
  OriginalPrice?: number
}

interface ArkModel {
  FoundationModelName: string
  State: 'Available' | 'Unavailable' | 'Deprecated'
  ChargeItems: ArkChargeItem[]
}

const ARK_FIXTURE: readonly ArkModel[] = [
  {
    FoundationModelName: 'doubao-seed-2-0-pro',
    State: 'Available',
    ChargeItems: [
      { Type: 'InferencePrompt',    Price: 0.8, OriginalPrice: 1.0 },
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
] as const

const BASELINE_DATE = '2026-07-03T00:00:00.000Z'

// === fixture → PricingRecord[] 转换 ===

/** 把单个 charge item 摊成 PricingRecord (input 或 output 字段填一项, 另一项 undefined) */
function chargeToRecord(model: ArkModel, charge: ArkChargeItem): PricingRecord {
  const isPrompt = charge.Type === 'InferencePrompt'
  return {
    vendor: 'ark',
    model: model.FoundationModelName,
    inputPrice:  isPrompt ? charge.Price : undefined,
    outputPrice: isPrompt ? undefined : charge.Price,
    changedAt: BASELINE_DATE,
    meta: {
      chargeType: charge.Type,
      originalPrice: charge.OriginalPrice,
      state: model.State,
      source: 'hardcoded-v1'
    }
  }
}

/** 把 Ark fixture 摊成 PricingRecord[], 每个 model 摊 1 条 (组合 input+output) */
function fixtureToRecords(): PricingRecord[] {
  const out: PricingRecord[] = []
  for (const m of ARK_FIXTURE) {
    let inputPrice: number | undefined
    let outputPrice: number | undefined
    const inputMeta: Record<string, unknown> = { state: m.State, source: 'hardcoded-v1' }
    for (const c of m.ChargeItems) {
      if (c.Type === 'InferencePrompt') {
        inputPrice = c.Price
        if (c.OriginalPrice !== undefined) inputMeta.originalInputPrice = c.OriginalPrice
      } else if (c.Type === 'InferenceCompletion') {
        outputPrice = c.Price
        if (c.OriginalPrice !== undefined) inputMeta.originalOutputPrice = c.OriginalPrice
      }
    }
    out.push({
      vendor: 'ark',
      model: m.FoundationModelName,
      inputPrice,
      outputPrice,
      changedAt: BASELINE_DATE,
      meta: inputMeta
    })
  }
  return out
}

// === 对外配置 ===

export const arkPricingConfig: SourceConfig = {
  id: 'ark-pricing',
  interval: { hours: 24 },
  enabled: () => true,
  maxItems: 10,
  mockPath: '/tests/mocks/sources/pricing-ark-mock.json'
}

// === 纯 fetch ===

/**
 * 取 Ark 的当前价格
 * 策略:
 *   1) 试 runCli (v1 默认 = runArkCli, 浏览器环境抛 → 走 safeCall fallback → fixture)
 *   2) 解析 stdout JSON
 *   3) fallback 时用 fixture
 *
 * @param runCli 可注入的 CLI 调用函数, 默认用模块顶层 runArkCli;
 *               留这个 arg 给单测 (vi.mock 不能穿透模块内闭包, 直接传 fn 最稳)
 */
export async function fetchArkPricing(runCli: typeof runArkCli = runArkCli): Promise<PricingRecord[]> {
  return safeCall('M2c-ark', 'fetchArkPricing', async () => {
    try {
      const r = await runCli(['pricing', 'models', '--modality', 'LLM', '--output', 'json'])
      if (r.status !== 0) {
        log.warn('arkcli non-zero exit', {
          fn: 'fetchArkPricing',
          meta: { status: r.status, stderr: r.stderr }
        })
        return fixtureToRecords()
      }
      const parsed = JSON.parse(r.stdout) as { items: ArkModel[] }
      return parsed.items.flatMap((m) =>
        m.ChargeItems.map((c) => chargeToRecord(m, c))
      )
    } catch (err) {
      // 浏览器环境无 arkcli → fallback fixture
      log.debug('runArkCli failed, using fixture', {
        fn: 'fetchArkPricing',
        meta: { error: err instanceof Error ? err.message : String(err) }
      })
      return fixtureToRecords()
    }
  }, [])
}

// === Mock loader ===

async function loadMockData(): Promise<PricingRecord[]> {
  const res = await fetch(arkPricingConfig.mockPath!)
  if (!res.ok) throw new Error(`ark-pricing mock fetch ${res.status}`)
  const data = (await res.json()) as { items: PricingRecord[] }
  return data.items
}

// === Source 实例 (与 minimax 同款: 返回 [], 走专用入口) ===

export const arkPricingSource: Source = {
  id: 'ark-pricing',
  async fetch(since: Date): Promise<RawItem[]> {
    log.info('ark-pricing source.fetch called', {
      fn: 'fetch',
      meta: { since: since.toISOString() }
    })
    void since
    return safeCall('M2c-ark', 'fetch', async () => {
      log.warn(
        'Source.fetch returning [] — use fetchArkPricing() / getArkPricing() directly',
        { fn: 'fetch' }
      )
      return [] as RawItem[]
    }, [])
  }
}

// === 上层入口替代 ===

/**
 * 取 Ark 当前价 + 走 mock 开关
 */
export async function getArkPricing(): Promise<PricingRecord[]> {
  log.info('ark-pricing getArkPricing called', { fn: 'getArkPricing' })
  if (getDebugFlags().mocks.sources) {
    log.info('ark-pricing mock mode', { fn: 'getArkPricing' })
    return safeCall('M2c-ark', 'getArkPricing-mock', () => loadMockData(), [])
  }
  return fetchArkPricing()
}

// 注: PricingRecord 不是 RawItem 子集, Source 接口不直接适用.
// 完整 Source 适配在 v2 加 transform 钩子时再补 (M5 UI 拉数据走这里).
