---
module: M1e
name: DeepSeek Responses API provider (v1.1.25 鍏ㄩ噺杩佺Щ, 鏇夸唬 M1a-llm-ark + M1b-llm-minimax)
status: done
completed_at: 2026-08-01
version: 1.1.4
ai_modified_count: 5
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 妯″潡浜ゆ帴: M1e-llm-deepseek (DeepSeek Responses API provider)

> **v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md accepted, 鐢ㄦ埛鎷嶆澘 R2)**:
> 鐏北鏂硅垷 (M1a glm-5.2 chat + 璞嗗寘鎼滅储) + Minimax (M1b) 鍏ㄩ噺杩佺Щ 鈫?DeepSeek V4-Flash 姝ｅ紡鐗?(2026-07-31 涓婄嚎) + 鏂?Responses API銆?> 杩佺Щ鐞嗙敱: 鐢ㄦ埛瑕佹眰 (鎴愭湰 + 瀹樻柟 Responses API + 鍐呯疆 web_search 鏇夸唬璞嗗寘), 璇勪及缁撹: CORS 瀹炴祴娴忚鍣ㄥ彲鐩磋繛 (鍏?proxy), 瀹樻柟鏂囨。纭 Responses API + web_search 宸ュ叿銆?> M1a/M1b 妯″潡宸插垹闄?(src/lib/llm-ark/ + llm-minimax/), 鏈ā鍧楃户鎵垮叾 `LLMProvider` 鎺ュ彛濂戠害銆?
## 1. 瀵瑰鎺ュ彛 (鏈ā鍧楃殑"瀹硶")

```typescript
// === src/lib/llm-deepseek/index.ts ===
export function createDeepSeekProvider(opts?: DeepSeekOptions): LLMProvider
export const deepseekProvider: LLMProvider   // 妯″潡鍗曚緥 (llm-router 鐩存帴 import)
export { DeepSeekError }                      // 閿欒绫?(code 涓?ArkError 鍚屾瀯)
export type { DeepSeekOptions, DeepSeekErrorCode }

// LLMProvider 鎺ュ彛 (types/llm.ts, 涓?M1a 鏃朵唬涓€鑷?鈥?涓婂眰闆舵敼鍔?
// - name: 'deepseek'
// - chat(req): POST {baseUrl}/v1/responses
//     { model, instructions (system), input: [{role,content}], max_output_tokens, temperature }
//     鍝嶅簲: output[] 涓?message item 鐨?output_text 鎷兼帴; usage {input,output}
// - search(req): 鏄惧紡 web_search_call input item (鏃犵姸鎬? max_output_tokens=50)
//     鍝嶅簲: output[] 涓?web_search_call item 鐨?results (闃插尽澶氬瓧娈佃В鏋?
// - 閿欒: DeepSeekError { code: AUTH|RATE_LIMIT|BAD_REQUEST|SERVER|NETWORK|PARSE, status, retryAfter }
```

**鍏抽敭濂戠害**:
- **娴忚鍣ㄧ洿杩?*: baseUrl 榛樿 `https://api.deepseek.com` (CORS 瀹炴祴鍙嶅皠 Origin + 鍏佽 Authorization), 鏃犻渶 vite/nginx proxy 鈥?v1.1.25 宸插垹 /api/ark 浠ｇ悊
- **jsonMode**: 绗竴鐗堜笉浼?`text.format` (11 task 鐨?json_schema 宸ョ▼閲忓ぇ), 闈?prompt 绾︽潫 + 瀹㈡埛绔?parseJSON (markdown 鍓ョ) + sanitize + 瀹芥澗閲嶈瘯 (v1.1.24) 鍏滃簳; schema 鍖栧緟鍔?- **鎼滅储鏃犵姸鎬?*: 姣忔 search 璋?POST /v1/responses (input 鍙惈 web_search_call), 鏈嶅姟绔墽琛屾悳绱? 涓嶄繚鐣欎細璇?- **閿欒鐮佸悓鏋?*: AUTH/RATE_LIMIT/SERVER/NETWORK 涓庢棫 ArkError 涓€鑷? llm-client isRetryable (code+retryAfter) 闆舵敼鍔ㄥ吋瀹?- **妯″瀷**: deepseek-v4-flash (2026-07-31 姝ｅ紡鐗? 1M ctx / 384K 杈撳嚭); v4-pro 8 鏈堝垵鏀寔鍚?ROUTE_TABLE 鏀?model 鍗冲彲
- **涓嶅紩鍏ユ柊渚濊禆** (M0 閿佸寘)

