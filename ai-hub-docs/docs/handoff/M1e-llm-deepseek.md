---
module: M1e
name: DeepSeek Responses API provider (v1.1.25 全量迁移, 替代 M1a-llm-ark + M1b-llm-minimax)
status: done
completed_at: 2026-08-01
version: 1.1.1
ai_modified_count: 2
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M1e-llm-deepseek (DeepSeek Responses API provider)

> **v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md accepted, 用户拍板 R2)**:
> 火山方舟 (M1a glm-5.2 chat + 豆包搜索) + Minimax (M1b) 全量迁移 → DeepSeek V4-Flash 正式版 (2026-07-31 上线) + 新 Responses API。
> 迁移理由: 用户要求 (成本 + 官方 Responses API + 内置 web_search 替代豆包), 评估结论: CORS 实测浏览器可直连 (免 proxy), 官方文档确认 Responses API + web_search 工具。
> M1a/M1b 模块已删除 (src/lib/llm-ark/ + llm-minimax/), 本模块继承其 `LLMProvider` 接口契约。

## 1. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/llm-deepseek/index.ts ===
export function createDeepSeekProvider(opts?: DeepSeekOptions): LLMProvider
export const deepseekProvider: LLMProvider   // 模块单例 (llm-router 直接 import)
export { DeepSeekError }                      // 错误类 (code 与 ArkError 同构)
export type { DeepSeekOptions, DeepSeekErrorCode }

// LLMProvider 接口 (types/llm.ts, 与 M1a 时代一致 — 上层零改动)
// - name: 'deepseek'
// - chat(req): POST {baseUrl}/v1/responses
//     { model, instructions (system), input: [{role,content}], max_output_tokens, temperature }
//     响应: output[] 中 message item 的 output_text 拼接; usage {input,output}
// - search(req): 显式 web_search_call input item (无状态, max_output_tokens=50)
//     响应: output[] 中 web_search_call item 的 results (防御多字段解析)
// - 错误: DeepSeekError { code: AUTH|RATE_LIMIT|BAD_REQUEST|SERVER|NETWORK|PARSE, status, retryAfter }
```

**关键契约**:
- **浏览器直连**: baseUrl 默认 `https://api.deepseek.com` (CORS 实测反射 Origin + 允许 Authorization), 无需 vite/nginx proxy — v1.1.25 已删 /api/ark 代理
- **jsonMode**: 第一版不传 `text.format` (11 task 的 json_schema 工程量大), 靠 prompt 约束 + 客户端 parseJSON (markdown 剥离) + sanitize + 宽松重试 (v1.1.24) 兜底; schema 化待办
- **搜索无状态**: 每次 search 调 POST /v1/responses (input 只含 web_search_call), 服务端执行搜索, 不保留会话
- **错误码同构**: AUTH/RATE_LIMIT/SERVER/NETWORK 与旧 ArkError 一致, llm-client isRetryable (code+retryAfter) 零改动兼容
- **模型**: deepseek-v4-flash (2026-07-31 正式版, 1M ctx / 384K 输出); v4-pro 8 月初支持后 ROUTE_TABLE 改 model 即可
- **不引入新依赖** (M0 锁包)

## 2. 依赖链

- 上游: `llm-router.ts` ROUTE_TABLE 11 task → deepseek/deepseek-v4-flash (embedding entry 已删)
- 搜索消费方: `llm-client.ts` 周报 (llm.search), `sources-ranking-llm.ts` searchAll 三源融合 (DeepSeek+博查+Tavily), `sources-llm-search.ts` searchIntel (走路由)
- 服务端: `scripts/prefetch.mjs` 用 Chat Completions (json_object, 非 Responses) — 服务端批量 JSON 流水线不需要 agentic/搜索

## 3. 已知坑

- **web_search_call results 字段结构**官方文档未给完整示例 — response.ts 防御解析 (title/url 必取, snippet 尝试 content/snippet/summary/description), 生产实测后校准
- **Responses API 仅 flash**: v4-pro 8 月初; 当前主力 flash 够用
- **峰谷 2x 定价** (北京 9-12/14-18) 官方公告生效日期待定 — 预算预留
- **DeepSeek key**: .env `VITE_DEEPSEEK_API_KEY` (留空待用户填), 同 key 兼用 chat + 搜索
- **jsonMode 退化风险**: 未传 text.format 时 JSON 可靠性靠 prompt — 现有 parseJSON + 宽松重试 (v1.1.24) 已覆盖空输出/截断场景

## 4. 调试入口

- `?debug=*` / `?debug=M1e` → deepseek chat/search 日志 (含 model/input/output tokens)
- 单元测试: `npx vitest run tests/unit/lib/llm-deepseek`
- 手动验证: `curl https://api.deepseek.com/v1/responses -H "Authorization: Bearer $KEY" ...`

## 5. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-08-01 | DeepSeek V4 Flash | 初版完成: llm-deepseek 模块 (7 文件, Responses API chat + web_search_call search) + llm-router 全切 deepseek-v4-flash + llm-client/sources-ranking-llm 搜索换腿 + event-cluster embedding 降级 + prefetch 换 DeepSeek chat + 删 llm-ark/llm-minimax/llm-embedding/sources-pricing-ark + vite/.env/nginx 配置 + 测试 (llm-deepseek 24 case, router/client/ranking/AboutView 更新). | 用户拍板 R2: 火山方舟+Minimax 全量迁移 → DeepSeek V4-Flash 正式版 + Responses API (内置 web_search 替代豆包); 评估确认 CORS 直连可行 | vitest 748 passed + typecheck + lint + build 全绿 (bundle -16kB) | 是 (L3 全量迁移, 走 §10.11: Provider union 'ark'\|'minimax' → 'deepseek', LLMTask 删 'embedding', llm-ark/llm-minimax/llm-embedding/sources-pricing-ark 模块删除; LLMProvider 接口不变, 上层 parser/stores 零改动) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.26: max_output_tokens 量级提升 (用户拍板)**: 生产日志实测 deepseek-v4-flash **thinking 模式默认开启** — reasoning_tokens 计入 output, 旧上限 (4000/6000/6144) 被思考吃光 → content 空 → 事件层 entity_extract 全挂 (candidateCount 0) + pricing 兜底。**不关闭 thinking** (保留推理质量), 全部 chat 任务 maxTokens 统一 → **60000** (V4-Flash 384K 上限内; cap 非预付费, 按实际使用计费): entity_extract/event_rank 4000→60000, ranking/campaigns/pricing 6000→60000, summary/score/weekly 500/800/6144→60000, prefetch 4000→60000. 确认 request.ts 不传 reasoning 参数 (thinking 保持默认). 另记录: OpenRouter 生产 nginx 缺 location (HTML 响应) + DeepSeek 官方定价页结构变化 (EMBEDDED 兜底正确). | 用户提供生产日志: M1e output 4000 打满 + M1d JSON parse failed raw:'' + clusterEvents candidateCount 0 | vitest 748 passed + typecheck + lint + prefetch node --check | 否 (L1 内部参数: maxTokens 常量提升, 接口不变) |

## 6. 待办

- [ ] 生产实测 web_search_call results 字段结构, 校准 response.ts 解析
- [ ] DeepSeek 峰谷定价生效后评估成本 (v2 加 cost-aware 提示)
- [ ] jsonMode schema 化 (text.format) — 若生产 JSON 退化明显再做
- [ ] v4-pro 支持后评估是否部分 task 切 pro (长输出周报)
- [ ] 未来第三方 embedding (硅基流动 BGE 等) 恢复事件语义聚类
