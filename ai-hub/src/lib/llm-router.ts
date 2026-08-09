// src/lib/llm-router.ts
// M1c: LLM 模型路由层 (PRD v1.4 §7.1 §7.2, module-specs/M1c)
// 单文件策略层: 按 task 选 provider + model, UnifiedLLM 串通 chat/search
//
// 设计要点:
// - ROUTE_TABLE 是唯一真相源, 改路由只改这里
// - pickRoute / getProvider 是纯函数, 易测
// - UnifiedLLM 接受构造注入 provider, 测试可塞 mock 而不走 env
// - 模块默认单例 llm 用 arkProvider + minimaxProvider (M1a/M1b 提供)
// - LLMTask / Provider 从 types/llm.ts 复用 (避免重复声明)

import type {
  ChatRequest,
  ChatResponse,
  LLMProvider,
  SearchRequest,
  SearchResult
} from '@/types/llm'
import type { LLMTask, Provider } from '@/types/llm'
import { deepseekProvider } from './llm-deepseek'
import { createLogger } from './debug-logger'
import { getCurrentTraceId, withTrace } from './debug-trace'

/** Provider 标识 (== types/llm.ts.Provider) */
export type ProviderName = Provider

/** re-export, 让上层只引一个模块 */
export type { LLMTask } from '@/types/llm'

/** 路由决策: 选哪个 provider + 哪个 model */
export interface RouteDecision {
  provider: ProviderName
  model: string
  /** 用于 debug 日志解释为什么这么选 */
  reasoning?: string
}

/** pickRoute / UnifiedLLM.chat 的强制覆盖选项 */
export interface RouterOptions {
  forceProvider?: ProviderName
  forceModel?: string
  // 未来可扩展: costOptimize / qualityFirst
}

/**
 * PRD v1.4 §7.1 路由表
 * v2 (2026-07-21): 全切火山方舟 agent plan glm-5.2 (用户决策) — v1.1.25 废弃
 * v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md): DeepSeek 全量迁移 (R2, 用户拍板)
 *   - 所有 chat 类 task (summary/score/weekly/code/search/fallback/ranking/campaigns/pricing/entity_extract/event_rank) -> deepseek + deepseek-v4-flash
 *   - search 走 deepseekProvider.search() (Responses API 内置 web_search 工具, 替代豆包)
 *   - embedding entry 删除: DeepSeek 无 embedding API, 事件聚类降级 signature (llm-embedding.ts embedTexts 废弃)
 *   - minimax 一并弃用 (用户拍板): llm-minimax 模块 + Provider union 移除, 搜索/chat 全单源 DeepSeek
 *
 * ⚠️ 这是路由策略的"宪法", 改这里之前必须走 PRD §10.11 接口变更协议
 */
