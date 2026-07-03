# Handoff 模板 (复制此文件改名)

> **用法**: AI 完成模块后,**复制此文件到 `docs/handoff/M[N]-[name].md`** 并填入。
>
> **强制规则**: PRD §10.4 + §10.12 — 每次修改追加 §6,严禁删除历史。

---

## Frontmatter (复制后填)

```yaml
---
module: M[N]                          # 模块编号 (M0/M1a/M1b/.../M9)
name: [模块名]                         # 例: LLM Provider Ark
status: planning|in-progress|done      # 状态
completed_at: YYYY-MM-DD              # 完成日期
version: 1.0.0                        # 语义化版本
ai_modified_count: 0                  # AI 修改次数 (累计,只增不减)
last_ai_modified_at: null             # 最近 AI 修改日期
last_modified_by: [AI 模型名]          # 例: Claude Opus 4.8 / GPT-5 / Minimax-M2.7
---
```

---

## §1 输入依赖

列出本模块**直接依赖**的所有上游模块 + 关键类型:

```markdown
- M0 (项目脚手架)
- M1c (LLM Router) — 需要 `LLMProvider` 接口
- types/llm.ts — `ChatRequest` / `ChatResponse` / `SearchRequest` / `SearchResult`
```

---

## §2 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议

列出本模块**export**的所有公共符号:

```typescript
// 列出所有 export 的函数/类/常量/类型
export const arkProvider: LLMProvider
export interface LLMProvider { ... }   // 如本模块定义核心接口
export function createArkProvider(opts?: ArkOptions): LLMProvider
```

**写法要求**:
- 只列**签名**,不列实现
- 每个符号配一行 JSDoc 简述
- 用 TS 语法 (不是自然语言描述)

---

## §3 实现摘要

3-10 行,概述实现的关键技术决策:

```markdown
- 使用火山方舟 Agent Plan HTTP API (OpenAI 兼容格式)
- 认证: Bearer Token (从环境变量 VITE_ARK_API_KEY 读取)
- 端点: https://ark.cn-beijing.volces.com/api/v3/chat/completions
- 支持 model_id 列表中的所有值 (含 'auto')
- JSON 输出用 response_format: { type: 'json_object' }
- 错误用 ArkError 包装 (HTTP 401/429/5xx 各自映射)
```

---

## §4 已知坑

调用本模块时**容易踩的坑**(例):

```markdown
- **模型名限制**: Agent Plan 必须用 model_id 列表中的值,'gpt-4' 等开放模型名无效
- **JSON 模式**: 输出 JSON 必须显式传 `response_format: { type: 'json_object' }`,否则会被 markdown 包裹
- **token 计数**: Ark 返回的 usage.usage 包含 prompt/completion_tokens,但**不包含** cache tokens
- **429 限流**: Agent Plan 5h 窗口有上限,触发后会返回 429 + Retry-After header (秒)
- **模型不可用**: 部分 model 状态为 "Unavailable" (如 glm-5-2 实测 2026-07-03),调用会返回 404
```

---

## §5 调试入口

开启 DEBUG 模式后的日志输出位置 + 测试用例:

```markdown
- URL 加 `?debug=M1a` 开启本模块日志
- 日志输出到: `console` + `localStorage['ai-hub:logs:M1a']`
- 单元测试: `tests/unit/lib/llm-ark/index.test.ts`
- 集成测试: `tests/integration/llm-ark-fetch.test.ts` (用 mock server)
- traceId 示例: `tr-1783044000000-abc123`
```

---

## §6 AI 修改记录

**强制规则**: 每次 AI 修改本模块,**追加一行**,严禁删除历史。

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-15 | Claude Opus 4.8 | 初版完成 | M1a 启动 | 单测 + 集成测试 | 否 (新建) |
| 2026-07-20 | Claude Opus 4.8 | 新增 streaming 支持 | 业务需要流式输出 | 单测 + e2e | 否 (扩展) |
| (示例) | (示例) | (示例) | (示例) | (示例) | (示例) |

**字段说明**:
- **AI 模型**: 用了哪个模型 (例: Claude Opus 4.8 / Sonnet 4.6 / GPT-5)
- **改动摘要**: 一句话讲清改了什么
- **原因/背景**: 为什么改 (业务需求 / bug / 重构)
- **验证方式**: 单测 / 手动 / e2e / 用户复跑
- **是否破坏接口**: 否 (L1/L2) / 是 (L3) / 是+全局 (L4)

---

## §7 待办

不在本版本解决的问题,需要跟踪的:

```markdown
- [ ] (无)
```

或者:

```markdown
- [ ] v2: 支持 function calling (目前只支持 chat)
- [ ] v2: 自动重试 429 (目前手动处理 Retry-After)
- [ ] v3: 支持视频模型 (multimodal extension)
```

---

## 自检清单 (完成后必走)

```
□ §2 对外接口 与代码 export 完全一致 (TypeScript compile 过)
□ §3 实现摘要 概述了所有关键技术决策
□ §4 已知坑 至少 3 条 (除非模块真的没坑)
□ §5 调试入口 路径都能跑通
□ §6 AI 修改记录 至少 1 行 (本次完成的记录)
□ §7 待办 至少 1 行 ("(无)" 也算)
□ 文件已 commit + push
```

---

> **本模板版本**: v1.0 (2026-07-03)
>
> **关联**: PRD §10.4 (规范) · §10.12 (修改记录) · ai-workflow.md §7 (文档约定)