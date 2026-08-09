# Handoff: M1e-llm-deepseek (DeepSeek LLM Provider + 联网搜索)

> **模块**: M1e-llm-deepseek
> **当前架构**: v1.1.47 (2026-08-09) — 唯一 LLM 供应商, 中转站 + 0731 模型
> **状态**: ✅ 生产在用 (v1.1.25 全切 DeepSeek, ark/minimax 已废弃删除)

## 1. 代码骨架 (src/lib/llm-deepseek/)

```
llm-deepseek/
├── index.ts              # 公开接口: createDeepSeekProvider + deepseekWebSearch + deepseekSearchResults 单例
├── client.ts             # Responses API 实现: chat / search / webSearch / searchResults
└── adapters/
    ├── types.ts          # DEEPSEEK_DEFAULTS (baseUrl/model/env 读取) + DeepSeekOptions + DeepSeekError
    └── ...
```

- `chat(req)`: POST `/v1/responses`, 模型 `deepseek-v4-flash-0731` (v1.1.47 用户拍板, 旧 `deepseek-v4-flash` 已全部替换)
- 默认 baseUrl: `https://tokenrhythm.studio/v1` (v1.1.45 中转站, `VITE_DEEPSEEK_BASE_URL` 可覆盖回官方 `api.deepseek.com`)
- `webSearchJson(instructions, userContent, traceId, opts)`: 搜索+抽取一步出 JSON — 供 infra 三源 (ranking/campaigns/pricing) 用, 非 thinking + `text.format json_object`
- `searchResults`: tools `[{type:'web_search'}]` + 时间点指令 → 真实 URL JSON (web-search.ts 优先腿)
- 错误: `DeepSeekError { code: AUTH|RATE_LIMIT|BAD_REQUEST|SERVER|NETWORK|PARSE, status, retryAfter }`

**关键实现点**:
- **唯一供应商**: ROUTE_TABLE 12 个 task 全部 `deepseek-v4-flash-0731` (v1.1.47 统一, llm-router.ts)
- **jsonMode**: 强制 `text.format json_object` (JSON 任务关 thinking `reasoning:{effort:'none'}`, v1.1.30); 周报保留 thinking + SSE 流式 (v1.1.43)
- **搜索**: `searchWeb` = DeepSeek 原生优先 → 博查+Tavily fallback (v1.1.45); 生产实测 DeepSeek 搜索更准 (国内权威源)
- **服务端 prefetch.mjs**: 用 Chat Completions (`/chat/completions`, json_object, 与 Responses 等价), baseUrl/model 支持 env 覆盖默认中转站+0731 (v1.1.47)
- **重试**: AUTH/RATE_LIMIT/SERVER/NETWORK 走 llm-client isRetryable (code+retryAfter 退避)

## 2. 模块依赖

- 路由: `llm-router.ts` ROUTE_TABLE 12 task → deepseek (embedding entry 已删, 聚类降级 signature)
- 消费方: `llm-client.ts` (chatWithRetry) · `web-search.ts` searchWeb (DeepSeek 优先腿) · `sources-ranking-llm-*.ts` searchAll/deepseekWebSearch · `sources-llm-search.ts` searchIntel
- 服务端: `scripts/prefetch.mjs` (Chat Completions, 与前端 prompt 同步)

## 3. 排查要点

- **web_search_call results 解析**: 多级嵌套 (response.ts 有 title/url + snippet 归一化 content/snippet/summary/description), 防御解析
- **Responses API 选 flash**: v4-pro 贵 8 倍, 无必要不升
- **配额**: 日限 `DAILY_LLM_CALL_LIMIT=60` (canCallLLM 守门, 超限走 stale cache)
- **DeepSeek key**: .env `VITE_DEEPSEEK_API_KEY` (用户自填, 中转站 sk_tr_... 或官方 sk-...), 同一 key 兼 chat + 搜索
- **jsonMode 兜底**: prompt 先要 JSON + parseJSON (markdown 剥离) + sanitize + 宽松重试 (v1.1.24)

## 4. 验证方式

- `?debug=*` / `?debug=M1e`: 看 deepseek chat/search 日志 (含 model/input/output tokens)
- 单测: `npx vitest run tests/unit/lib/llm-deepseek tests/unit/lib/llm-router.test.ts`
- 手动: `curl https://tokenrhythm.studio/v1/responses -H "Authorization: Bearer <key>" -d '{"model":"deepseek-v4-flash-0731",...}'`

## 5. AI 协作约定

| 场景 | AI 应该 | 备注 |
|---|---|---|
| 新增 LLM task | 加到 ROUTE_TABLE, 模型用 `deepseek-v4-flash-0731` | 不要硬编码具体模型进 prompt |
| 搜索需求 | 优先 `deepseekWebSearch` / searchWeb (DeepSeek 原生) | 博查/Tavily 仅 fallback |
| 换模型/换 baseUrl | 改 `DEEPSEEK_DEFAULTS` + ROUTE_TABLE + prefetch.mjs 三处 | v1.1.47 已统一, 勿只改一处 |
| 改 prompt | 同步 `scripts/prefetch.mjs` 对应 prompt | 服务端预抓取与前端 prompt 必须一致 |
