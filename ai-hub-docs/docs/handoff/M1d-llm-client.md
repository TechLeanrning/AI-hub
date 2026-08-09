---
module: M1d
name: LLM 统一入口 + 自动重试 (LLM Client)
status: done
completed_at: 2026-07-06
version: 1.1.1
ai_modified_count: 2
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M1d-llm-client (LLM 统一入口)

> 注意: 本文档 v1.1.47 重写 (原文件编码损坏不可读)。接口以 `src/lib/llm-client.ts` 为准。

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace)
- **M1e-llm-deepseek** — 唯一 LLM provider (v1.1.25 全切, ark/minimax 已删)
- **M1c-llm-router** — `llm` (UnifiedLLM 实例) + `pickRoute` / `getProvider` (re-export)
- **`src/types/intel.ts`** — `RawItem` / `IntelItem`
- **`src/types/llm.ts`** — `LLMTask` / `ChatRequest` / `SearchRequest` / `SearchResult`

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/llm-client.ts ===
export interface ClassifyRequest { items: RawItem[]; traceId?: string }
export interface ClassifyResult { items: ClassifyItem[] }
export interface WeeklyRequest { items: IntelItem[]; startDate: string; endDate: string }
export { pickRoute, getProvider, llm } from './llm-router'
export type { LLMTask }

export async function chatWithRetry(task: LLMTask, req: ChatRequest, traceId?: string, opts?: { maxRetries?: number }): Promise<ChatResponse>
export function parseJSON<T>(raw: string, fallback: T, context: string): T
export const SUMMARY_PROMPT / SCORE_PROMPT  // v1 classify 链路 prompt (legacy)
export async function classifyIntel(req: ClassifyRequest): Promise<ClassifyResult>
export const WEEKLY_MIN_ITEMS = 3
export async function generateWeekly(req: WeeklyRequest, opts: GenerateWeeklyOptions = {}): Promise<string>
export async function searchIntel(req: SearchRequest): Promise<SearchResult[]>
export const __test = { makeRawItem }
```

## 3. 关键实现

- **chatWithRetry**: 退避重试 (SERVER/NETWORK 2 次) — `isRetryable` 按 DeepSeekError code + retryAfter; 流式 (SSE) 不可重试
- **parseJSON**: markdown 代码块剥离 + 防御解析 (失败返 fallback, 不抛)
- **JSON 任务**: 强制 `jsonMode: true` + `reasoning:{effort:'none'}` (v1.1.30 关 thinking 提速 3 倍); 周报保留 thinking
- **classifyIntel**: batch 10/次顺序调用 (v1 classify legacy; v2 事件流走 event-cluster/event-ranker)
- **generateWeekly**: 周报生成, 大 prompt 走 timeoutMs 90000, 支持流式回调 (v1.1.43 SSE)
- **searchIntel**: 联网搜索 (v1.1.25 起 DeepSeek; v1.1.29 弃用 input-item 格式, 实际走 web-search.ts searchWeb)
- 宽松重试 (v1.1.24): 空输出时追加宽松指令重试一次, 避免直接兜底

## 4. 排查

- `?debug=M1d` 看 chat/search 日志 (model/input/output tokens)
- 测试: `npx vitest run tests/unit/lib/llm-client.test.ts tests/unit/lib/llm-router.test.ts`
- 常见: JSON 截断 (maxTokens 60000 已放宽) / thinking 散文输出 (关 thinking) / 配额超限 (走 stale cache)

## 5. AI 协作约定

| 场景 | AI 应该 | 备注 |
|---|---|---|
| 新 LLM 任务 | 走 chatWithRetry + ROUTE_TABLE | 模型统一 deepseek-v4-flash-0731 |
| JSON 输出不稳 | 关 thinking + 宽松重试 | v1.1.30 方案 C |
| 换 baseUrl/模型 | 改 DEEPSEEK_DEFAULTS + ROUTE_TABLE + prefetch.mjs | 三处同步 |
