# 模块规格: M1a-llm-ark (火山方舟 LLM Provider)

> ⛔ **已废弃 (2026-08-01, v1.1.25)**: 本模块代码已删除, 全量迁移 DeepSeek (见 `docs/proposals/2026-08-01-deepseek-migration.md`)。本文档仅作历史存档, **不可作为实施依据**。当前 LLM 唯一供应商见 `docs/module-specs/M1e-llm-deepseek.md` / `M1c-llm-router.md`。
>
> **模块**: M1a-llm-ark
> **依赖**: M0 (脚手架 + 调试基础设施)
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §7.1 §7.3 · `docs/ai-workflow.md` §3

---

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-*` 必须存在
- **types/llm.ts** — `LLMProvider` / `ChatRequest` / `ChatResponse` / `SearchRequest` / `SearchResult`
- 环境变量 `VITE_ARK_API_KEY`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/llm-ark/index.ts ===
export const arkProvider: LLMProvider
export function createArkProvider(opts?: ArkOptions): LLMProvider

// === src/lib/llm-ark/adapters/types.ts ===
export interface ArkOptions {
  apiKey?: string                          // 默认从 env 读
  baseUrl?: string                         // 默认 'https://ark.cn-beijing.volces.com/api/v3'
  defaultModel?: string                    // 默认 'auto'
  fetchImpl?: typeof fetch                 // 测试用 mock
  timeoutMs?: number                       // 默认 30000
}

export class ArkError extends Error {      // 公开错误类型
  constructor(
    public code: 'AUTH' | 'RATE_LIMIT' | 'BAD_REQUEST' | 'SERVER' | 'NETWORK' | 'PARSE',
    message: string,
    public status?: number,
    public retryAfter?: number             // 秒
  )
}
```

**核心类型继承自 types/llm.ts**:
```typescript
export interface LLMProvider {
  name: 'ark'
  chat(req: ChatRequest): Promise<ChatResponse>
  search?(req: SearchRequest): Promise<SearchResult[]>   // M1a 不实现
}
```

---

## 3. 文件结构

```
src/lib/llm-ark/
├── index.ts                  # 公开接口,导出 arkProvider + createArkProvider
├── client.ts                 # HTTP 客户端骨架 (fetch 封装 / 超时 / 重试)
└── adapters/
    ├── request.ts            # ChatRequest → Ark API 请求格式
    ├── response.ts           # Ark API 响应 → ChatResponse
    ├── errors.ts             # HTTP 状态码 + Ark 错误码 → ArkError
    └── types.ts              # ArkOptions + ArkError
```

**约束**: 每个文件 ≤ 200 行,index.ts 仅做组装。

---

## 4. 关键实现细节

### 4.1 adapters/request.ts

**输入**: `ChatRequest` (PRD §12.3)
**输出**: Ark API 请求体 (OpenAI 兼容格式)

```typescript
export function buildArkRequest(req: ChatRequest, defaultModel: string): {
  url: string
  body: object
  headers: Record<string, string>
} {
  const model = req.model || defaultModel
  return {
    url: '/chat/completions',
    body: {
      model,
      messages: [{ role: 'system', content: req.system }, ...req.messages],
      max_tokens: req.maxTokens ?? 2048,
      temperature: req.temperature ?? 0.7,
      ...(req.jsonMode && { response_format: { type: 'json_object' } })
    },
    headers: { 'Content-Type': 'application/json' }
  }
}
```

### 4.2 adapters/response.ts

**输入**: Ark API 响应 JSON
**输出**: `ChatResponse`

```typescript
export function parseArkResponse(raw: unknown, traceId?: string): ChatResponse {
  const r = raw as any
  const choice = r.choices?.[0]
  if (!choice) throw new ArkError('PARSE', 'no choices in response', undefined, undefined, traceId)
  return {
    content: choice.message?.content ?? '',
    usage: r.usage ? {
      input: r.usage.prompt_tokens ?? 0,
      output: r.usage.completion_tokens ?? 0
    } : undefined,
    raw
  }
}
```