## 2. 渚濊禆閾?
- 涓婃父: `llm-router.ts` ROUTE_TABLE 11 task 鈫?deepseek/deepseek-v4-flash (embedding entry 宸插垹)
- 鎼滅储娑堣垂鏂? `llm-client.ts` 鍛ㄦ姤 (llm.search), `sources-ranking-llm.ts` searchAll 涓夋簮铻嶅悎 (DeepSeek+鍗氭煡+Tavily), `sources-llm-search.ts` searchIntel (璧拌矾鐢?
- 鏈嶅姟绔? `scripts/prefetch.mjs` 鐢?Chat Completions (json_object, 闈?Responses) 鈥?鏈嶅姟绔壒閲?JSON 娴佹按绾夸笉闇€瑕?agentic/鎼滅储

## 3. 宸茬煡鍧?
- **web_search_call results 瀛楁缁撴瀯**瀹樻柟鏂囨。鏈粰瀹屾暣绀轰緥 鈥?response.ts 闃插尽瑙ｆ瀽 (title/url 蹇呭彇, snippet 灏濊瘯 content/snippet/summary/description), 鐢熶骇瀹炴祴鍚庢牎鍑?- **Responses API 浠?flash**: v4-pro 8 鏈堝垵; 褰撳墠涓诲姏 flash 澶熺敤
- **宄拌胺 2x 瀹氫环** (鍖椾含 9-12/14-18) 瀹樻柟鍏憡鐢熸晥鏃ユ湡寰呭畾 鈥?棰勭畻棰勭暀
- **DeepSeek key**: .env `VITE_DEEPSEEK_API_KEY` (鐣欑┖寰呯敤鎴峰～), 鍚?key 鍏肩敤 chat + 鎼滅储
- **jsonMode 閫€鍖栭闄?*: 鏈紶 text.format 鏃?JSON 鍙潬鎬ч潬 prompt 鈥?鐜版湁 parseJSON + 瀹芥澗閲嶈瘯 (v1.1.24) 宸茶鐩栫┖杈撳嚭/鎴柇鍦烘櫙

## 4. 璋冭瘯鍏ュ彛

- `?debug=*` / `?debug=M1e` 鈫?deepseek chat/search 鏃ュ織 (鍚?model/input/output tokens)
- 鍗曞厓娴嬭瘯: `npx vitest run tests/unit/lib/llm-deepseek`
- 鎵嬪姩楠岃瘉: `curl https://api.deepseek.com/v1/responses -H "Authorization: Bearer $KEY" ...`

## 5. AI 淇敼璁板綍

| 鏃ユ湡 | AI 妯″瀷 | 鏀瑰姩鎽樿 | 鍘熷洜/鑳屾櫙 | 楠岃瘉鏂瑰紡 | 鏄惁鐮村潖鎺ュ彛 |
|---|---|---|---|---|---|
| 2026-08-01 | DeepSeek V4 Flash | 鍒濈増瀹屾垚: llm-deepseek 妯″潡 (7 鏂囦欢, Responses API chat + web_search_call search) + llm-router 鍏ㄥ垏 deepseek-v4-flash + llm-client/sources-ranking-llm 鎼滅储鎹㈣吙 + event-cluster embedding 闄嶇骇 + prefetch 鎹?DeepSeek chat + 鍒?llm-ark/llm-minimax/llm-embedding/sources-pricing-ark + vite/.env/nginx 閰嶇疆 + 娴嬭瘯 (llm-deepseek 24 case, router/client/ranking/AboutView 鏇存柊). | 鐢ㄦ埛鎷嶆澘 R2: 鐏北鏂硅垷+Minimax 鍏ㄩ噺杩佺Щ 鈫?DeepSeek V4-Flash 姝ｅ紡鐗?+ Responses API (鍐呯疆 web_search 鏇夸唬璞嗗寘); 璇勪及纭 CORS 鐩磋繛鍙 | vitest 748 passed + typecheck + lint + build 鍏ㄧ豢 (bundle -16kB) | 鏄?(L3 鍏ㄩ噺杩佺Щ, 璧?搂10.11: Provider union 'ark'\|'minimax' 鈫?'deepseek', LLMTask 鍒?'embedding', llm-ark/llm-minimax/llm-embedding/sources-pricing-ark 妯″潡鍒犻櫎; LLMProvider 鎺ュ彛涓嶅彉, 涓婂眰 parser/stores 闆舵敼鍔? |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.26: max_output_tokens 閲忕骇鎻愬崌 (鐢ㄦ埛鎷嶆澘)**: 鐢熶骇鏃ュ織瀹炴祴 deepseek-v4-flash **thinking 妯″紡榛樿寮€鍚?* 鈥?reasoning_tokens 璁″叆 output, 鏃т笂闄?(4000/6000/6144) 琚€濊€冨悆鍏?鈫?content 绌?鈫?浜嬩欢灞?entity_extract 鍏ㄦ寕 (candidateCount 0) + pricing 鍏滃簳銆?*涓嶅叧闂?thinking** (淇濈暀鎺ㄧ悊璐ㄩ噺), 鍏ㄩ儴 chat 浠诲姟 maxTokens 缁熶竴 鈫?**60000** (V4-Flash 384K 涓婇檺鍐? cap 闈為浠樿垂, 鎸夊疄闄呬娇鐢ㄨ璐?: entity_extract/event_rank 4000鈫?0000, ranking/campaigns/pricing 6000鈫?0000, summary/score/weekly 500/800/6144鈫?0000, prefetch 4000鈫?0000. 纭 request.ts 涓嶄紶 reasoning 鍙傛暟 (thinking 淇濇寔榛樿). 鍙﹁褰? OpenRouter 鐢熶骇 nginx 缂?location (HTML 鍝嶅簲) + DeepSeek 瀹樻柟瀹氫环椤电粨鏋勫彉鍖?(EMBEDDED 鍏滃簳姝ｇ‘). | 鐢ㄦ埛鎻愪緵鐢熶骇鏃ュ織: M1e output 4000 鎵撴弧 + M1d JSON parse failed raw:'' + clusterEvents candidateCount 0 | vitest 748 passed + typecheck + lint + prefetch node --check | 鍚?(L1 鍐呴儴鍙傛暟: maxTokens 甯搁噺鎻愬崌, 鎺ュ彛涓嶅彉) |

| 2026-08-01 | DeepSeek V4 Flash | **v1.1.27: 响应结构异常改 SERVER 可重试**: 生产实测 DeepSeek 偶发 2xx 但 body 无 output ("missing output array") — 旧抛 PARSE (isRetryable 不重试) → 整批 5 条丢失; 改抛 SERVER (chatWithRetry 自动重试恢复). 测试: adapters.test.ts missing output → SERVER case. | 用户提供第二轮生产日志 (07:03 batch 失败) | vitest 749 passed + typecheck + lint | 否 (L1 内部错误码: PARSE→SERVER, 上层 isRetryable 行为增强) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.28: search 单独关闭 thinking (修复 126B 请求挂起)**: v1.1.26 撤销 reasoning 参数时误伤 search — search 请求 (web_search_call + max_output_tokens=50) thinking 默认开启 → 服务端生成 reasoning 被 50 上限卡住 → 请求永久 pending (生产实测 devtools 126B pending). 改: buildDeepSeekSearchRequest 单独加 `reasoning: { effort: "none" }` (工具调用无需思考; chat 保持默认 thinking 不受影响) + max_output_tokens 50→500. 测试: adapters/client search body 断言 reasoning none + 500. handoff frontmatter v1.1.2 → v1.1.3, ai_modified_count 3→4, §6 加本行 | 用户反馈: devtools client.ts:59 fetch 126B 请求永久 pending | vitest 749 passed + typecheck + lint | 否 (L1 内部: search 请求体参数, 接口不变) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.29: DeepSeek web_search 弃用** — v1.1.28 (reasoning none + max_output_tokens 500) 后生产仍挂起 (126B pending), 用户拍板去除. 搜索从 LLM provider 完全解耦: 新建 `src/lib/web-search.ts` (searchWeb = 博查 + Tavily 双源并行 + URL 去重 + 失败隔离); sources-ranking-llm searchAll / llm-client fetchWeeklySearchContext + searchIntel 全部改走 searchWeb (不再走 llm.search); createDeepSeekSearchImpl 标记弃用 (无调用方, 保留供 API 修复后复用); ROUTE_TABLE.search entry 保留仅路由完整性. 测试: web-search.test.ts 新建 (5 case) + llm-client/sources-ranking-llm mock 改 web-search. handoff frontmatter v1.1.3 → v1.1.4, ai_modified_count 4→5, §6 加本行 | 用户反馈: v1.1.28 后仍挂起, 拍板 "去除 deepseek 的 websearch" | vitest 753 passed + typecheck + lint | 否 (L1/L2: 新增 web-search 模块; 搜索链路从 provider 解耦 — LLMProvider.search 接口保留但不被搜索调用方使用) |
## 6. 寰呭姙

- [ ] 鐢熶骇瀹炴祴 web_search_call results 瀛楁缁撴瀯, 鏍″噯 response.ts 瑙ｆ瀽
- [ ] DeepSeek 宄拌胺瀹氫环鐢熸晥鍚庤瘎浼版垚鏈?(v2 鍔?cost-aware 鎻愮ず)
- [ ] jsonMode schema 鍖?(text.format) 鈥?鑻ョ敓浜?JSON 閫€鍖栨槑鏄惧啀鍋?- [ ] v4-pro 鏀寔鍚庤瘎浼版槸鍚﹂儴鍒?task 鍒?pro (闀胯緭鍑哄懆鎶?
- [ ] 鏈潵绗笁鏂?embedding (纭呭熀娴佸姩 BGE 绛? 鎭㈠浜嬩欢璇箟鑱氱被
