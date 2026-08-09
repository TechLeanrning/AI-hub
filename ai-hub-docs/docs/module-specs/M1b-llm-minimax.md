# 模块规格: M1b-llm-minimax (Minimax Plus LLM Provider)

> ⛔ **已废弃 (2026-08-01, v1.1.25)**: 本模块代码已删除 (v1.1.47 清理死代码), 全量迁移 DeepSeek (见 `docs/proposals/2026-08-01-deepseek-migration.md`)。本文档仅作历史存档, **不可作为实施依据**。当前 LLM 唯一供应商见 `docs/module-specs/M1e-llm-deepseek.md` / `M1c-llm-router.md`。
>
> **模块**: M1b-llm-minimax
> **依赖**: M0 (脚手架)
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §7.1 §8.2 §8.3 · `ai-workflow.md` §3

---

## 1. 输入依赖

- **M0-bootstrap**
- **types/llm.ts** — `LLMProvider` / `ChatRequest` / `ChatResponse` / `SearchRequest` / `SearchResult`
- 环境变量 `VITE_MINIMAX_API_KEY` + mmx CLI 路径 (后端调用) 或 OAuth 凭证

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/llm-minimax/index.ts ===
export const minimaxProvider: LLMProvider
export function createMinimaxProvider(opts?: MinimaxOptions): LLMProvider

// === src/lib/llm-minimax/adapters/types.ts ===
export interface MinimaxOptions {
  apiKey?: string                    // 默认从 env 读 (mmx CLI 后端模式可省)
  baseUrl?: string                   // 默认 'https://api.minimaxi.com'
  defaultModel?: string              // 默认 'MiniMax-M2.7'
  fetchImpl?: typeof fetch
  timeoutMs?: number                 // 默认 30000
  // v1: 不实现,留扩展位
  maxTokensDefault?: number          // 默认 4096
}

export class MinimaxError extends Error {
  constructor(
    public code: 'AUTH' | 'RATE_LIMIT' | 'BAD_REQUEST' | 'SERVER' | 'NETWORK' | 'PARSE' | 'TOKEN_EXPIRED',
    message: string,
    public status?: number,
    public retryAfter?: number
  )
}
```

**核心类型**:
```typescript
export interface LLMProvider {
  name: 'minimax'
  chat(req: ChatRequest): Promise<ChatResponse>
  search(req: SearchRequest): Promise<SearchResult[]>    // ⭐ Minimax 独有
}
```

---

## 3. 文件结构

```
src/lib/llm-minimax/
├── index.ts                  # minimaxProvider + createMinimaxProvider
├── client.ts                 # HTTP 客户端 (含 OAuth refresh 机制)
└── adapters/
    ├── request.ts            # ChatRequest → Minimax 请求
    ├── response.ts           # Minimax 响应 → ChatResponse
    ├── search.ts             # ⭐ 联网搜索实现 (m2.7 + mmx search 路径)
    ├── errors.ts             # 错误码映射
    └── types.ts              # MinimaxOptions + MinimaxError
```

---

## 4. 关键实现细节

### 4.1 adapters/request.ts

**Minimax API 格式** (Messages 风格):

```typescript
export function buildMinimaxRequest(req: ChatRequest, defaultModel: string) {
  const model = req.model || defaultModel
  return {
    url: '/v1/text/chatcompletion_v2',
    body: {
      model,
      messages: [
        { role: 'system', name: 'system', content: req.system },
        ...req.messages.map(m => ({ role: m.role, name: m.role, content: m.content }))
      ],
      max_tokens: req.maxTokens ?? 4096,
      temperature: req.temperature ?? 0.7,
      ...(req.jsonMode && { response_format: { type: 'json_object' } })
    },
    headers: { 'Content-Type': 'application/json' }
  }
}
```

### 4.2 adapters/response.ts

**Minimax 返回结构**:

```typescript
{
  "id": "...",
  "model": "MiniMax-M2.7",
  "choices": [{
    "message": { "role": "assistant", "content": "..." },
    "finish_reason": "stop"
  }],
  "usage": { "input_tokens": 100, "output_tokens": 50 }
}
```

注意: Minimax 的 `content` 在 `choices[].message.content`,但**可能包含 `thinking` 字段**(reasoning 模型)。AI 解析时要 strip。

### 4.3 adapters/search.ts (⭐ 独家)

**双路径实现**:

```
路径 1 (v1 推荐): mmx CLI 后端调用
  ↓ minimax.search(query) → POST /v1/text/chatcompletion_v2 with m2.7 + prompt template
  
