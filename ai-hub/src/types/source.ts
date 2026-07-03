// src/types/source.ts
// 数据源接口 (PRD v1.4 §12.4)

import type { RawItem } from './intel'

/** 数据源统一接口 (M2a/M2b/M2c 实现) */
export interface Source {
  readonly id: string
  fetch(since: Date): Promise<RawItem[]>
}

/** L2 价格监控记录 (M2c 输出) */
export interface PricingRecord {
  vendor: 'ark' | 'minimax' | 'openai' | 'anthropic'
  model: string
  inputPrice?: number // 元/千 tokens
  outputPrice?: number
  contextWindow?: number
  changedAt: string // ISO
  delta?: number // 与上次相比 (正=涨,负=降)
  meta?: Record<string, unknown>
}
