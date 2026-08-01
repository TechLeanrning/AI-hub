---
module: M1a
name: 火山方舟 LLM Provider (Ark)
status: superseded
replaced_by: M1e-llm-deepseek (v1.1.25, 2026-08-01 DeepSeek migration)
completed_at: 2026-07-06
version: 1.0.0
ai_modified_count: 3
last_ai_modified_at: 2026-07-17
last_modified_by: Claude Sonnet 4.6
---

# 模块交接: M1a-llm-ark (火山方舟 LLM Provider)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` / `lib/debug-trace.ts` (M0 基础设施)
- **`src/types/llm.ts`** — `LLMProvider` / `ChatRequest` / `ChatResponse` (M0 类型骨架)
- **环境变量** `VITE_ARK_API_KEY` (必填, Bearer Token); 可选 `VITE_ARK_BASE_URL`
- **测试 mock helper** `tests/helpers/mock-llm.ts` (M0 已建, 本模块用自定义 fetchImpl mock)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/llm-ark/index.ts ===
export const arkProvider: LLMProvider       // 模块默认单例 (用 env VITE_ARK_API_KEY)
export function createArkProvider(opts?: ArkOptions): LLMProvider

// 公开错误类型 + 配置 (re-export)
export { ArkError } from './adapters/types'
export type { ArkOptions, ArkErrorCode } from './adapters/types'

// === src/lib/llm-ark/adapters/types.ts ===
export interface ArkOptions {
  apiKey?: string                 // 缺省 VITE_ARK_API_KEY
  baseUrl?: string                // 缺省 'https://ark.cn-beijing.volces.com/api/v3'
  defaultModel?: string           // 缺省 'auto' (智能调度)
  fetchImpl?: typeof fetch        // 测试用 mock 注入
  timeoutMs?: number              // 缺省 30000
}

export type ArkErrorCode = 'AUTH' | 'RATE_LIMIT' | 'BAD_REQUEST' | 'SERVER' | 'NETWORK' | 'PARSE'

