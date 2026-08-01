# 2026-08-01 DeepSeek 全量迁移 (R2: Responses API) — proposal

- **状态**: accepted (用户拍板 R2 完整切换)
- **日期**: 2026-08-01
- **前置**: 可行性评估 (代码盘点 + DeepSeek 官方文档查证)

## 1. 背景

用户要求把 LLM 供应商从火山方舟 (glm-5.2 chat + 豆包 web_search + doubao embedding) 全部换成 DeepSeek:
- 模型: 2026-07-31 上线的 **DeepSeek-V4-Flash-0731 正式版** (`deepseek-v4-flash`)
- API: 新推出的 **Responses API** (官方 guide: api-docs.deepseek.com/guides/responses_api)
- 搜索: Responses API 内置 **web_search 工具** (服务端执行) — 替代豆包
- 拍板: 评估报告后用户选 **R2 完整切换** (Responses API + 内置 web_search)

## 2. 官方能力查证 (2026-08-01 实测)

| 项 | 结论 |
|---|---|
| Responses API | ✅ 官方支持, 仅 `deepseek-v4-flash` (v4-pro 8 月初), baseUrl `https://api.deepseek.com/v1/responses` |
| V4-Flash-0731 | 1M ctx / 384K 输出; 输入(未命中)1元 + 输出 2元 每百万; 峰谷 2x 定价即将生效 |
| web_search 工具 | ✅ `{"type":"web_search"}` / input 显式 `web_search_call` item, 服务端执行, 事件流 `response.web_search_call.*` |
| CORS | ✅ 实测 api.deepseek.com 反射 Origin + 允许 Authorization → **浏览器直连可行, 无需 proxy** |
| jsonMode | Responses API 对应 `text.format` (json_schema); 未传 format 时靠 prompt + 客户端 parse 兜底 |
| Embedding | ❌ **DeepSeek 官方无 embedding API** → 事件聚类降级 signature |

## 3. 设计决策

1. **新 provider 模块 `src/lib/llm-deepseek/`** (镜像 llm-minimax/ 结构): chat 走 POST /v1/responses, search 走显式 `web_search_call` input item (无状态, 每次带 query) — 保持 `LLMProvider` 接口不变, 上层 parser/stores 零改动
2. **搜索 = Responses 显式 web_search_call**: 用 `{type:'web_search_call', query}` 作为独立搜索源 (max_output_tokens 最小化), 提取 output 中 web_search_call item 的 results → 无缝接入现有 `searchAll` 三源融合 (DeepSeek + 博查 + Tavily) 与周报搜索
3. **jsonMode 第一版不传 text.format**: 11 个 task 的 json_schema 工程量大且现有 `parseJSON` (markdown 剥离) + sanitize + 宽松重试已提供同等保证; text.format schema 化记录为后续优化
4. **Embedding 降级**: event-cluster `mergeByEmbedding` 直接返回 signature 分组 (不再调 embedTexts); `llm-embedding.ts` 保留纯函数 (cosineSim/findSimilarPairs) 供未来第三方 embedding 复用, `embedTexts` 标注废弃
5. **服务端 prefetch.mjs 用 Chat Completions**: 服务端无 CORS 问题, Chat Completions 的 `json_object` 与现有批量 JSON prompt 100% 兼容 (entity_extract/event_rank), 不强行上 Responses; 豆包搜索腿删除 (保留 bocha/tavily/github/blogs)
6. **浏览器直连, 删 /api/ark proxy**: CORS 实测可行; nginx 清单删 ark 两条
7. **minimax 保留**: fallback/测试用 (路由表不再引用, 维持现状)

## 4. 改动清单

### 新建 (8 文件)
- `src/lib/llm-deepseek/{index,client}.ts` + `adapters/{types,errors,request,response,search}.ts`
- `docs/proposals/2026-08-01-deepseek-migration.md` (本文件)

### 修改 (12 文件)
- `src/types/llm.ts` (Provider / LLMTask)
- `src/lib/llm-router.ts` (ROUTE_TABLE / DEFAULT_PROVIDERS / UnifiedLLM)
- `src/lib/llm-client.ts` (去 arkProvider 直连, 搜索改路由)
- `src/lib/sources-ranking-llm.ts` (searchAll 豆包腿 → deepseek)
- `src/lib/event-cluster.ts` (embedding 降级)
- `src/lib/llm-embedding.ts` (embedTexts 标注废弃)
- `vite.config.ts` (删 /api/ark proxy)
- `.env` (VITE_DEEPSEEK_API_KEY)
- `scripts/prefetch.mjs` (deepseek chat, 删豆包搜索)
- `src/views/AboutView.vue` / `src/components/common/ConfigForm.vue` (文案)
- `scripts/README.md` (nginx 清单)

### 删除 (7 测试文件)
- `tests/unit/lib/llm-ark/*` (7 个)

### 新建测试 (5+ 文件)
- `tests/unit/lib/llm-deepseek/*`

## 5. 风险

- **web_search_call 返回字段结构** (results 字段名) 官方文档未给完整示例 — adapter 用防御解析 (title/url/snippet 多字段兜底), 生产实测后校准
- **Responses API 仅 flash**: v4-pro 8 月初支持后 route 改 model 即可
- **峰谷 2x 定价**: 预算预留, 与现状 (agent plan 套餐) 计费模式不同, 用户已知悉
- **embedding 降级**: 同事件跨源聚类仅靠 signature (标题/实体规范化), 效果略降; 未来第三方 embedding 可恢复

## 6. 验证

```
npm test (全套) + typecheck + lint + build
dev 端到端: 抓取/周报/Infra 刷新全部走 deepseek-v4-flash; ?debug=* 日志 provider=deepseek
```
