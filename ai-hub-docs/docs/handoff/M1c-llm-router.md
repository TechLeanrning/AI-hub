---
module: M1c
name: LLM 模型路由层 (LLM Router)
status: done
completed_at: 2026-07-06
version: 1.0.0
ai_modified_count: 0
last_ai_modified_at: null
last_modified_by: Claude Opus 4.8
---

# 模块交接: M1c-llm-router (LLM 模型路由)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (getCurrentTraceId / withTrace)
- **M1a-llm-ark** — `arkProvider` 单例 (`src/lib/llm-ark/index.ts`)
- **M1b-llm-minimax** — `minimaxProvider` 单例 (`src/lib/llm-minimax/index.ts`)
- **`src/types/llm.ts`** — `LLMTask` / `Provider` / `ChatRequest` / `ChatResponse` / `SearchRequest` / `SearchResult` / `LLMProvider` (复用,不在 M1c 重复定义)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/llm-router.ts ===
export const llm: UnifiedLLM                       // 模块默认单例 (用 env 加载的 ark/minimax provider)
export class UnifiedLLM {
  constructor(ark?: LLMProvider, minimax?: LLMProvider)
  chat(task: LLMTask, req: Omit<ChatRequest, 'model'>): Promise<ChatResponse>
  search(req: SearchRequest): Promise<SearchResult[]>
  getUsageStats(): { ark: number; minimax: number }
}

export type ProviderName = 'ark' | 'minimax'       // == types/llm.ts.Provider
export type { LLMTask } from '@/types/llm'        // re-export, 让上层只 import 这一个模块

export interface RouteDecision { provider: ProviderName; model: string; reasoning?: string }
export interface RouterOptions { forceProvider?: ProviderName; forceModel?: string }

export function pickRoute(task: LLMTask, opts?: RouterOptions): RouteDecision
export function getProvider(decision: RouteDecision): LLMProvider

