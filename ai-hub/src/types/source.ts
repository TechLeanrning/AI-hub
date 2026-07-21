// src/types/source.ts
// 数据源接口 (PRD v1.4 §12.4 + module-specs/M2a §2)
//
// v1.1.3 改造 (proposal 2026-07-14-infra-ranking-v3 §2.1):
//   - Vendor union 改 string (LLM 自由返回 dynamic vendor, 10 model 不固定)
//   - VendorRanking → ModelRanking (per-dim, per-flagship model)
//   - VendorCampaign.type 改 string (LLM 根据实际活动分类, 不预设)
//   - VendorCampaign 加 group 字段 (UI 分桶)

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

/**
 * v1.1.3: vendor 不再硬编码 union, 改 string
 * - LLM 自由返回 (Top 10 模型动态)
 * - vendorColor.ts 提供已知 vendor 配色 + unknown fallback
 * - UI 显示原 vendor 字符串, 不强校验
 */
export type Vendor = string

/** L2 价格监控记录 (M2c 输出) */
export interface PricingRecord {
  vendor: Vendor
  model: string
  inputPrice?: number // 元/千 tokens (CNY) 或 USD/千 tokens (USD, 见 currency)
  outputPrice?: number
  currency?: 'CNY' | 'USD' // v1.1.8: 双货币 - CNY=人民币/千tokens, USD=美元/千tokens; 默认 CNY
  contextWindow?: number
  changedAt: string // ISO
  delta?: number // 与上次相比 (正=涨,负=跌)
  meta?: Record<string, unknown>
}

/**
 * v1.1.5 ranking 维度 — 8 维能力评分 (per 用户 2026-07-14 决策)
 * - 砍 v1.1.3 的 'cost' (性价比不属于能力)
 * - 加 'tool' (工具调用/Function calling, agent 时代核心能力)
 * - 8 个能力维度: coding / agent / reasoning / math / multimodal / general / speed / tool
 * - LLM 每次刷新按这 8 维生成 10 model × 8 dim = 80 条评分
 *
 * v1.1.5 改造: 字段名 position → score
 * - "8 维只打分" (用户原话): 维度是评分轴, 不是排名轴
 * - score 范围 1-10, 10=最强, 1=最弱 (与 v1.1.3 1=最强 翻转)
 * - 综合排名 = 8 维 avg score 降序 (高分优先)
 */
export type RankingDimension =
  | 'coding'
  | 'agent'
  | 'reasoning'
  | 'math'
  | 'multimodal'
  | 'general'
  | 'speed'
  | 'tool'

/** 维度中文 label (UI 显示) */
export const DIMENSION_LABELS: Record<RankingDimension, string> = {
  coding: '编程',
  agent: 'Agent',
  reasoning: '推理',
  math: '数学',
  multimodal: '多模态',
  general: '综合',
  speed: '速度',
  tool: '工具调用'
}

/** v1.1.5 维度白名单 (UI 列固定 8 维, LLM 返回非法 dimension 走 filter 丢弃) */
export const VALID_DIMENSIONS: readonly RankingDimension[] = [
  'coding', 'agent', 'reasoning', 'math', 'multimodal', 'general', 'speed', 'tool'
]

/**
 * v1.1.5 ModelRanking — 字段名 position → score
 * - 每个 (model, dimension) 一个 entry
 * - score 1-10, **10=最强, 1=最弱** (v1.1.3 反转: 之前 1=最强)
 * - vendor + model 组合是 LLM 动态决定的旗舰 (e.g. 'deepseek' + 'deepseek-v4')
 * - 10 model × 8 dim = 80 entries per refresh
 *
 * 综合排名直接用 avg(score) 降序: 综合分高的 = 综合排名靠前
 * UI 综合排名视图与下面 8 维表格完全一致 (同一份数据)
 */
export interface ModelRanking {
  vendor: Vendor                          // 动态, LLM 决定 (e.g. 'deepseek', 'anthropic', 'minimax')
  model: string                           // 旗舰 model 名 (e.g. 'deepseek-v4', 'claude-opus-4.8')
  dimension: RankingDimension              // 8 维之一
  score: number                           // 1-10, **10=最强, 1=最弱** (v1.1.5 起语义反转, 之前 1=最强)
  reason: string                          // ≤40 字, LLM 给的 1 句话理由
  confidence: number                      // LLM 置信度 0-1
  source: 'llm' | 'arena' | 'manual'
  generated_at: string
}

/**
 * v1.1.3 campaign group — UI 分桶主键
 * - LLM 决定 group (按活动性质归类)
 * - 6 个固定 bucket + other 兜底
 */
export type CampaignGroup =
  | 'plan'         // 订阅类: coding_plan / token_plan
  | 'pricing'      // 价格激励: credits / discount / free_tier
  | 'event'        // 活动: hackathon / dev_incentive
  | 'education'    // 教学: tutorial / docs
  | 'community'    // 社区: meetup / 群组
  | 'other'

/** group 中文 label (UI 显示) */
export const GROUP_LABELS: Record<CampaignGroup, string> = {
  plan: '订阅计划',
  pricing: '价格激励',
  event: '活动赛事',
  education: '学习资源',
  community: '社区',
  other: '其他'
}

/** v1.1.3 group 白名单 (UI 分桶固定 6 + other 兜底, LLM 返回非法 group 走 filter 丢弃) */
export const VALID_GROUPS: readonly CampaignGroup[] = [
  'plan', 'pricing', 'event', 'education', 'community', 'other'
]

/**
 * v1.1.3 VendorCampaign — type 改 string (LLM 动态), 加 group 字段
 * - type 是细分类 (LLM 自由, e.g. 'coding_plan', 'free_credits', 'hackathon')
 * - group 是 UI 分桶主键 (6 固定 + other)
 */
export interface VendorCampaign {
  vendor: Vendor                          // string, 动态
  title: string
  summary: string
  audience: 'developer' | 'user'
  deadline?: string                       // ISO, undefined 表示长期
  link: string                            // 官方页面 URL
  type: string                            // 动态, LLM 决定 (e.g. 'credits' / 'coding_plan' / 'hackathon')
  group: CampaignGroup                    // UI 分桶主键
  source: 'auto' | 'manual'
  confidence: number                      // 自动抓取的置信度 0-1
  fetched_at: string                      // ISO
}