### 4.3 adapters/errors.ts

**Ark 错误码映射**:

| HTTP | Ark error.code | 映射 ArkError.code |
|---|---|---|
| 401 | invalid_api_key / AuthenticationError | `AUTH` |
| 429 | rate_limit_exceeded / TPM exceeded | `RATE_LIMIT` (带 retryAfter) |
| 400 | invalid_request_error | `BAD_REQUEST` |
| 500-504 | server_error / InternalServerError | `SERVER` |
| 网络错误 | (无响应) | `NETWORK` |
| 200 但 JSON 异常 | — | `PARSE` |

`Retry-After` header (秒) 必须提取到 `ArkError.retryAfter`。

### 4.4 client.ts

**核心逻辑**:
- `chat(req)` → 调 `buildArkRequest` → fetch → `parseArkResponse` / `mapArkError`
- 超时:AbortController + `setTimeout(timeoutMs)`
- **不自动重试**: 让上层决定 (parser 层做)
- 所有错误用 `safeCall('M1a', 'chat', ...)` 包,失败抛 `ArkError`

### 4.5 index.ts

```typescript
import { createLogger } from '@/lib/debug-logger'
import { withTrace } from '@/lib/debug-trace'
import { createArkProvider } from './adapters/types'

const log = createLogger('M1a')

export const arkProvider: LLMProvider = createArkProvider({
  apiKey: import.meta.env.VITE_ARK_API_KEY,
  baseUrl: import.meta.env.VITE_ARK_BASE_URL ?? 'https://ark.cn-beijing.volces.com/api/v3'
})

// re-export 公开类型
export { ArkError } from './adapters/types'
export type { ArkOptions } from './adapters/types'
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `request.test.ts` | 各种 ChatRequest 组合 → 正确 Ark body |
| `response.test.ts` | 各种 Ark 响应 (含异常) → 正确 ChatResponse |
| `errors.test.ts` | 各种 HTTP 状态 + Ark 错误码 → 正确 ArkError |
| `client.test.ts` | mock fetch → 整链路测试 / 超时 / 错误传播 |
| `index.test.ts` | arkProvider 是个 LLMProvider / name === 'ark' |

**mock 模板**: 用 `tests/helpers/mock-llm.ts` (M0 已建)

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **Agent Plan 必须用 model_id** `'gpt-4'` 等开放模型名会返回 404
- **JSON 输出必须显式 `response_format: { type: 'json_object' }`** 否则被 markdown 包裹
- **token usage 不含 cache tokens** — ArkPlan 配额只算 prompt + completion
- **429 限流** `Retry-After` header 单位是**秒**(不是毫秒)
- **某些 model 状态 Unavailable** 如 glm-5-2 (2026-07-03 实测),调用前先查 `arkcli plans model-list`
- **CORS** Ark API 支持浏览器直连,但生产环境建议走后端代理 (v2)
- **`auto` 模型** 是智能调度,可用但延迟略高

---

## 7. 自检清单

```
□ src/lib/llm-ark/ 目录结构与 §3 一致
□ 所有 export 与 §2 对外接口一致 (tsc --noEmit 过)
□ 单元测试覆盖率 ≥ 85%
□ mock fetch 测试能验证: 超时 / 401 / 429(retryAfter) / 500 / JSON 异常
□ 真实调用 (本地 + 真 ark key) 至少跑通一次 classify 任务
□ ?debug=M1a 时 console 看到 [DEBUG] [M1a] 输出
□ docs/handoff/M1a-llm-ark.md 写完 (§6 至少 1 行)
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/llm-ark/` (6 个 ts 文件) |
| 测试 | `tests/unit/lib/llm-ark/*.test.ts` |
| Handoff | `docs/handoff/M1a-llm-ark.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **下一步**: M1a 实施完 + 写 handoff,才能开 M1b
>
> **关联**: PRD v1.4 §7 双供应商路由