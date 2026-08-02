---
module: M1e
name: DeepSeek Responses API provider (v1.1.25 閸忋劑鍣烘潻浣盒? 閺囧じ鍞?M1a-llm-ark + M1b-llm-minimax)
status: done
completed_at: 2026-08-01
version: 1.1.5
ai_modified_count: 5
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 濡€虫健娴溿倖甯? M1e-llm-deepseek (DeepSeek Responses API provider)

> **v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md accepted, 閻劍鍩涢幏宥嗘緲 R2)**:
> 閻忣偄鍖楅弬纭呭灧 (M1a glm-5.2 chat + 鐠炲棗瀵橀幖婊呭偍) + Minimax (M1b) 閸忋劑鍣烘潻浣盒?閳?DeepSeek V4-Flash 濮濓絽绱￠悧?(2026-07-31 娑撳﹦鍤? + 閺?Responses API閵?> 鏉╀胶些閻炲棛鏁? 閻劍鍩涚憰浣圭湴 (閹存劖婀?+ 鐎规ɑ鏌?Responses API + 閸愬懐鐤?web_search 閺囧じ鍞挒鍡楀瘶), 鐠囧嫪鍙婄紒鎾诡啈: CORS 鐎圭偞绁村ù蹇氼潔閸ｃ劌褰查惄纾嬬箾 (閸?proxy), 鐎规ɑ鏌熼弬鍥ㄣ€傜涵顔款吇 Responses API + web_search 瀹搞儱鍙块妴?> M1a/M1b 濡€虫健瀹告彃鍨归梽?(src/lib/llm-ark/ + llm-minimax/), 閺堫剚膩閸ф鎴烽幍鍨従 `LLMProvider` 閹恒儱褰涙總鎴犲閵?
## 1. 鐎电懓顦婚幒銉ュ經 (閺堫剚膩閸ф娈?鐎诡亝纭?)

```typescript
// === src/lib/llm-deepseek/index.ts ===
export function createDeepSeekProvider(opts?: DeepSeekOptions): LLMProvider
export const deepseekProvider: LLMProvider   // 濡€虫健閸楁洑绶?(llm-router 閻╁瓨甯?import)
export { DeepSeekError }                      // 闁挎瑨顕ょ猾?(code 娑?ArkError 閸氬本鐎?
export type { DeepSeekOptions, DeepSeekErrorCode }

// LLMProvider 閹恒儱褰?(types/llm.ts, 娑?M1a 閺冩湹鍞稉鈧懛?閳?娑撳﹤鐪伴梿鑸垫暭閸?
// - name: 'deepseek'
// - chat(req): POST {baseUrl}/v1/responses
//     { model, instructions (system), input: [{role,content}], max_output_tokens, temperature }
//     閸濆秴绨? output[] 娑?message item 閻?output_text 閹峰吋甯? usage {input,output}
// - search(req): 閺勬儳绱?web_search_call input item (閺冪姷濮搁幀? max_output_tokens=50)
//     閸濆秴绨? output[] 娑?web_search_call item 閻?results (闂冩彃灏芥径姘摟濞堜絻袙閺?
// - 闁挎瑨顕? DeepSeekError { code: AUTH|RATE_LIMIT|BAD_REQUEST|SERVER|NETWORK|PARSE, status, retryAfter }
```

**閸忔娊鏁總鎴犲**:
- **濞村繗顫嶉崳銊ф纯鏉?*: baseUrl 姒涙顓?`https://api.deepseek.com` (CORS 鐎圭偞绁撮崣宥呯殸 Origin + 閸忎浇顔?Authorization), 閺冪娀娓?vite/nginx proxy 閳?v1.1.25 瀹告彃鍨?/api/ark 娴狅絿鎮?
- **jsonMode**: 缁楊兛绔撮悧鍫滅瑝娴?`text.format` (11 task 閻?json_schema 瀹搞儳鈻奸柌蹇撱亣), 闂?prompt 缁撅附娼?+ 鐎广垺鍩涚粩?parseJSON (markdown 閸撱儳顬? + sanitize + 鐎硅姤婢楅柌宥堢槸 (v1.1.24) 閸忔粌绨? schema 閸栨牕绶熼崝?- **閹兼粎鍌ㄩ弮鐘靛Ц閹?*: 濮ｅ繑顐?search 鐠?POST /v1/responses (input 閸欘亜鎯?web_search_call), 閺堝秴濮熺粩顖涘⒔鐞涘本鎮崇槐? 娑撳秳绻氶悾娆庣窗鐠?- **闁挎瑨顕ら惍浣告倱閺?*: AUTH/RATE_LIMIT/SERVER/NETWORK 娑撳孩妫?ArkError 娑撯偓閼? llm-client isRetryable (code+retryAfter) 闂嗚埖鏁奸崝銊ュ悑鐎?- **濡€崇€?*: deepseek-v4-flash (2026-07-31 濮濓絽绱￠悧? 1M ctx / 384K 鏉堟挸鍤?; v4-pro 8 閺堝牆鍨甸弨顖涘瘮閸?ROUTE_TABLE 閺€?model 閸楀啿褰?
- **娑撳秴绱╅崗銉︽煀娓氭繆绂?* (M0 闁夸礁瀵?

## 2. 娓氭繆绂嗛柧?
- 娑撳﹥鐖? `llm-router.ts` ROUTE_TABLE 11 task 閳?deepseek/deepseek-v4-flash (embedding entry 瀹告彃鍨?
- 閹兼粎鍌ㄥ☉鍫ｅ瀭閺? `llm-client.ts` 閸涖劍濮?(llm.search), `sources-ranking-llm.ts` searchAll 娑撳绨摶宥呮値 (DeepSeek+閸楁碍鐓?Tavily), `sources-llm-search.ts` searchIntel (鐠ф媽鐭鹃悽?
- 閺堝秴濮熺粩? `scripts/prefetch.mjs` 閻?Chat Completions (json_object, 闂?Responses) 閳?閺堝秴濮熺粩顖涘闁?JSON 濞翠焦鎸夌痪澶哥瑝闂団偓鐟?agentic/閹兼粎鍌?

## 3. 瀹歌尙鐓￠崸?
- **web_search_call results 鐎涙顔岀紒鎾寸€?*鐎规ɑ鏌熼弬鍥ㄣ€傞張顏嗙舶鐎瑰本鏆ｇ粈杞扮伐 閳?response.ts 闂冩彃灏界憴锝嗙€?(title/url 韫囧懎褰? snippet 鐏忔繆鐦?content/snippet/summary/description), 閻㈢喍楠囩€圭偞绁撮崥搴㈢墡閸?- **Responses API 娴?flash**: v4-pro 8 閺堝牆鍨? 瑜版挸澧犳稉璇插 flash 婢剁喓鏁?
- **瀹勬媽鑳?2x 鐎规矮鐜?* (閸栨ぞ鍚?9-12/14-18) 鐎规ɑ鏌熼崗顒€鎲￠悽鐔告櫏閺冦儲婀″鍛暰 閳?妫板嫮鐣绘０鍕殌
- **DeepSeek key**: .env `VITE_DEEPSEEK_API_KEY` (閻ｆ瑧鈹栧鍛暏閹村嘲锝?, 閸?key 閸忚偐鏁?chat + 閹兼粎鍌?
- **jsonMode 闁偓閸栨牠顥撻梽?*: 閺堫亙绱?text.format 閺?JSON 閸欘垶娼幀褔娼?prompt 閳?閻滅増婀?parseJSON + 鐎硅姤婢楅柌宥堢槸 (v1.1.24) 瀹歌尪顩惄鏍敄鏉堟挸鍤?閹搭亝鏌囬崷鐑樻珯

## 4. 鐠嬪啳鐦崗銉ュ經

- `?debug=*` / `?debug=M1e` 閳?deepseek chat/search 閺冦儱绻?(閸?model/input/output tokens)
- 閸楁洖鍘撳ù瀣槸: `npx vitest run tests/unit/lib/llm-deepseek`
- 閹靛濮╂宀冪槈: `curl https://api.deepseek.com/v1/responses -H "Authorization: Bearer $KEY" ...`

## 5. AI 娣囶喗鏁肩拋鏉跨秿

| 閺冦儲婀?| AI 濡€崇€?| 閺€鐟板З閹芥顩?| 閸樼喎娲?閼冲本娅?| 妤犲矁鐦夐弬鐟扮础 | 閺勵垰鎯侀惍鏉戞綎閹恒儱褰?|
|---|---|---|---|---|---|
| 2026-08-01 | DeepSeek V4 Flash | 閸掓繄澧楃€瑰本鍨? llm-deepseek 濡€虫健 (7 閺傚洣娆? Responses API chat + web_search_call search) + llm-router 閸忋劌鍨?deepseek-v4-flash + llm-client/sources-ranking-llm 閹兼粎鍌ㄩ幑銏ｅ悪 + event-cluster embedding 闂勫秶楠?+ prefetch 閹?DeepSeek chat + 閸?llm-ark/llm-minimax/llm-embedding/sources-pricing-ark + vite/.env/nginx 闁板秶鐤?+ 濞村鐦?(llm-deepseek 24 case, router/client/ranking/AboutView 閺囧瓨鏌?. | 閻劍鍩涢幏宥嗘緲 R2: 閻忣偄鍖楅弬纭呭灧+Minimax 閸忋劑鍣烘潻浣盒?閳?DeepSeek V4-Flash 濮濓絽绱￠悧?+ Responses API (閸愬懐鐤?web_search 閺囧じ鍞挒鍡楀瘶); 鐠囧嫪鍙婄涵顔款吇 CORS 閻╃绻涢崣顖濐攽 | vitest 748 passed + typecheck + lint + build 閸忋劎璞?(bundle -16kB) | 閺?(L3 閸忋劑鍣烘潻浣盒? 鐠?鎼?0.11: Provider union 'ark'\|'minimax' 閳?'deepseek', LLMTask 閸?'embedding', llm-ark/llm-minimax/llm-embedding/sources-pricing-ark 濡€虫健閸掔娀娅? LLMProvider 閹恒儱褰涙稉宥呭綁, 娑撳﹤鐪?parser/stores 闂嗚埖鏁奸崝? |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.26: max_output_tokens 闁插繒楠囬幓鎰磳 (閻劍鍩涢幏宥嗘緲)**: 閻㈢喍楠囬弮銉ョ箶鐎圭偞绁?deepseek-v4-flash **thinking 濡€崇础姒涙顓诲鈧崥?* 閳?reasoning_tokens 鐠佲€冲弳 output, 閺冄傜瑐闂?(4000/6000/6144) 鐞氼偅鈧繆鈧啫鎮嗛崗?閳?content 缁?閳?娴滃娆㈢仦?entity_extract 閸忋劍瀵?(candidateCount 0) + pricing 閸忔粌绨抽妴?*娑撳秴鍙ч梻?thinking** (娣囨繄鏆€閹恒劎鎮婄拹銊╁櫤), 閸忋劑鍎?chat 娴犺濮?maxTokens 缂佺喍绔?閳?**60000** (V4-Flash 384K 娑撳﹪妾洪崘? cap 闂堢偤顣╂禒妯垮瀭, 閹稿鐤勯梽鍛▏閻劏顓哥拹?: entity_extract/event_rank 4000閳?0000, ranking/campaigns/pricing 6000閳?0000, summary/score/weekly 500/800/6144閳?0000, prefetch 4000閳?0000. 绾喛顓?request.ts 娑撳秳绱?reasoning 閸欏倹鏆?(thinking 娣囨繃瀵旀妯款吇). 閸欙箒顔囪ぐ? OpenRouter 閻㈢喍楠?nginx 缂?location (HTML 閸濆秴绨? + DeepSeek 鐎规ɑ鏌熺€规矮鐜い鐢电波閺嬪嫬褰夐崠?(EMBEDDED 閸忔粌绨冲锝団€?. | 閻劍鍩涢幓鎰返閻㈢喍楠囬弮銉ョ箶: M1e output 4000 閹垫挻寮?+ M1d JSON parse failed raw:'' + clusterEvents candidateCount 0 | vitest 748 passed + typecheck + lint + prefetch node --check | 閸?(L1 閸愬懘鍎撮崣鍌涙殶: maxTokens 鐢悂鍣洪幓鎰磳, 閹恒儱褰涙稉宥呭綁) |

| 2026-08-01 | DeepSeek V4 Flash | **v1.1.27: 鍝嶅簲缁撴瀯寮傚父鏀?SERVER 鍙噸璇?*: 鐢熶骇瀹炴祴 DeepSeek 鍋跺彂 2xx 浣?body 鏃?output ("missing output array") 鈥?鏃ф姏 PARSE (isRetryable 涓嶉噸璇? 鈫?鏁存壒 5 鏉′涪澶? 鏀规姏 SERVER (chatWithRetry 鑷姩閲嶈瘯鎭㈠). 娴嬭瘯: adapters.test.ts missing output 鈫?SERVER case. | 鐢ㄦ埛鎻愪緵绗簩杞敓浜ф棩蹇?(07:03 batch 澶辫触) | vitest 749 passed + typecheck + lint | 鍚?(L1 鍐呴儴閿欒鐮? PARSE鈫扴ERVER, 涓婂眰 isRetryable 琛屼负澧炲己) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.28: search 鍗曠嫭鍏抽棴 thinking (淇 126B 璇锋眰鎸傝捣)**: v1.1.26 鎾ら攢 reasoning 鍙傛暟鏃惰浼?search 鈥?search 璇锋眰 (web_search_call + max_output_tokens=50) thinking 榛樿寮€鍚?鈫?鏈嶅姟绔敓鎴?reasoning 琚?50 涓婇檺鍗′綇 鈫?璇锋眰姘镐箙 pending (鐢熶骇瀹炴祴 devtools 126B pending). 鏀? buildDeepSeekSearchRequest 鍗曠嫭鍔?`reasoning: { effort: "none" }` (宸ュ叿璋冪敤鏃犻渶鎬濊€? chat 淇濇寔榛樿 thinking 涓嶅彈褰卞搷) + max_output_tokens 50鈫?00. 娴嬭瘯: adapters/client search body 鏂█ reasoning none + 500. handoff frontmatter v1.1.2 鈫?v1.1.3, ai_modified_count 3鈫?, 搂6 鍔犳湰琛?| 鐢ㄦ埛鍙嶉: devtools client.ts:59 fetch 126B 璇锋眰姘镐箙 pending | vitest 749 passed + typecheck + lint | 鍚?(L1 鍐呴儴: search 璇锋眰浣撳弬鏁? 鎺ュ彛涓嶅彉) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.29: DeepSeek web_search 寮冪敤** 鈥?v1.1.28 (reasoning none + max_output_tokens 500) 鍚庣敓浜т粛鎸傝捣 (126B pending), 鐢ㄦ埛鎷嶆澘鍘婚櫎. 鎼滅储浠?LLM provider 瀹屽叏瑙ｈ€? 鏂板缓 `src/lib/web-search.ts` (searchWeb = 鍗氭煡 + Tavily 鍙屾簮骞惰 + URL 鍘婚噸 + 澶辫触闅旂); sources-ranking-llm searchAll / llm-client fetchWeeklySearchContext + searchIntel 鍏ㄩ儴鏀硅蛋 searchWeb (涓嶅啀璧?llm.search); createDeepSeekSearchImpl 鏍囪寮冪敤 (鏃犺皟鐢ㄦ柟, 淇濈暀渚?API 淇鍚庡鐢?; ROUTE_TABLE.search entry 淇濈暀浠呰矾鐢卞畬鏁存€? 娴嬭瘯: web-search.test.ts 鏂板缓 (5 case) + llm-client/sources-ranking-llm mock 鏀?web-search. handoff frontmatter v1.1.3 鈫?v1.1.4, ai_modified_count 4鈫?, 搂6 鍔犳湰琛?| 鐢ㄦ埛鍙嶉: v1.1.28 鍚庝粛鎸傝捣, 鎷嶆澘 "鍘婚櫎 deepseek 鐨?websearch" | vitest 753 passed + typecheck + lint | 鍚?(L1/L2: 鏂板 web-search 妯″潡; 鎼滅储閾捐矾浠?provider 瑙ｈ€?鈥?LLMProvider.search 鎺ュ彛淇濈暀浣嗕笉琚悳绱㈣皟鐢ㄦ柟浣跨敤) |
## 6. 瀵板懎濮?

- [ ] 閻㈢喍楠囩€圭偞绁?web_search_call results 鐎涙顔岀紒鎾寸€? 閺嶁€冲櫙 response.ts 鐟欙絾鐎?
- [ ] DeepSeek 瀹勬媽鑳虹€规矮鐜悽鐔告櫏閸氬氦鐦庢导鐗堝灇閺?(v2 閸?cost-aware 閹绘劗銇?
- [ ] jsonMode schema 閸?(text.format) 閳?閼汇儳鏁撴禍?JSON 闁偓閸栨牗妲戦弰鎯у晙閸?- [ ] v4-pro 閺€顖涘瘮閸氬氦鐦庢导鐗堟Ц閸氾箓鍎撮崚?task 閸?pro (闂€鑳翻閸戝搫鎳嗛幎?
- [ ] 閺堫亝娼电粭顑跨瑏閺?embedding (绾懎鐔€濞翠礁濮?BGE 缁? 閹垹顦叉禍瀣╂鐠囶厺绠熼懕姘辫
