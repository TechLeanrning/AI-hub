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
import { arkProvider } from './llm-ark'
import { minimaxProvider } from './llm-minimax'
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
 * PRD v1.4 §7.1 双源均衡路由表
 * - summary / code / search 走 Minimax (量大 + 联网)
 * - score 走 Ark (质高, 单次短 prompt, Ark 可用)
 * - weekly 走 Minimax (周报 prompt 长 + 需联网搜索补 context, Ark 浏览器 ArkCli 不可用)
 * - fallback 走 Ark auto (智能调度兜底)
 *
 * ⚠️ 这是路由策略的"宪法", 改这里之前必须走 PRD §10.11 接口变更协议
 * v1.1.1 改: weekly ark → minimax (2026-07-13, §10.11 记录见 handoff)
 *   原因: Ark 走 runArkCli, 浏览器环境不可用 (fixture 兜底不满足周报 prompt 长度)
 *   缓解: 配套 generateWeekly 加 search step, Minimax search + chat 都能用
 */
const ROUTE_TABLE: Record<LLMTask, RouteDecision> = {
  summary:  { provider: 'minimax', model: 'MiniMax-M3',         reasoning: '量大, 迁到 Minimax' },
  score:    { provider: 'ark',     model: 'glm-5.2', reasoning: '质高, 留火山方舟' },
  weekly:   { provider: 'minimax', model: 'MiniMax-M3',         reasoning: '周报 + 联网, ArkCli 浏览器不可用, 走 Minimax' },
  code:     { provider: 'minimax', model: 'MiniMax-M3',         reasoning: '代码解析, 迁到 Minimax' },
  search:   { provider: 'minimax', model: 'MiniMax-M3',         reasoning: '联网搜索, 只能用 Minimax' },
  fallback: { provider: 'ark',     model: 'auto',                 reasoning: '智能调度兜底' },
  // v1.1.2 扩: ranking/campaigns/pricing 走 minimax (类似 weekly: 长输出 + 联网)
  ranking:  { provider: 'minimax', model: 'MiniMax-M3',         reasoning: 'v1.1.2 ranking LLM 推断, 长输出走 minimax' },
  campaigns:{ provider: 'minimax', model: 'MiniMax-M3',         reasoning: 'v1.1.2 campaigns LLM 联网抓, 走 minimax' },
  pricing:  { provider: 'minimax', model: 'MiniMax-M3',         reasoning: 'v1.1.2 pricing LLM 联网抓, 走 minimax' },
  // v2 (2026-07-21, proposal 2026-07-21-intelligence-pipeline-v2.md §2.4.2) 扩:
  //   entity_extract / event_rank 走 chat 路由, embedding 走独立 embedTexts() 函数
  //   - entity_extract: 抽 entity (model/vendor/action/date), 量大走 Minimax
  //   - event_rank: 事件评估 (类似 score, 但输入是 EventCandidate), 走 Minimax (Ark 20k/月配额会超 7.75x, 见 proposal §6)
  //   - embedding: Minimax embe-1 (768-dim), 实际调用走 llm-embedding.ts embedTexts(),
  //     此 entry 仅用于 ROUTE_TABLE_PUBLIC 完整性 + DebugPanel 展示
  entity_extract: { provider: 'minimax', model: 'MiniMax-M3', reasoning: 'v2 抽 entity, 量大走 Minimax' },
  event_rank:     { provider: 'minimax', model: 'MiniMax-M3', reasoning: 'v2 事件评估, Ark 配额会超 7.75x, 走 Minimax' },
  embedding:      { provider: 'minimax', model: 'embe-1',      reasoning: 'v2 embedding, 实际走 embedTexts(), 此 entry 仅用于调试 UI' }
}

/** 暴露给测试 + 调试 UI 的路由表 (不可变快照) */
export const ROUTE_TABLE_PUBLIC: Readonly<Record<LLMTask, RouteDecision>> = Object.freeze(
  Object.fromEntries(Object.entries(ROUTE_TABLE).map(([k, v]) => [k, { ...v }])) as Record<LLMTask, RouteDecision>
)

/** Provider 名 → 单例 provider 的查找表 */
const DEFAULT_PROVIDERS: Readonly<Record<ProviderName, () => LLMProvider>> = Object.freeze({
  ark: () => arkProvider,
  minimax: () => minimaxProvider
})

const log = createLogger('M1c')

/**
 * 给定 task + opts, 返回路由决策
 * - opts.forceProvider + opts.forceModel 同时给出 → 用强制值
 * - 只给 forceProvider / 只给 forceModel → 仍走 ROUTE_TABLE (见 §6 已知坑)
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
 * - chat(task, req) → 自动选 provider + model, 调用
 * - search(req)     → 强制走 Minimax (取 ROUTE_TABLE.search, 单一真相源)
 * - getUsageStats() → 本地计数 (调试用, 不做限流)
 */
export class UnifiedLLM {
  private readonly stats = { ark: 0, minimax: 0 }

  constructor(
    private readonly ark?: LLMProvider,
    private readonly minimax?: LLMProvider
  ) {}

  /** 内部: 优先用注入, 否则取单例 */
  private resolveProvider(name: ProviderName): LLMProvider {
    if (name === 'ark' && this.ark) return this.ark
    if (name === 'minimax' && this.minimax) return this.minimax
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
      throw new Error(`Provider '${provider.name}' does not support search (M1b implements search)`)
    }
    this.stats[decision.provider]++
    log.info(`search via ${decision.provider}:${decision.model}`, {
      traceId: getCurrentTraceId(),
      fn: 'search',
      meta: { query: req.query, maxResults: req.maxResults }
    })
    return provider.search(req)
  }

  getUsageStats(): { ark: number; minimax: number } {
    return { ...this.stats }
  }
}

/** 模块默认单例 (上层 M1d/client.ts 直接 import) */
export const llm = new UnifiedLLM()