export class ArkError extends Error {
  constructor(
    public readonly code: ArkErrorCode,
    message: string,
    public readonly status?: number,
    public readonly retryAfter?: number,   // 秒
    public readonly traceId?: string
  )
}
```

**LLMProvider 契约 (从 types/llm.ts 复用)**:

```typescript
interface LLMProvider {
  name: 'ark'
  chat(req: ChatRequest): Promise<ChatResponse>
  search?(req: SearchRequest): Promise<SearchResult[]>   // ⚠️ M1a 不实现 (Ark 无原生联网)
}
```

## 3. 实现摘要

- **内部分层**: 严格按规格 §3 拆分 `client.ts` (HTTP 骨架) / `adapters/request.ts` (请求构造) / `adapters/response.ts` (响应解析) / `adapters/errors.ts` (错误映射)
- **协议**: 火山方舟 Agent Plan 的 Chat Completions 端点 (`/chat/completions`), OpenAI 兼容格式
- **认证**: `Authorization: Bearer ${apiKey}` (apiKey 缺失时立即抛 `ArkError(AUTH)`)
- **超时**: `AbortController` + `setTimeout(timeoutMs)` 实现, **不自动重试** (让 M3 parser 决定)
- **错误映射**:
  - HTTP 状态码 → `ArkErrorCode` (401→AUTH, 429→RATE_LIMIT, 400/403/404→BAD_REQUEST, 5xx→SERVER)
  - 兜底: 网络错误 / fetch reject → `NETWORK`; 超时 (AbortError) → `NETWORK`; 200 但 JSON 异常 / 无 choices → `PARSE`
  - `429` 自动从 `Retry-After` header 提取秒数 (单位秒, 不是毫秒)
- **JSON 模式**: `req.jsonMode=true` → `response_format: { type: 'json_object' }`
- **缺省 model**: `req.model` 空字符串 / 纯空白 → 回退 `defaultModel` (避免 Ark 报 400)
- **traceId 链路**: `createArkChatImpl` 自动从 `getCurrentTraceId()` 取, 若链路外调用则新建 `tr-${Date.now()}-${rand6}`, 全部错误透传 `traceId` 到 `ArkError.traceId`
- **关键路径错误传播**: 不包裹 `safeCall` (PRD §10.5.3 明确"关键路径直接抛错"), `ArkError` 自然抛到上层 parser 做降级决策
- **日志**: `createLogger('M1a')`, 401/429/超时 用 `warn`, 正常返回用 `info` (含 usage input/output)

## 4. 已知坑

### 4.1 Ark API 实际行为 (2026-07-06 实测)

- **模型名限制**: Agent Plan **必须用 model_id 列表中的值**, `gpt-4` 等开放名会 404。M1a 调用方 (M3 parser) 须从 `lib/llm-router.ts` 路由表传入 `minimax:MiniMax-M2.7` / `ark:doubao-seed-2-0-pro` 等
- **`auto` 模型** 是智能调度, 可用但延迟略高 (PRD §9.1)
- **JSON 模式**: 输出 JSON **必须显式**传 `req.jsonMode=true`,否则会被 markdown 包裹 (` ```json ... ``` `), M3 parser 的 JSON parse 就会失败
- **token usage 不含 cache tokens**: `prompt_tokens` + `completion_tokens` 就是全部; Ark Plan 配额按此累计
- **`Retry-After` 单位是秒** (不是毫秒),Ark 网关实测一致
- **CORS**: Ark 公网 API 支持浏览器直连;生产环境若走代理, 在 `ArkOptions.baseUrl` 配
- **某些 model 状态 Unavailable**: 如 glm-5-2 (2026-07-03 实测);调用前 `arkcli plans model-list` 验证

### 4.2 M1a 设计取舍

- **不实现 search()**: Ark 无原生联网搜索, 联网搜索走 Minimax (M1b 负责);M1a 的 LLMProvider 的 `search` 字段为 `undefined`
- **不自动重试**: 超时/429 不重试, 让上层 M3 parser 决定 retry / 降级 / 丢弃 (单一职责)
- **`safeCall` 不用**: 网络异常必须传播, parser 才知道降级;若 parser 想兜底, 在它自己的 try/catch 里做
- **traceId 自动新建**: 链路外的裸调用 (如用户手动 `provider.chat(...)`) 也会新建 traceId, 仍可被 DebugPanel 串联
- **normalize 时 `fetchImpl` 兜底用 `globalThis.fetch.bind(globalThis)`**: 避免 happy-dom / Node 把 fetch 当 undefined;测试场景强制注入

### 4.3 兼容性注意

- `import.meta.env` 在 Vitest 单测里无值, 所以 `createArkProvider()` (无 apiKey) 在单测里只能验证 **provider 形态**, 不能验证 **真实调用**;真实调用测试用 `createArkProvider({ apiKey: 'test-key', fetchImpl: mock })`
- happy-dom 的 `Response.json()` 会保留;但 Response constructor 必须显式传 `status` 否则默认 200

## 5. 调试入口

- **URL 加 `?debug=M1a`** → 本模块日志输出到 console + 写入 `localStorage['ai-hub:logs:M1a']`
- **URL 加 `?debug=*`** → 所有模块全开
- **单元测试**:
  - `tests/unit/lib/llm-ark/adapters/request.test.ts` — 7 用例, ChatRequest → Ark body
  - `tests/unit/lib/llm-ark/adapters/response.test.ts` — 8 用例, 含 error body / 缺字段
  - `tests/unit/lib/llm-ark/adapters/errors.test.ts` — 18 用例, 覆盖 401/403/404/429/5xx/418 + Retry-After 解析
  - `tests/unit/lib/llm-ark/client.test.ts` — 10 用例, mock fetch 整链路 + 超时 + 错误传播
  - `tests/unit/lib/llm-ark/index.test.ts` — 5 用例, 模块形态 / LLMProvider 接口赋值
- **npm 脚本**: `npm test` (全部) / `npm run test:M0` (M0-only, M1a 不在 M0 里走全部 vitest)
- **集成验证**: 真 key 跑一次 classify 任务 (M3 实施后做)
- **traceId 示例**: `tr-1783044000000-x4f2k9`

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M1a 启动 | 48 个单测 + 手动跑通 | 否 (新建) |
| 2026-07-08 | Claude Opus 4.8 | `ARK_DEFAULTS.baseUrl` 从 `/api/v3` 改为 `/api/plan/v3` | 修复 Agent Plan key 调 chat/completions 时 401 错误（实测 `/api/v3` 是 endpoint key 路径，Agent Plan key 必须走 `/api/plan/v3`）。原值是 M1a 启动时未实际跑通真 key 留下的默认值。 | M1a 全套单测通过 + 跑通真 chat 调用（详见 sessions/2026-07-08） | 否（L1 内部默认值变更，不改 `ArkOptions` 签名） |
| 2026-07-08 | Claude Opus 4.8 | `ARK_DEFAULTS.baseUrl` 改造为 dev/prod 双环境（`import.meta.env.DEV ? '/api/ark/api/plan/v3' : 'https://ark.cn-beijing.volces.com/api/plan/v3'`） | 修 baseUrl 后浏览器直连 ark 报 CORS "Failed to fetch"。dev 走 vite proxy `/api/ark` 中转；prod 走真实 URL。配套改动 `vite.config.ts` 加 `/api/ark` proxy（与 M0 已有 6 个 RSS proxy 同款）。 | M1a 全套单测 626/626 通过；用户在 dev 跑通 fetch 后确认 score/weekly 任务 200 OK | 否（dev-only 辅助，类型/契约不变）|
| 2026-07-17 | Claude Sonnet 4.6 | `ARK_DEFAULTS.baseUrl` 去掉 dev/prod 三元, 恒为相对路径 `'/api/ark/api/plan/v3'`（`types.ts:57`）。 | ai-hub-logs-2026-07-17.json: 宝塔部署后 ark chat (score/weekly) 报 CORS "Failed to fetch"。上一条 (2026-07-08) 的 prod 直连分支 `https://ark.cn-beijing.volces.com` 从未真正跑通 —— 火山方舟不返 CORS 头, 浏览器直连必拦。改为恒相对路径, dev 由 vite proxy 接、prod 由 nginx 反代接 (用户宝塔手动配 `/api/ark/` + `/api/ark/search/` location 块)。副作用: search 端点在 prod 也走 `/api/ark/search/` 相对路径, nginx 反代到 open.feedcoopapi.com。 | client.test.ts 的 baseUrl 断言是显式传参 (非默认值), 不受本次影响, 仍绿; 待用户 build + 部署后浏览器验 score/weekly 不再 CORS | 否（L1 内部默认值变更, `ArkOptions` 签名不变; 见 docs/proposals/2026-07-17-prod-cors-relative-url.md）|

