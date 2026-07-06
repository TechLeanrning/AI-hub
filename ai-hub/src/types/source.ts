// src/types/source.ts
// 数据源接口 (PRD v1.4 §12.4 + module-specs/M2a §2)

import type { RawItem } from './intel'

/** 数据源统一接口 (M2a/M2b/M2c 实现) */
export interface Source {
  readonly id: string
  fetch(since: Date): Promise<RawItem[]>
}

/**
 * 单源配置 — 由各 sources-*.ts 暴露, 供调度层读取
 * id 与 Source.id 一致 (唯一来源)
 */
export interface SourceConfig {
  /** 源唯一 id, 与 Source.id 对齐 (用于 store key + 日志) */
  id: Source['id']
  /** 抓取频率 — 调度层据此安排轮询 */
  interval: { hours: number }
  /** 是否启用 — 从 config store 读, 让用户可关掉某源 */
  enabled: () => boolean
  /** 单次最多抓多少条 — 防止单源撑爆 */
  maxItems: number
  /** ?mock=sources 时读取的本地 JSON 路径 (相对项目根) */
  mockPath?: string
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