路径 2 (v2): 直连 Minimax 搜索 API
  ↓ minimax.search(query) → POST /v1/search/query
```

**v1 实现**: 用路径 1 — 让 m2.7 知道"你需要基于以下搜索结果回答"。

```typescript
export async function searchWithMinimax(
  query: string,
  opts: MinimaxOptions,
  log: Logger
): Promise<SearchResult[]> {
  // 用 m2.7 让它返回结构化 JSON 列表
  const systemPrompt = `你是搜索引擎助手。用户会问问题,你需要返回 5 个相关结果的 JSON 数组。
  字段: title / url / snippet / publishedAt (ISO 可选)
  只返回 JSON,不要 markdown。`
  
  const response = await chatWithMinimax({
    model: 'MiniMax-M2.7',
    system: systemPrompt,
    messages: [{ role: 'user', content: query }],
    jsonMode: true,
    maxTokens: 2048
  }, opts)
  
  try {
    const items = JSON.parse(response.content)
    return Array.isArray(items) ? items : []
  } catch {
    log.warn('search response not JSON', { query, raw: response.content.slice(0, 200) })
    return []
  }
}
```

**重要**: mmx CLI 的 token 24h 过期,需在 client.ts 处理 refresh 逻辑 (M1b 范围内)。

### 4.4 client.ts (⭐ 含 OAuth refresh)

```typescript
export function createMinimaxClient(opts: MinimaxOptions) {
  let accessToken = opts.apiKey
  let expiresAt = Date.now() + 24 * 60 * 60 * 1000  // 假设 24h 有效
  
  async function ensureAuth(): Promise<string> {
    if (!accessToken || Date.now() > expiresAt - 5 * 60 * 1000) {
      // 提前 5 分钟 refresh
      const refreshed = await refreshToken(opts)
      accessToken = refreshed.token
      expiresAt = refreshed.expiresAt
    }
    return accessToken
  }
  
  // ...
}
```

**refresh 机制**: Minimax OAuth refresh_token 调用 (v1: 可用 `mmx auth refresh` 后端调用)

### 4.5 index.ts

```typescript
const log = createLogger('M1b')

export const minimaxProvider: LLMProvider = createMinimaxProvider({
  apiKey: import.meta.env.VITE_MINIMAX_API_KEY,
  baseUrl: import.meta.env.VITE_MINIMAX_BASE_URL ?? 'https://api.minimaxi.com'
})

export { MinimaxError }
export type { MinimaxOptions }
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `request.test.ts` | ChatRequest → 正确 Minimax body |
| `response.test.ts` | Minimax 响应 (含 thinking 字段) → 干净 ChatResponse |
| `errors.test.ts` | HTTP 状态码 + Minimax 错误码 → MinimaxError |
| `search.test.ts` | 模拟 m2.7 返回 JSON → SearchResult[] / JSON 解析失败兜底 |
| `client.test.ts` | OAuth refresh 触发时机 / 超时 |
| `index.test.ts` | minimaxProvider.name === 'minimax' |

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **token 24h 过期** 必须提前 refresh (client.ts 处理)
- **m2.7 含 thinking 字段** reason 模型会带思考过程,JSON 解析时可能被包裹
- **JSON 输出 markdown 包裹** 与 Ark 类似,需显式 `response_format`
- **`mmx search` 后端调用** v1 阶段调 CLI,v2 改直连 (省去 CLI 依赖)
- **token 用完报错** Minimax 返回 `{"type": "error", "error": {"code": "token_expired"}}`
- **搜索结果是 m2.7 编的** 不是真的搜索,LLM 幻觉风险,需在 parser 层二次过滤

---

## 7. 自检清单

```
□ src/lib/llm-minimax/ 目录结构与 §3 一致
□ export 与 §2 对外接口一致 (tsc 过)
□ 单元测试覆盖率 ≥ 85%
□ mock fetch + mock refresh 测试
□ ?debug=M1b 时 console 看到 OAuth refresh 日志
□ docs/handoff/M1b-llm-minimax.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/llm-minimax/` (7 个 ts 文件) |
| 测试 | `tests/unit/lib/llm-minimax/*.test.ts` |
| Handoff | `docs/handoff/M1b-llm-minimax.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **重要**: M1a + M1b 都完成后,才能开 M1c (router 依赖两者)
>
> **关联**: PRD v1.4 §7 双供应商路由、§8 双路径采集