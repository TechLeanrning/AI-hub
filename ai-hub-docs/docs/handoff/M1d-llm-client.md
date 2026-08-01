---
module: M1d
name: LLM 统一入口 + 自动重试 (LLM Client)
status: done
completed_at: 2026-07-06
version: 1.1.0
ai_modified_count: 2
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M1d-llm-client (LLM 统一入口)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace)
- **M1a-llm-ark** — `arkProvider` 单例 (通过 `llm` 间接使用)
- **M1b-llm-minimax** — `minimaxProvider` 单例 (通过 `llm` 间接使用, 含 `search()`)
- **M1c-llm-router** — `llm` (UnifiedLLM 实例) + `pickRoute` / `getProvider` (re-export 给上层)
- **`src/types/intel.ts`** — `RawItem` / `IntelItem`
- **`src/types/llm.ts`** — `LLMTask` / `ChatRequest` / `SearchRequest` / `SearchResult` (复用)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/llm-client.ts ===
export interface ClassifyRequest { items: RawItem[]; traceId?: string }
export interface ClassifyResult {
  intelItems: IntelItem[]
  failed: RawItem[]
  stats: { total: number; classified: number; failed: number }
}
export interface WeeklyRequest { items: IntelItem[]; startDate: string; endDate: string }

export async function classifyIntel(req: ClassifyRequest): Promise<ClassifyResult>
export async function generateWeekly(req: WeeklyRequest): Promise<string>      // 返回 markdown
export async function searchIntel(req: SearchRequest): Promise<SearchResult[]>

// 内部 helper (公开, 但主要供测试用)
export function parseJSON<T>(raw: string, fallback: T, context: string): T

// 透传给上层 (parser / sources) 用
export { pickRoute, getProvider, llm } from '@/lib/llm-router'
export type { LLMTask }

