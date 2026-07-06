// src/lib/sources-pricing-minimax.ts
// M2c-sources-pricing: Minimax Plus 价格数据源 (PRD v1.4 §4.1 §8.3, module-specs/M2c §4.2)
//
// 设计要点:
// - Minimax 公开价格页 WebFetch 受拒 → v1 走硬编码常量 (与 spec §4.2 一致)
// - v1 基准时间 hardcode '2026-07-03' (与 ai-hub v1.1 启动日期对齐, 后续 v2 改动态抓)
// - 数据单位: 元/千 tokens (与 spec §2 一致)
// - 暴露 minimaxPricingSource (Source) 与 fetchMinimaxPricing() 函数
// - Source.fetch() 同步返回 (硬数据, 不发请求), 但仍走 safeCall 与 logger 与 M2a 同款
// - mock 路径: tests/mocks/sources/pricing-minimax-mock.json (用户可手改)
//
// 不引入新依赖 (M0 锁包)

import type { Source, SourceConfig } from '@/types/source'
import type { PricingRecord } from '@/types/source'
import type { RawItem } from '@/types/intel'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'

const log = createLogger('M2c-minimax')

// === 硬编码价格表 (v1) ===
// 真实生产数据来自用户后台 / 公网页面; 此处为 v1 baseline, v2 接 HTML 抓取或
// 用户手动维护 (UI 在 Settings 页).

interface HardcodedPrice {
  model: string
  inputPrice: number // 元 / 千 tokens
  outputPrice: number
  contextWindow: number
}

const MINIMAX_PRICING: readonly HardcodedPrice[] = [
  { model: 'MiniMax-M2.7',         inputPrice: 1.0, outputPrice: 8.0, contextWindow: 128000 },
  { model: 'MiniMax-M2.7-highspeed', inputPrice: 0.5, outputPrice: 4.0, contextWindow: 128000 }
] as const

const BASELINE_DATE = '2026-07-03T00:00:00.000Z'

// === 对外配置 (与 M2a 同款) ===

export const minimaxPricingConfig: SourceConfig = {
  id: 'minimax-pricing',
  interval: { hours: 24 }, // 价格变化慢, 1 天一次够
  enabled: () => true,
  maxItems: 10, // 2 个 model × 各 2 charge type = 实际 2 条
  mockPath: '/tests/mocks/sources/pricing-minimax-mock.json'
}

// === 纯 fetch (供测试 + 上层直接调) ===

/**
 * 取 Minimax 的当前价格, 返回 PricingRecord[]
 * v1 永远返回硬编码数据 (含 changedAt = baseline)
 * v2 改成实时抓取后会带真实 changedAt
 */
export async function fetchMinimaxPricing(): Promise<PricingRecord[]> {
  return MINIMAX_PRICING.map((p): PricingRecord => ({
    vendor: 'minimax',
    model: p.model,
    inputPrice: p.inputPrice,
    outputPrice: p.outputPrice,
    contextWindow: p.contextWindow,
    changedAt: BASELINE_DATE,
    meta: { source: 'hardcoded-v1', baseline: BASELINE_DATE }
  }))
}

// === Mock loader ===

async function loadMockData(): Promise<PricingRecord[]> {
  const res = await fetch(minimaxPricingConfig.mockPath!)
  if (!res.ok) throw new Error(`minimax-pricing mock fetch ${res.status}`)
  const data = (await res.json()) as { items: PricingRecord[] }
  return data.items
}

// === Source 实例 ===

export const minimaxPricingSource: Source = {
  id: 'minimax-pricing',
  async fetch(since: Date): Promise<RawItem[]> {
    // 注: Source.fetch 必须返 RawItem[], 但 PricingRecord 不是 RawItem
    // 因此 minimaxPricingSource 实际"未对接" Source 接口, 改由上层 (M4 调度)
    // 显式调 fetchMinimaxPricing(), Source 仅做占位/兼容.
    log.info('minimax-pricing source.fetch called', {
      fn: 'fetch',
      meta: { since: since.toISOString() }
    })
    void since
    return safeCall('M2c-minimax', 'fetch', async () => {
      log.warn(
        'Source.fetch returning [] — use fetchMinimaxPricing() directly (PricingRecord != RawItem)',
        { fn: 'fetch' }
      )
      return [] as RawItem[]
    }, [])
  }
}

// === 上层入口替代 (recommended) ===

/**
 * 取 Minimax 当前价 + 走 mock 开关
 * - ?mock=sources=true → 读本地 mock JSON
 * - 默认 → 走硬编码 (v1 baseline)
 */
export async function getMinimaxPricing(): Promise<PricingRecord[]> {
  log.info('minimax-pricing getMinimaxPricing called', { fn: 'getMinimaxPricing' })
  if (getDebugFlags().mocks.sources) {
    log.info('minimax-pricing mock mode', { fn: 'getMinimaxPricing' })
    return safeCall('M2c-minimax', 'getMinimaxPricing-mock', () => loadMockData(), [])
  }
  return fetchMinimaxPricing()
}

// 注: 此处绕开 Source 接口, 因为 PricingRecord 不是 RawItem 子集.
// 完整 Source 适配在 v2 加 preprocess/transform 钩子时再补 (M5 UI 拉数据走这里).
