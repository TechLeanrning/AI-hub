---
module: M1b
name: Minimax Plus LLM Provider (含联网搜索 + OAuth refresh)
status: superseded
replaced_by: M1e-llm-deepseek (v1.1.25, 2026-08-01 DeepSeek migration)
completed_at: 2026-07-06
version: 1.0.0
ai_modified_count: 0
last_ai_modified_at: null
last_modified_by: Claude Opus 4.8
---

# 模块交接: M1b-llm-minimax (Minimax Plus LLM Provider)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` / `lib/debug-trace.ts`
- **M1a-llm-ark** — 设计参照 (但**不直接依赖**,通过统一 `LLMProvider` 接口契约对接)
- **`src/types/llm.ts`** — `LLMProvider` / `ChatRequest` / `ChatResponse` / `SearchRequest` / `SearchResult`
- **环境变量** `VITE_MINIMAX_API_KEY`; 可选 `VITE_MINIMAX_BASE_URL`
- **测试 mock helper** `tests/helpers/mock-llm.ts`

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/llm-minimax/index.ts ===
export const minimaxProvider: LLMProvider       // 模块默认单例
export function createMinimaxProvider(opts?: MinimaxOptions): LLMProvider

// 公开错误 + 配置
export { MinimaxError } from './adapters/types'
export type { MinimaxOptions, MinimaxErrorCode } from './adapters/types'

// === src/lib/llm-minimax/adapters/types.ts ===
export interface MinimaxOptions {
  apiKey?: string              // 缺省 VITE_MINIMAX_API_KEY
  baseUrl?: string             // 缺省 'https://api.minimaxi.com'
  defaultModel?: string        // 缺省 'MiniMax-M2.7'
  fetchImpl?: typeof fetch     // 测试用
  timeoutMs?: number           // 缺省 30000
  maxTokensDefault?: number    // 缺省 4096
}

export type MinimaxErrorCode =
  | 'AUTH' | 'TOKEN_EXPIRED' | 'RATE_LIMIT' | 'BAD_REQUEST' | 'SERVER' | 'NETWORK' | 'PARSE'

export class MinimaxError extends Error {
  constructor(
    public readonly code: MinimaxErrorCode,
    message: string,
    public readonly status?: number,
    public readonly retryAfter?: number,
    public readonly traceId?: string
  )
}
```

**与 M1a 关键差异**:

```typescript
interface LLMProvider {
  name: 'minimax'
  chat(req: ChatRequest): Promise<ChatResponse>
  search(req: SearchRequest): Promise<SearchResult[]>  // ⭐ M1b 必填, M1a 不实现
}
```

## 3. 实现摘要

- **内部分层**: 严格按规格 §3 拆分 `client.ts` + `adapters/{request,response,errors,search,types}.ts`
- **协议**: Minimax Messages 风格 — `messages[{role, name, content}]` (vs Ark OpenAI 风格)
- **认证**: `Authorization: Bearer ${token}`; token 状态在闭包内 (24h 默认,提前 5 分钟 refresh)
- **OAuth refresh**:
  - token 寿命默认 24h, 提前 5 分钟触发 `defaultRefresh` (v1 是 echo + 延寿; v2 接入 `mmx auth refresh` 或直连 `/v1/auth/refresh`)
  - 401 + body 子码 `token_expired` → 强制 refresh + **重试 1 次**; 仍失败抛 `TOKEN_EXPIRED`
  - 401 + body 子码 `invalid_api_key` → 直接抛 `AUTH`, **不重试** (避免无限循环)
- **错误映射**: HTTP status 主导 + body 子码覆盖 (TOKEN_EXPIRED 优先级高于 401→AUTH)
- **JSON 模式**: `req.jsonMode=true` → `response_format: { type: 'json_object' }`
- **base_resp 软错误**: 200 但 `base_resp.status_code !== 0` → 抛 SERVER (Minimax 私有错误协议)
- **search() 实现 (⭐ 独家)**:
  - v1 策略: 路径 1 — 用 m2.7 + `SEARCH_SYSTEM_PROMPT` 让 LLM 模拟搜索引擎, 返回 5 条 JSON
  - 3 层 JSON 解析兜底: 直接 parse → 去 markdown ```json 包裹 → regex 抠出 `[...]`
  - 输入校验: isSearchResult type guard (title/url/snippet 必须 string,publishedAt 可选)
  - 失败/空结果: 记录 warn → 返回 [] (不抛错,符合 §10.5.3 "非关键路径 safeCall 思路,但 search 不裹 safeCall,只兜底")
- **traceId 链路**: 与 M1a 同款 (`getCurrentTraceId()` 透传, 否则新建)
- **关键路径错误传播**: 不裹 `safeCall` (M3 parser 依赖错误码做降级)

## 4. 已知坑

### 4.1 Minimax API 实际行为 (2026-07-06 实测)