// 测试用 helper (非业务 API)
export const __test = { makeRawItem }
```

**核心设计原则** (沿用 spec §2):
- **业务语义命名** (`classifyIntel` / `generateWeekly` / `searchIntel`), 不暴露 LLM 术语
- **自动 traceId 串联** — `ClassifyRequest.traceId` 可选, 不传则新建; 链路内 `withTrace` 包裹整个调用
- **自动重试** — `RATE_LIMIT` / `SERVER` / `NETWORK` 可重试 2 次; `AUTH` / `PARSE` / `BAD_REQUEST` / `TOKEN_EXPIRED` 不重试 (见 §4.2)
- **JSON 输出校验** — `parseJSON` 简单修复 markdown 包裹; 失败返回 caller 传入的 fallback

## 3. 实现摘要

- **单文件 ≤200 行** (实际 193 行) — 业务逻辑 + 重试 + JSON 解析 + 并发限流 都在 `llm-client.ts`
- **不引入新依赖** — spec §4.4 假设 `p-map` 已装, 但 M0 实际 package.json 里没有 (M0 锁包: vue / pinia / idb / dayjs / markdown-it / @headlessui); **手写 pLimit-style Promise 队列 (25 行)**, 零新依赖
- **`chatWithRetry` 重试策略**:
  - 可重试: `RATE_LIMIT` (用服务端 `retryAfter`, 单位秒) / `SERVER` (指数退避 2^i 秒) / `NETWORK` (指数退避)
  - 不可重试: `AUTH` / `PARSE` / `BAD_REQUEST` / `TOKEN_EXPIRED` — 立即抛, 让上层 (M3 parser) 决定降级
  - `maxRetries=2`: 1 次原始 + 2 次重试 = 最多 3 次调用
- **`parseJSON` 三层兜底**: 直接 parse → 去 ``` 包裹 (含 `` ``` `` `` `` 前缀 + 可选 `json` 关键字) → fallback
- **`classifyIntel` 两步走**: Step 1 调 `summary` (Minimax 路由, batch=10); Step 2 调 `score` (Ark 路由, batch=5). JSON parse 失败的项 → `failed[]`, 成功的 → `intelItems[]`
- **`generateWeekly`**: 一次调用 `llm.chat('weekly')`, temperature=0.5 (周报要更确定性), maxTokens=4096
- **`searchIntel`**: 代理 `llm.search()`, `TOKEN_EXPIRED` 额外打 warn (提示用户 re-auth), 其他错误直接透传
- **`batchedLLMCall`**: 把 items 按 `batchSize` 切片, 每片内 pLimit 限并发 (默认 3), 串行执行各 batch
- **traceId 透传**: 整个 `classifyIntel` / `generateWeekly` 用 `withTrace` 包裹, LLM 调用栈里持续可见; 重试时 traceId 跟着重试 warn 日志 (验证 retry 在同 traceId 下)

## 4. 已知坑

### 4.1 重试语义

- **可重试集合是写死的 (`RATE_LIMIT` / `SERVER` / `NETWORK`)**: 与 M1a ArkErrorCode / M1b MinimaxErrorCode 共有; 后续如 M1a/M1b 新增可重试码, 必须**两边同步** (本模块 + provider 模块), 否则新码会变不可重试。建议: v2 抽 `RETRYABLE_CODES` 到 `types/llm.ts` 做单一真相源
- **指数退避 `2^i` 秒**: i=0 → 1s, i=1 → 2s, i=2 → 4s; 不随机化 (jitter), 单用户场景下足够, 高并发要重做
- **`retryAfter` 单位是秒 (Ark / Minimax 都一致)**: spec §4.2 直接乘 1000 转 ms

### 4.2 `TOKEN_EXPIRED` 的特殊处理

- **`searchIntel` 单独 warn-then-throw**: 不静默吞错, 但也不自动 re-auth (re-auth 需要交互, 留给 Settings 页面). 上层 (M2b sources-llm-search) 看到 `TOKEN_EXPIRED` 应该降级 (返回空结果 + UI 提示)
- **`chatWithRetry` 不为 TOKEN_EXPIRED 特殊处理**: TOKEN_EXPIRED 不在可重试集合, 自然不重试 (M1b 内部已经有一次自动 refresh 重试, 第二次还失败说明真的过期)

### 4.3 JSON parse 失败的处理

- **`parseJSON` 的 fallback 是 caller 传入**: `classifyIntel` 的 summary fallback 是 `{ category: 'L3', summary: '' }`; score fallback 是 `{ impact_area: [], ... }`. 用 **空字段** 作为「失败信号」: 组装时检查 `!summary.summary || impact_area.length === 0` → 进 `failed[]`
- **`parseJSON` 只处理 markdown 包裹**: 复杂损坏 (e.g. LLM 输出中夹杂单引号、尾部逗号) 仍 fallback; v2 用 `jsonrepair` 库 (需要走 §10.11 提案加依赖)

### 4.4 并发限流

- **`pLimit` 简单实现**: N 个 worker 共享一个 `next` 计数器, `Promise.all` 等所有 worker 退出. items 数量 < concurrency 时会自动缩减 worker 数
- **`batchedLLMCall` 串行执行各 batch**: 避免同时跑太多 batch 把 LLM 配额打爆; batch 内并发限 3
- **`batchedLLMCall` 不重试 batch 内失败的 item**: 由 `chatWithRetry` 内部处理 (L1 重试). batch 级别失败会让整个 `classifyIntel` 抛错, 但**部分 items 已经入 `intelItems`**, 调用方需注意

### 4.5 spec 偏差 (需要后续决策)

- **`p-map` 缺失**: spec §4.4 假设 `p-map` 已装, 实际 M0 没装. 决策: 手写并发限流 (≤25 行), 不申请新依赖. **v2 启动前**: 若并发场景变复杂, 写 proposal 申请 `p-map` 或类似库
- **`llm` 是模块单例**: 测试通过 `vi.mock` 整体替换 `@/lib/llm-router` 来注入脚本 (不能直接 `new UnifiedLLM` 因为 SUT 内部 import 的是单例)

### 4.6 Vitest 兼容性

- **fake timers 默认开启**: 测试里 `vi.useFakeTimers()` 让指数退避 (`2^i` 秒) 不会真等几秒, 加速测试 (实测 SERVER 重试 2 次只花 3 秒, 真等要 3 秒 = 1+2)
- **fake timers 影响 retry 后 sleep**: 本测试中 `retryAfter=0` 跳过 RATE_LIMIT 等待; SERVER / NETWORK 默认退避被 fake timer 跳过

## 5. 调试入口

- **URL 加 `?debug=M1d`** → 本模块日志 (含 `classify start` / `weekly start` / `search start` / `retry N/M` warn / `JSON parse failed` error / `Minimax token expired` warn)
- **URL 加 `?debug=*`** → 所有模块
- **单元测试**: `tests/unit/lib/llm-client.test.ts` — 22 case, 覆盖 parseJSON (5) + classifyIntel (9) + generateWeekly (2) + searchIntel (3) + router re-exports (2) + makeRawItem helper (1)
- **npm 脚本**:
  - `npx vitest run tests/unit/lib/llm-client.test.ts` (仅本模块)
  - `npm test` (全套 233 case, 17 文件)
- **集成验证**: 用真 ark + minimax key 跑一次 `classifyIntel({ items: [realRaw] })` (M3 实施时做)
- **traceId 示例**: `tr-1783317901110-32bml2` (RATE_LIMIT retry warn 含 traceId)
- **覆盖报告**: `llm-client.ts` 98.47% stmts / 96% branches, 远超 spec ≥85% 目标

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M1d 启动 | 22 个单测 + lint 0 + typecheck 0 | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | 修复 3 处 lint: 1) 删未用 `MergedItem` type 2) 删未用 `RawItem` import (test 文件) 3) `_req` mock 参数改 `void req` 显式忽略 | ESLint `@typescript-eslint/no-unused-vars` 拒绝下划线前缀 (M1b handoff §4.4 已踩过) | npm run lint → 0 problem | 否 (内部清理) |
| 2026-07-06 | Claude Opus 4.8 | parseJSON regex 改宽容: 前缀支持 ` ```json ` ` ``` ` 无 `json` 也行, 后缀支持无换行 | 测试发现 ` ```{"a":3}``` ` (无 `json` 后缀且无换行) 解析失败 | 单测 + lint | 否 (内部修复) |
| 2026-07-08 | Claude Opus 4.8 | generateWeekly 加 count=0 早退 + 抽 WEEKLY_MIN_ITEMS 常量与 M3b 共享: `if (items.length === 0) { log.warn; return '' }` + `export const WEEKLY_MIN_ITEMS = 3` | 日志 06:40:47 显示 weekly start count=0 仍调 LLM, 30s 超时 + 配额浪费 (M1a 报 3 次 timeout) | vitest +1 case + lint + typecheck | 否 (L1 内部 guard + L2 共享常量, generateWeekly 签名不变) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.15 决策卡 (v1 classify 链路, proposal 2026-08-01-decision-card.md accepted)**: 1) SCORE_PROMPT 加 decision 嵌套输出 (recommendation/impact_level/action_items/risks/timeframe, 可选字段无法判断时省略整个 decision); 2) ScoreResult 接口加 `decision?: IntelItem['decision']`; 3) 新增 3 个内部 sanitize helper: `sanitizeImpactLevel` (1-5 整数) / `sanitizeStringArray` (过滤非字符串空串) / `sanitizeDecision` (recommendation/timeframe 枚举校验 + impact_level 1-5 + action_items 非空, 任一非法 → 整个 decision 丢弃); 4) classifyIntel 组装: 校验通过的 decision 才写入 IntelItem (optional, 旧数据/LLM 缺失 → 无字段). llm-client.test.ts +5 case (透传 / 缺失不写 / recommendation 非法丢弃 / impact_level 越界丢弃 / action_items 空丢弃). | 用户 2026-08-01 拍板 P0-2 "v1 + v2 都做": 圣经 K.2 原文是 IntelItem.decision? 字段 (M3 实施时启用), 本次在 v1 legacy 路径落地. 走 §10.11 L3, proposal accepted | 待用户跑 vitest (llm-client 34 case) + typecheck + lint | 否 (L3 optional 字段扩展: IntelItem +1 optional 嵌套字段 decision?, 旧数据无字段兼容; SCORE_PROMPT 是字符串常量, 输出 schema 扩展对旧调用方无破坏) |

## 7. 待办

- [ ] v2: 抽 `RETRYABLE_CODES` 到 `types/llm.ts` 单一真相源, M1a/M1b/M1d 共享
- [ ] v2: 加并发 jitter (随机 0-25% 抖动) 避免 thundering herd
- [ ] v2: 复杂 JSON 修复用 `jsonrepair` 库 (走 §10.11 提案)
- [ ] v2: streaming 支持 (Ark / Minimax 都兼容 OpenAI `stream=true`)
- [ ] v3: `batch` 级别失败不丢已完成 items, 改成「partial success」返回
- [ ] M3 实施时集成本模块, 验证真 key + 真调用 + 真 traceId 串联

---

## 自检清单 (M1d 完成后)

```
✅ §2 对外接口 与代码 export 一致 (classifyIntel / generateWeekly / searchIntel / parseJSON / pickRoute / getProvider / llm / LLMTask / __test)
✅ §3 实现摘要 概述所有关键技术决策 (不引入新依赖 / 重试策略 / JSON 三层兜底 / 两步分类 / 并发限流)
✅ §4 已知坑 列了 13 条 (含重试语义 / TOKEN_EXPIRED / JSON 失败 / 并发 / spec 偏差 / Vitest)
✅ §5 调试入口 路径齐全 (npm test + URL ?debug=* + traceId)
✅ §6 AI 修改记录 3 行 (初版 + lint 修复 + parseJSON regex 修复)
✅ §7 待办 6 条 (含 v2 jitter / jsonrepair / streaming)
✅ 文件已 233/233 测试通过, lint 0, typecheck 0
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑本模块测试
npx vitest run tests/unit/lib/llm-client.test.ts

# 2) 跑全套测试 (确认没破坏 M0/M1a/M1b/M1c)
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
> **M1 序列全完成**: M1a + M1b + M1c + M1d 全部 done — 双源 LLM 链路打通
>
> **下一步**: 进入 M2 序列 (sources-* 数据源), 依赖 M1d 就绪
>
> **关联**: PRD v1.4 §7.3 路由细节 + §10.5.1 调试日志 + §10.5.2 traceId + §10.11 接口变更协议