const ROUTE_TABLE: Record<LLMTask, RouteDecision> = {
  summary:        { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切 DeepSeek; v1.1.47 模型 0731' },
  score:          { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切 DeepSeek; v1.1.47 模型 0731' },
  weekly:         { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切; v1.1.47 模型 0731' },
  code:           { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切 DeepSeek; v1.1.47 模型 0731' },
  search:         { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切; v1.1.29 search 弃用 (生产挂起) — 实际搜索走 web-search.ts, 此 entry 仅保留路由完整性; v1.1.47 模型 0731' },
  fallback:       { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: '智能调度兜底; v1.1.47 模型 0731' },
  ranking:        { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切 DeepSeek; v1.1.47 模型 0731' },
  campaigns:      { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切 DeepSeek; v1.1.47 模型 0731' },
  pricing:        { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v1.1.25 全切 DeepSeek; v1.1.47 模型 0731' },
  // v2 (2026-07-21, proposal 2026-07-21-intelligence-pipeline-v2.md §2.4.2) 扩:
  //   entity_extract / event_rank 走 chat 路由 (v1.1.25: 换 deepseek; v1.1.47: 模型 0731)
  entity_extract: { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v2 抽 entity, v1.1.25 换 DeepSeek; v1.1.47 模型 0731' },
  event_rank:     { provider: 'deepseek', model: 'deepseek-v4-flash-0731', reasoning: 'v2 事件评估, v1.1.25 换 DeepSeek; v1.1.47 模型 0731' }
}

/** 暴露给测试 + 调试 UI 的路由表 (不可变快照) */
export const ROUTE_TABLE_PUBLIC: Readonly<Record<LLMTask, RouteDecision>> = Object.freeze(
  Object.fromEntries(Object.entries(ROUTE_TABLE).map(([k, v]) => [k, { ...v }])) as Record<LLMTask, RouteDecision>
)

/** Provider 名 -> 单例 provider 的查找表 (v1.1.25: 仅 DeepSeek, minimax 弃用) */
const DEFAULT_PROVIDERS: Readonly<Record<ProviderName, () => LLMProvider>> = Object.freeze({
  deepseek: () => deepseekProvider
})

const log = createLogger('M1c')

/**
 * 给定 task + opts, 返回路由决策
 * - opts.forceProvider + opts.forceModel 同时给出 -> 用强制值
 * - 只给 forceProvider / 只给 forceModel -> 仍走 ROUTE_TABLE (见 §6 已知坑)
 */
export function pickRoute(task: LLMTask, opts?: RouterOptions): RouteDecision {
  const base = ROUTE_TABLE[task]
  if (opts?.forceProvider && opts.forceModel) {
    return {
      provider: opts.forceProvider,
      model: opts.forceModel,
      reasoning: `forced override (was ${base.provider}:${base.model})`
    }
  }
  return { ...base }
}

/**
 * 根据决策取 provider 实例 (默认从 M1a/M1b 模块单例取)
 * 注意: 此函数为 spec §2 公开 API, 单参数. 测试通过构造 UnifiedLLM 注入 mock
 */
export function getProvider(decision: RouteDecision): LLMProvider {
  return DEFAULT_PROVIDERS[decision.provider]()
}

/**
 * 统一 LLM 入口 (M1d / M3 等上层用)
 * - chat(task, req) -> 自动选 provider + model, 调用
 * - search(req)     -> 强制走 ROUTE_TABLE.search (单一真相源)
 * - getUsageStats() -> 本地计数 (调试用, 不做限流)
 */
export class UnifiedLLM {
  private readonly stats = { deepseek: 0 }

  constructor(
    private readonly deepseek?: LLMProvider
  ) {}

  /** 内部: 优先用注入, 否则取单例 */
  private resolveProvider(name: ProviderName): LLMProvider {
    if (name === 'deepseek' && this.deepseek) return this.deepseek
    return DEFAULT_PROVIDERS[name]()
  }

  async chat(task: LLMTask, req: Omit<ChatRequest, 'model'>): Promise<ChatResponse> {
    const decision = pickRoute(task)
    const provider = this.resolveProvider(decision.provider)

    this.stats[decision.provider]++
    log.info(`chat via ${decision.provider}:${decision.model}`, {
      traceId: getCurrentTraceId(),
      fn: 'chat',
      meta: { task, provider: decision.provider, model: decision.model, reasoning: decision.reasoning }
    })

    return withTrace(getCurrentTraceId(), () =>
      provider.chat({ ...req, model: decision.model })
    )
  }

  async search(req: SearchRequest): Promise<SearchResult[]> {
    // 单一真相源: 联网走 ROUTE_TABLE.search
    const decision = pickRoute('search')
    const provider = this.resolveProvider(decision.provider)
    if (!provider.search) {
      throw new Error(`Provider '${provider.name}' does not support search`)
    }
    this.stats[decision.provider]++
    log.info(`search via ${decision.provider}:${decision.model}`, {
      traceId: getCurrentTraceId(),
      fn: 'search',
      meta: { query: req.query, maxResults: req.maxResults }
    })
    return provider.search(req)
  }

  getUsageStats(): { deepseek: number } {
    return { ...this.stats }
  }
}

/** 模块默认单例 (上层 M1d/client.ts 直接 import) */
export const llm = new UnifiedLLM()