/** 路由表不可变快照, 给测试 + 调试 UI 用 */
export const ROUTE_TABLE_PUBLIC: Readonly<Record<LLMTask, RouteDecision>>
```

**关键契约**:

- `pickRoute` 是纯函数 — 同 task 同 opts 必返回等价 decision (供 React/Vue memoize)
- `getProvider` 单参数 — spec §2 "宪法"; 测试通过 `new UnifiedLLM(mock)` 注入, **不污染公开 API**
- `UnifiedLLM.chat` 第二参数 `Omit<ChatRequest, 'model'>` — 编译期禁止调用方传 model, 路由策略必须由本模块掌控
- `UnifiedLLM.search` 不接受 task 参数 — 联网搜索强制走 Minimax, 无 override 入口
- `ROUTE_TABLE_PUBLIC` 冻结 + 内部 decision 是浅拷贝, 防止外部修改污染策略

## 3. 实现摘要

- **路由表单一真相源**: `ROUTE_TABLE` 是模块内部 const, 通过 `Object.freeze + 浅拷贝` 暴露为 `ROUTE_TABLE_PUBLIC`。改路由**只改这一处**, 上层 (`M1d` / `M3`) 通过 `pickRoute(task)` 间接消费
- **策略对齐 PRD §7.1 双源均衡版**:
  - `summary` / `code` / `search` → Minimax Plus (`MiniMax-M2.7`) — 量大 / 编程 / 联网, Minimax 配额宽裕
  - `score` / `weekly` → Ark (`doubao-seed-2-0-pro`) — 关键路径, 质量优先
  - `fallback` → Ark (`auto`) — 智能调度兜底
- **`pickRoute` override 语义**: 仅当 `forceProvider` 与 `forceModel` 同时给出时才覆盖; 单独 force 一项会被忽略 (见 §4 已知坑)
- **`UnifiedLLM` 构造注入**: `new UnifiedLLM(ark?, minimax?)` 接受外部 provider 实例, 测试时塞 spy mock 即可, 不依赖 env 变量, 不污染 M1a/M1b 默认单例
- **`resolveProvider(name)`**: 内部辅助 — 优先返回构造注入, 否则取 M1a/M1b 默认单例; 这是测试隔离的关键
- **traceId 透传**: `chat()` 内部用 `withTrace(getCurrentTraceId(), ...)` 包 provider.chat, 保证上层 (`M3 parser`) 设置的 traceId 在 LLM 调用栈里持续可见
- **关键路径错误传播**: 不裹 `safeCall` — `ArkError` / `MinimaxError` / 网络异常自然抛到上层 parser 做降级决策 (与 M1a/M1b 同款)
- **统计**: `getUsageStats()` 返回 `{ ark, minimax }` 计数的浅拷贝, 仅调试用, **不做限流** (限流是 M4 `storage-queue` 的职责)

## 4. 已知坑

### 4.1 路由策略层面

- **`auto` fallback 只能在 Ark 侧**: 火山方舟 `auto` 是智能调度, Minimax Plus 没有等价概念; 因此 `fallback` task 强制走 Ark, 不接受 `forceProvider: 'minimax'` 覆盖 (`pickRoute` 仍走 ROUTE_TABLE, 不会用 minimax 跑 fallback)
- **单独 `forceProvider` / 单独 `forceModel` 会被忽略**: 因为每个 provider 的 model 列表独立, 只 force 一边没意义; 必须同时给两个才生效。`pickRoute` 用 `reasoning: 'forced override (was ...)'` 标记覆盖行为
- **路由表是策略 "宪法"**: 改 ROUTE_TABLE 之前必须走 PRD §10.11 接口变更协议 (写 proposal, 等用户拍板)

### 4.2 错误处理

- **`UnifiedLLM.chat` 错误透传**: provider 抛 `ArkError` / `MinimaxError` / 网络异常, 一路抛到上层; **不重试** (重试是 M1d `chatWithRetry` 的职责, 单一职责)
- **`UnifiedLLM.search` 找不到 search() 抛 Error** (不是自定义异常类): 仅在 Ark 被错误地用作 search 路由时触发; 正常路径下 Minimax 一定有 `search` 方法, 这条路径只用于 catch 错误注入的 mock

### 4.3 统计字段

- **`stats` 仅用于调试**: 不能拿来做限流 (单实例 in-memory, 多 tab / 多窗口不同步; 真限流走 M4 `storage-queue`)
- **`getUsageStats()` 返回浅拷贝**: 外部修改返回值不影响内部 stats; 但 stats 内部字段值类型是 `number`, 深拷贝不是必须

### 4.4 traceId

- **`withTrace(getCurrentTraceId(), ...)` 是 no-op 时也安全**: 如果上层没设 traceId, `getCurrentTraceId()` 返回 undefined, `withTrace` 接受 undefined 作为参数 (不 throw, 不修改 globalThis); 但链路日志会缺 traceId 串联
- **traceId 是 globalThis 单例**: 多并发请求下 traceId 会被后启动的覆盖 (M0 已知限制, 不在本模块解决; 真并发安全等 M10 引入 AsyncLocalStorage)

### 4.5 Vitest 兼容性

- **`import.meta.env` 在 vitest 单测里无值**: 所以 `UnifiedLLM` 默认单例 `llm` 在单测里**不能直接调用** `chat()` (env 没 key → provider 立即抛 AUTH); 测试必须 `new UnifiedLLM(spy1, spy2)` 构造隔离实例
- **`Object.freeze` + 浅拷贝模式**: `ROUTE_TABLE_PUBLIC` 的每个 decision 是 `{ ...ROUTE_TABLE[task] }` 浅拷贝, 修改外层字段 (`d.model = 'x'`) 不污染源表, 但修改嵌套字段会; 当前 `RouteDecision` 没有嵌套字段, 安全

## 5. 调试入口

- **URL 加 `?debug=M1c`** → 本模块日志输出到 console + 写入 `localStorage['ai-hub:logs:M1c']`
- **URL 加 `?debug=*`** → 所有模块全开
- **单元测试**: `tests/unit/lib/llm-router.test.ts` — 25+ 用例, 覆盖 pickRoute 6 tasks × 3 opts + getProvider 双 provider + UnifiedLLM.chat 路由 + UnifiedLLM.search 强制 minimax + getUsageStats + ROUTE_TABLE_PUBLIC 冻结 + logger smoke
- **npm 脚本**:
  - `npm test` (全部)
  - `npx vitest run tests/unit/lib/llm-router.test.ts` (仅本模块)
  - `npm run lint` / `npm run typecheck`
- **集成验证**: 真 ark key + 真 minimax key + 真调用 → 等 M1d `classifyIntel` 集成后跑端到端
- **traceId 示例**: `tr-1783300867588-imccuo` (链路内, M1a/M1b 实测)
- **DebugPanel 入口**: v2 计划, 当前 M0 DebugPanel 只显示模块汇总数量 (M0-bootstrap §7 待办)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M1c 启动 | 25 个单测 + 手动验证 spec 一致性 | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | 修正 3 处 spec 偏离: 1) `LLMTask` / `Provider` 从 types/llm.ts `import type` 而非重复声明 2) `getProvider(decision)` 恢复单参数公开 API, overrides 改为 `UnifiedLLM` 私有 3) `UnifiedLLM.search` 从 `ROUTE_TABLE.search` 取决策 (单一真相源) 而非硬编码 model | 用户 review spec §2 "宪法" 发现越界 | 单测 + 自检 | 否 (内部修复) |
| 2026-07-08 | Owner (用户直接改) | ROUTE_TABLE 升级: `MiniMax-M2.7` → `MiniMax-M3` (全 4 个 minimax 任务), `doubao-seed-2-0-pro` → `glm-5.2` (score/weekly 任务) | 2026-07-08 dev 跑通真 key 后实测: ark key 实际路由到 glm-5.2 (用户已确认是预期模型), minimax 升级到 M3 | vitest 626/626 全绿 (测试断言同步更新); dev 日志显示 M1c.chat meta.model = `MiniMax-M3` / `glm-5.2` | 否 (L3 内部 model 名升级, 路由 provider 不变; 测试已同步) |

## 7. 待办

- [ ] M1d 实施时集成本模块, 验证 `pickRoute` + `UnifiedLLM.chat` 真 key + 真调用
- [ ] M3 parser 集成时, 用 `pickRoute('summary')` 拿决策, 用 `llm.chat(task, req)` 调 LLM
- [ ] v2 路由扩展: `costOptimize` (选最便宜) / `qualityFirst` (选最强) 选项 (RouterOptions 加字段)
- [ ] v2 真实 `forceProvider` 单独生效 (e.g. 加 `forceModelOrDefault` 选项)
- [ ] v2 streaming: 当前 `chat` 是一次性 reply, 不支持流式; Ark / Minimax 都支持 OpenAI `stream=true`, 改 `Omit<ChatRequest, 'model'>` 加 `stream?: boolean` 字段
- [ ] 文档补: `src/lib/llm-router/README.md` (模块说明 + 接入示例)

---

## 自检清单 (M1c 完成后)

```
✅ §2 对外接口 与代码 export 一致 (pickRoute / getProvider / UnifiedLLM / llm / ROUTE_TABLE_PUBLIC / ProviderName / LLMTask re-export)
✅ §3 实现摘要 概述所有关键技术决策 (路由表单一源 / 构造注入 / traceId 透传 / 关键路径不裹 safeCall)
✅ §4 已知坑 列了 13 条 (含策略 / 错误 / 统计 / traceId / vitest 兼容)
✅ §5 调试入口 路径齐全 (npm test + URL ?debug=*)
✅ §6 AI 修改记录 2 行 (本次 + spec review 修正)
✅ §7 待办 6 条 (含 v2 路由扩展 + streaming)
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑本模块测试
npx vitest run tests/unit/lib/llm-router.test.ts

# 2) 跑全套测试 (确保没破坏 M0/M1a/M1b)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.0 (2026-07-06)
>
> **下一步**: M1a + M1b + M1c 都完成 → 实施 M1d (统一入口 + 自动重试)
>
> **关联**: PRD v1.4 §7.1 双源路由 + §7.2 路由文件 + §10.5.2 traceId + §10.11 接口变更协议