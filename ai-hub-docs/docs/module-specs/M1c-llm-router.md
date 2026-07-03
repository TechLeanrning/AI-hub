# 模块规格: M1c-llm-router (模型路由)

> **模块**: M1c-llm-router
> **依赖**: M1a (ark) + M1b (minimax) — 需要两个 provider 实例
> **预估工期**: 0.3 天
> **关联**: PRD v1.4 §7.1 §7.2

---

## 1. 输入依赖

- **M1a-llm-ark** — `import { arkProvider, createArkProvider, ArkError } from '@/lib/llm-ark'`
- **M1b-llm-minimax** — `import { minimaxProvider, ... } from '@/lib/llm-minimax'`
- **types/llm.ts** — `LLMProvider` / `LLMTask` / `ChatRequest` / `ChatResponse`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/llm-router.ts ===
export type LLMTask = 'summary' | 'score' | 'weekly' | 'code' | 'search' | 'fallback'
export type ProviderName = 'ark' | 'minimax'

export interface RouteDecision {
  provider: ProviderName
  model: string
  reasoning?: string       // 用于日志/debug
}

export interface RouterOptions {
  forceProvider?: ProviderName
  forceModel?: string
  // 可扩展: costOptimize (选最便宜的) / qualityFirst (选最强的)
}

export function pickRoute(task: LLMTask, opts?: RouterOptions): RouteDecision
export function getProvider(decision: RouteDecision): LLMProvider
export class UnifiedLLM {
  constructor(
    private ark?: LLMProvider,
    private minimax?: LLMProvider
  )
  chat(task: LLMTask, req: Omit<ChatRequest, 'model'>): Promise<ChatResponse>
  search(req: SearchRequest): Promise<SearchResult[]>           // 强制走 Minimax
  getUsageStats(): { ark: number; minimax: number }
}
```

---

## 3. 文件结构

```
src/lib/llm-router.ts    # 单文件 (≤ 200 行目标)
```

**约束**: 单文件,因为是纯策略层 + 薄包装,不复杂。

---

## 4. 关键实现细节

### 4.1 pickRoute 决策表 (PRD §7.1 v1.3 双源均衡版)

```typescript
const ROUTE_TABLE: Record<LLMTask, RouteDecision> = {
  summary: { provider: 'minimax', model: 'MiniMax-M2.7', reasoning: '量大,迁到 Minimax' },
  score:   { provider: 'ark',     model: 'doubao-seed-2-0-pro', reasoning: '质高,留火山方舟' },
  weekly:  { provider: 'ark',     model: 'doubao-seed-2-0-pro', reasoning: '质高,留火山方舟' },
  code:    { provider: 'minimax', model: 'MiniMax-M2.7', reasoning: '代码解析,迁到 Minimax' },
  search:  { provider: 'minimax', model: 'MiniMax-M2.7', reasoning: '联网搜索,只能用 Minimax' },
  fallback:{ provider: 'ark',     model: 'auto', reasoning: '智能调度兜底' }
}
```

### 4.2 getProvider

```typescript
const providers: Record<ProviderName, () => LLMProvider> = {
  ark: () => arkProvider,
  minimax: () => minimaxProvider
}

export function getProvider(decision: RouteDecision): LLMProvider {
  return providers[decision.provider]()
}
```

### 4.3 UnifiedLLM (核心)

```typescript
export class UnifiedLLM {
  private stats = { ark: 0, minimax: 0 }
  
  async chat(task: LLMTask, req: Omit<ChatRequest, 'model'>): Promise<ChatResponse> {
    const decision = pickRoute(task)
    const provider = getProvider(decision)
    
    this.stats[decision.provider]++
    log.info(`chat via ${decision.provider}:${decision.model}`, {
      task,
      provider: decision.provider,
      model: decision.model,
      reasoning: decision.reasoning
    })
    
    return withTrace(getCurrentTraceId(), () =>
      provider.chat({ ...req, model: decision.model })
    )
  }
  
  async search(req: SearchRequest): Promise<SearchResult[]> {
    const provider = getProvider({ provider: 'minimax', model: 'MiniMax-M2.7' })
    if (!provider.search) throw new Error('Minimax provider does not support search')
    this.stats.minimax++
    return provider.search(req)
  }
  
  getUsageStats() { return { ...this.stats } }
}

export const llm = new UnifiedLLM()
```

### 4.4 mock 支持 (?mock=llm)

```typescript
// 在 M1d (client.ts) 处理,M1c 本身不管
// 但 pickRoute 必须能被测试覆盖,表本身要 export 给测试用
export const ROUTE_TABLE_PUBLIC = ROUTE_TABLE
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `llm-router.test.ts` | 所有 6 个 task 的路由决策 / opts.forceProvider 覆盖 / getProvider 返回正确实例 / UnifiedLLM.chat 串通正确 provider / search 强制 minimax |

**覆盖目标**: ≥ 90% (策略层核心,必须高)

---

## 6. 已知坑

- **Provider 实例必须是单例** — 避免重复创建 HTTP client
- **forceProvider 必须配 forceModel** — 单独 force provider 没意义 (每个 provider 有自己的 model 列表)
- **`auto` fallback** 在 minimax 侧没有对应概念,只能是 ark 的 `auto`
- **统计字段** `ark / minimax` 仅用于调试,生产不要用做限流

---

## 7. 自检清单

```
□ src/lib/llm-router.ts 单文件,≤ 200 行
□ export 与 §2 对外接口完全一致
□ 单元测试覆盖 6 个 task × 3 个 opts 组合 = 18 个 case
□ ?debug=M1c 时能看到 chat routing 日志
□ docs/handoff/M1c-llm-router.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/llm-router.ts` (单文件) |
| 测试 | `tests/unit/lib/llm-router.test.ts` |
| Handoff | `docs/handoff/M1c-llm-router.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **下一步**: M1a + M1b + M1c 都完成 → 写 M1d (client 入口)
>
> **关联**: PRD v1.4 §7 双供应商路由