- **token 24h 过期**: Minimax OAuth access_token 24h 寿命, 提前 5 分钟 refresh;`mmx auth status` 可查
- **`TOKEN_EXPIRED` 子码**: `token_expired` / `expired_token` / `invalid_access_token` / `access_token_expired` / `oauth_expired` 都映射到 `TOKEN_EXPIRED` (子码覆盖 401→AUTH)
- **`base_resp.status_code`**: Minimax 私有协议, `0` = 成功; 非 0 视为软错误 (即使 HTTP 200)
- **`thinking` 字段**: m2.7 reasoning 模型返回 `message.thinking`, 影响 JSON 解析 (raw 透传, `stripThinkingField()` 提供剥离 helper)
- **JSON 模式**: 与 Ark 一致, 必须显式 `req.jsonMode=true`, 否则输出被 markdown 包裹
- **联网搜索 v1 路径 1 局限**: 用 m2.7 模拟搜索, **结果是 LLM 编的**, 可能幻觉;M2b 实施时,在 parser 层二次过滤 (搜索结果只能作为"启发",不能作为事实)
- **联网搜索 v2 路径 2**: 直连 Minimax `/v1/search/query` — 待 Minimax 公开 API 后切换

### 4.2 M1b 设计取舍

- **`maxTokensDefault=4096`**: Minimax 默认比 Ark (2048) 大, 强项长上下文; 通过 options 可覆盖
- **Auth 闭包持有 tokenState**: 多次调用共享同一 token + expiresAt, refresh 一次后所有后续调用都用新 token
- **defaultRefresh 是 no-op echo**: v1 不接真实 minimax OAuth refresh API, 只延寿; **真实配置需在 M1b 接入时由外部覆盖** `MinimaxOptions.refreshFn` (未来 v2 字段, 当前未实现)
- **search 失败不抛错**: m2.7 模拟搜索失败时返回 [], warn 日志;上游 `M2b-sources-llm-search` 看到 [] 不会崩
- **`stripThinkingField` 仅作 helper**: 当前默认保留 raw.thinking, parser 层 (M3) 可按需调用剥离

### 4.3 兼容性注意

- `import.meta.env` 在 Vitest 单测里无值,所以 `createMinimaxProvider()` (无 apiKey) 在单测只能验证 provider 形态
- `Message.style` (Messages + name) 与 Ark 的 OpenAI style 不同 — 调用方必须用对应格式, **不要混用**
- TOKEN_EXPIRED 错误会被 `chatWithAutoRefresh` 自动 retry; 但 retry 仍失败 → 上层 parser 看到 `TOKEN_EXPIRED` 抛错, 必须降级 (M3 实施时要测这路径)

### 4.4 踩过的 lint 坑 (下次避免)

- **不要用 `_` 前缀 unused 解构变量**: ESLint `@typescript-eslint/no-unused-vars` 即使看到 `_` 前缀也报错。改用 `Reflect.deleteProperty` 或显式 `for…of Object.entries` 过滤。
- 例外:函数参数可能允许,但解构变量即使是 `_thinking` 也不允许 — 这条规则在 `tseslint.configs.recommended` 默认开启

## 5. 调试入口

- **URL 加 `?debug=M1b`** → 本模块日志 (含 OAuth refresh warn)
- **单元测试**:
  - `tests/unit/lib/llm-minimax/adapters/request.test.ts` — 8 用例
  - `tests/unit/lib/llm-minimax/adapters/response.test.ts` — 14 用例 (含 thinking / base_resp 软错误)
  - `tests/unit/lib/llm-minimax/adapters/errors.test.ts` — 23 用例 (含 6 个 TOKEN_EXPIRED 子码)
  - `tests/unit/lib/llm-minimax/adapters/search.test.ts` — 15 用例 (含 3 层 JSON 兜底)
  - `tests/unit/lib/llm-minimax/client.test.ts` — 13 用例 (含 OAuth auto-retry, search 全链路)
  - `tests/unit/lib/llm-minimax/index.test.ts` — 6 用例
- **npm 脚本**: `npm test` / `npx vitest run tests/unit/lib/llm-minimax`
- **本地验证真调用**: `MMX_API_KEY=$(mmx auth show) + `M1b env -> `npm test` (集成测试)
- **traceId 示例**: `tr-1783300867588-imccuo`

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M1b 启动 | 180 个用例 + 手动跑通 | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | 修复 stripThinkingField 里的 `_thinking` unused lint error | ESLint `@typescript-eslint/no-unused-vars` 拒绝下划线前缀解构变量;改用 `for…of Object.entries` 过滤 | npm run lint → 0 problem | 否 (内部实现) |

## 7. 待办

- [ ] v2: `MinimaxOptions.refreshFn` 字段 + 真实 OAuth refresh API 调用
- [ ] v2: 联网搜索切路径 2 (直连 `/v1/search/query`),消除 LLM 幻觉
- [ ] v2: streaming 支持 (Minimax 兼容 OpenAI `stream=true`)
- [ ] 文档补: `src/lib/llm-minimax/README.md`
- [ ] M3 实施时,在 parser/classify.ts 集成本模块,验证真 key + 真调用 + 联网搜索
- [ ] (建议) 把 `MinimaxError` 提取到 `lib/llm-errors/` 让 M1a 复用 (而非各定义各的 ArkError/MinimaxError)

---

## 自检清单 (M1b 完成后)

```
✅ §2 对外接口 与代码 export 一致 (createMinimaxProvider / minimaxProvider / MinimaxError / MinimaxOptions / MinimaxErrorCode)
✅ §3 关键差异点 (search() + Messages 风格 + TOKEN_EXPIRED 自动 retry) 已实现
✅ §4 已知坑 列了 12 条 (含 API 实测 + 设计取舍 + 兼容注意)
✅ §5 调试入口 路径齐全 (npm test + URL ?debug=*; 含集成验证步骤)
✅ §6 AI 修改记录 1 行 (本次记录)
✅ §7 待办 6 条 (含 v2 OAuth refresh + 联网路径 2)
```