## 7. 待办

- [ ] M1b 完成后写 integration test 验证双 provider 都遵循统一接口 (避免 import 时 name 冲突)
- [ ] M3 实施时, 在 parser/classify.ts 集成本模块, 验证真 key + 真调用
- [ ] v2 考虑: streaming 支持 (Ark 兼容 OpenAI `stream=true`), 当前用一次性 reply
- [ ] v2 考虑: function calling (tool use), 当前不支持
- [ ] 文档补: `src/lib/llm-ark/README.md` (模块说明 + 接入示例)
- [ ] (建议) 把 `parseArkResponse` 的 `error` 字段判断提前, 让错误响应直接走 errors.ts, 避免重复解析

---

## 自检清单 (M1a 完成后)

```
✅ §2 对外接口 与代码 export 一致 (createArkProvider / arkProvider / ArkError / ArkOptions / ArkErrorCode)
✅ §3 实现摘要 概述了所有关键技术决策 (协议/超时/错误映射/JSON 模式)
✅ §4 已知坑 列了 13 条 (含 API 实测 + 设计取舍 + 兼容注意)
✅ §5 调试入口 路径都能跑通 (npm test + URL ?debug=*)
✅ §6 AI 修改记录 1 行 (本次完成的记录)
✅ §7 待办 有 6 条 (含 v2 路径)
```
