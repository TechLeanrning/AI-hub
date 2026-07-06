// src/lib/sources-pricing-utils.ts
// M2c-sources-pricing: 价格变化检测工具 (PRD v1.4 §8.3, module-specs/M2c §4.3)
//
// 设计要点:
// - 比较两次 PricingRecord[] 快照, 计算每个 model 的 delta
// - delta 定义: input / output 任一变化即视为"价格变了"
// - 变化时调 log.info (M0 debug-flags 控制是否输出 console)
// - 单文件独立, 可被 M4 / M5 UI 复用以维护 pricing 历史快照
//
// 不引入新依赖 (M0 锁包)

import type { Logger } from './debug-logger'
import type { PricingRecord } from '@/types/source'

/**
 * 比较 current 与 previous 两份 PricingRecord[], 返回带 delta 的新数组
 * - 首次抓取 (previous 空) → 全部不动, delta undefined
 * - 价格变化 → delta = (新-旧)/旧, meta.old*Price 记上次值
 * - 价格不变 → delta undefined (避免记 false 误读)
 *
 * 注意: spec 把 delta 字段定义为单 number, input/output 共用;
 * 如果两者都变, 此实现只记 input delta (inputDelta ?? outputDelta).
 * v2 若要追踪双 delta, 走 §10.11 提案把 delta 改为 DeltaRecord 对象
 */
export async function detectPriceChanges(
  current: PricingRecord[],
  previous: PricingRecord[],
  log: Logger
): Promise<PricingRecord[]> {
  const prevMap = new Map(previous.map((p) => [`${p.vendor}:${p.model}`, p]))

  return current.map((c) => {
    const prev = prevMap.get(`${c.vendor}:${c.model}`)
    if (!prev) return c // 首次见到, 不算变化

    const inputDelta =
      c.inputPrice !== undefined && prev.inputPrice !== undefined
        ? (c.inputPrice - prev.inputPrice) / prev.inputPrice
        : undefined
    const outputDelta =
      c.outputPrice !== undefined && prev.outputPrice !== undefined
        ? (c.outputPrice - prev.outputPrice) / prev.outputPrice
        : undefined

    // 计算 input / output delta. spec §4.3 把 delta 字段定义为单 number, 实际
    // 可能 input / output 都变 (例如模型降价时常同步). 任何一边变了, delta 取它;
    // 否则 (input/output 都 undefined 或 0 vs 0) → delta undefined.
    //
    // "变了" 的判断: delta !== 0 (相对值). 0 视为"未变" 包括 0% 涨 / 0% 跌 / 未定义.
    const inputChanged = inputDelta !== undefined && inputDelta !== 0
    const outputChanged = outputDelta !== undefined && outputDelta !== 0
    const hasChange = inputChanged || outputChanged

    // delta 取值策略: input 优先 (与 spec "delta: inputDelta ?? outputDelta" 对齐),
    // 只有 input 没变 (inputChanged=false) 时才取 output.
    const pickedDelta = inputChanged ? inputDelta : outputDelta

    if (hasChange) {
      log.info('price changed', {
        fn: 'detectPriceChanges',
        meta: { model: c.model, vendor: c.vendor, inputDelta, outputDelta }
      })
    }

    return {
      ...c,
      delta: hasChange ? pickedDelta : undefined,
      meta: {
        ...c.meta,
        oldInputPrice: prev.inputPrice,
        oldOutputPrice: prev.outputPrice
      }
    }
  })
}

/**
 * 测试用 — 把当前 PricingRecord[] 转成 "vendor:model" key map
 */
export function indexByVendorModel(records: PricingRecord[]): Map<string, PricingRecord> {
  const m = new Map<string, PricingRecord>()
  for (const r of records) m.set(`${r.vendor}:${r.model}`, r)
  return m
}
