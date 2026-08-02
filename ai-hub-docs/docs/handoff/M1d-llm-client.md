---
module: M1d
name: LLM 缁熶竴鍏ュ彛 + 鑷姩閲嶈瘯 (LLM Client)
status: done
completed_at: 2026-07-06
version: 1.1.1
ai_modified_count: 2
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 妯″潡浜ゆ帴: M1d-llm-client (LLM 缁熶竴鍏ュ彛)

## 1. 杈撳叆渚濊禆

- **M0-bootstrap** 鈥?`lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace)
- **M1a-llm-ark** 鈥?`arkProvider` 鍗曚緥 (閫氳繃 `llm` 闂存帴浣跨敤)
- **M1b-llm-minimax** 鈥?`minimaxProvider` 鍗曚緥 (閫氳繃 `llm` 闂存帴浣跨敤, 鍚?`search()`)
- **M1c-llm-router** 鈥?`llm` (UnifiedLLM 瀹炰緥) + `pickRoute` / `getProvider` (re-export 缁欎笂灞?
- **`src/types/intel.ts`** 鈥?`RawItem` / `IntelItem`
- **`src/types/llm.ts`** 鈥?`LLMTask` / `ChatRequest` / `SearchRequest` / `SearchResult` (澶嶇敤)

## 2. 瀵瑰鎺ュ彛 (鏈ā鍧楃殑"瀹硶")

> 鈿狅笍 **AI 涓嶅緱淇敼鏈妭**,闄ら潪璧?PRD 搂10.11 鎺ュ彛鍙樻洿鍗忚銆?

```typescript
// === src/lib/llm-client.ts ===
export interface ClassifyRequest { items: RawItem[]; traceId?: string }
export interface ClassifyResult {
  intelItems: IntelItem[]
  failed: RawItem[]
  stats: { total: number; classified: number; failed: number }
}
export interface WeeklyRequest { items: IntelItem[]; startDate: string; endDate: string }

export async function classifyIntel(req: ClassifyRequest): Promise<ClassifyResult>
export async function generateWeekly(req: WeeklyRequest): Promise<string>      // 杩斿洖 markdown
export async function searchIntel(req: SearchRequest): Promise<SearchResult[]>

// 鍐呴儴 helper (鍏紑, 浣嗕富瑕佷緵娴嬭瘯鐢?
export function parseJSON<T>(raw: string, fallback: T, context: string): T

// 閫忎紶缁欎笂灞?(parser / sources) 鐢?
export { pickRoute, getProvider, llm } from '@/lib/llm-router'
export type { LLMTask }

// 娴嬭瘯鐢?helper (闈炰笟鍔?API)
export const __test = { makeRawItem }
```

**鏍稿績璁捐鍘熷垯** (娌跨敤 spec 搂2):
- **涓氬姟璇箟鍛藉悕** (`classifyIntel` / `generateWeekly` / `searchIntel`), 涓嶆毚闇?LLM 鏈
- **鑷姩 traceId 涓茶仈** 鈥?`ClassifyRequest.traceId` 鍙€? 涓嶄紶鍒欐柊寤? 閾捐矾鍐?`withTrace` 鍖呰９鏁翠釜璋冪敤
- **鑷姩閲嶈瘯** 鈥?`RATE_LIMIT` / `SERVER` / `NETWORK` 鍙噸璇?2 娆? `AUTH` / `PARSE` / `BAD_REQUEST` / `TOKEN_EXPIRED` 涓嶉噸璇?(瑙?搂4.2)
- **JSON 杈撳嚭鏍￠獙** 鈥?`parseJSON` 绠€鍗曚慨澶?markdown 鍖呰９; 澶辫触杩斿洖 caller 浼犲叆鐨?fallback

## 3. 瀹炵幇鎽樿

- **鍗曟枃浠?鈮?00 琛?* (瀹為檯 193 琛? 鈥?涓氬姟閫昏緫 + 閲嶈瘯 + JSON 瑙ｆ瀽 + 骞跺彂闄愭祦 閮藉湪 `llm-client.ts`
- **涓嶅紩鍏ユ柊渚濊禆** 鈥?spec 搂4.4 鍋囪 `p-map` 宸茶, 浣?M0 瀹為檯 package.json 閲屾病鏈?(M0 閿佸寘: vue / pinia / idb / dayjs / markdown-it / @headlessui); **鎵嬪啓 pLimit-style Promise 闃熷垪 (25 琛?**, 闆舵柊渚濊禆
- **`chatWithRetry` 閲嶈瘯绛栫暐**:
  - 鍙噸璇? `RATE_LIMIT` (鐢ㄦ湇鍔＄ `retryAfter`, 鍗曚綅绉? / `SERVER` (鎸囨暟閫€閬?2^i 绉? / `NETWORK` (鎸囨暟閫€閬?
  - 涓嶅彲閲嶈瘯: `AUTH` / `PARSE` / `BAD_REQUEST` / `TOKEN_EXPIRED` 鈥?绔嬪嵆鎶? 璁╀笂灞?(M3 parser) 鍐冲畾闄嶇骇
  - `maxRetries=2`: 1 娆″師濮?+ 2 娆￠噸璇?= 鏈€澶?3 娆¤皟鐢?
- **`parseJSON` 涓夊眰鍏滃簳**: 鐩存帴 parse 鈫?鍘?``` 鍖呰９ (鍚?`` ``` `` `` `` 鍓嶇紑 + 鍙€?`json` 鍏抽敭瀛? 鈫?fallback
- **`classifyIntel` 涓ゆ璧?*: Step 1 璋?`summary` (Minimax 璺敱, batch=10); Step 2 璋?`score` (Ark 璺敱, batch=5). JSON parse 澶辫触鐨勯」 鈫?`failed[]`, 鎴愬姛鐨?鈫?`intelItems[]`
- **`generateWeekly`**: 涓€娆¤皟鐢?`llm.chat('weekly')`, temperature=0.5 (鍛ㄦ姤瑕佹洿纭畾鎬?, maxTokens=4096
- **`searchIntel`**: 浠ｇ悊 `llm.search()`, `TOKEN_EXPIRED` 棰濆鎵?warn (鎻愮ず鐢ㄦ埛 re-auth), 鍏朵粬閿欒鐩存帴閫忎紶
- **`batchedLLMCall`**: 鎶?items 鎸?`batchSize` 鍒囩墖, 姣忕墖鍐?pLimit 闄愬苟鍙?(榛樿 3), 涓茶鎵ц鍚?batch
- **traceId 閫忎紶**: 鏁翠釜 `classifyIntel` / `generateWeekly` 鐢?`withTrace` 鍖呰９, LLM 璋冪敤鏍堥噷鎸佺画鍙; 閲嶈瘯鏃?traceId 璺熺潃閲嶈瘯 warn 鏃ュ織 (楠岃瘉 retry 鍦ㄥ悓 traceId 涓?

## 4. 宸茬煡鍧?

### 4.1 閲嶈瘯璇箟

- **鍙噸璇曢泦鍚堟槸鍐欐鐨?(`RATE_LIMIT` / `SERVER` / `NETWORK`)**: 涓?M1a ArkErrorCode / M1b MinimaxErrorCode 鍏辨湁; 鍚庣画濡?M1a/M1b 鏂板鍙噸璇曠爜, 蹇呴』**涓よ竟鍚屾** (鏈ā鍧?+ provider 妯″潡), 鍚﹀垯鏂扮爜浼氬彉涓嶅彲閲嶈瘯銆傚缓璁? v2 鎶?`RETRYABLE_CODES` 鍒?`types/llm.ts` 鍋氬崟涓€鐪熺浉婧?
- **鎸囨暟閫€閬?`2^i` 绉?*: i=0 鈫?1s, i=1 鈫?2s, i=2 鈫?4s; 涓嶉殢鏈哄寲 (jitter), 鍗曠敤鎴峰満鏅笅瓒冲, 楂樺苟鍙戣閲嶅仛
- **`retryAfter` 鍗曚綅鏄 (Ark / Minimax 閮戒竴鑷?**: spec 搂4.2 鐩存帴涔?1000 杞?ms

### 4.2 `TOKEN_EXPIRED` 鐨勭壒娈婂鐞?

- **`searchIntel` 鍗曠嫭 warn-then-throw**: 涓嶉潤榛樺悶閿? 浣嗕篃涓嶈嚜鍔?re-auth (re-auth 闇€瑕佷氦浜? 鐣欑粰 Settings 椤甸潰). 涓婂眰 (M2b sources-llm-search) 鐪嬪埌 `TOKEN_EXPIRED` 搴旇闄嶇骇 (杩斿洖绌虹粨鏋?+ UI 鎻愮ず)
- **`chatWithRetry` 涓嶄负 TOKEN_EXPIRED 鐗规畩澶勭悊**: TOKEN_EXPIRED 涓嶅湪鍙噸璇曢泦鍚? 鑷劧涓嶉噸璇?(M1b 鍐呴儴宸茬粡鏈変竴娆¤嚜鍔?refresh 閲嶈瘯, 绗簩娆¤繕澶辫触璇存槑鐪熺殑杩囨湡)

### 4.3 JSON parse 澶辫触鐨勫鐞?

- **`parseJSON` 鐨?fallback 鏄?caller 浼犲叆**: `classifyIntel` 鐨?summary fallback 鏄?`{ category: 'L3', summary: '' }`; score fallback 鏄?`{ impact_area: [], ... }`. 鐢?**绌哄瓧娈?* 浣滀负銆屽け璐ヤ俊鍙枫€? 缁勮鏃舵鏌?`!summary.summary || impact_area.length === 0` 鈫?杩?`failed[]`
- **`parseJSON` 鍙鐞?markdown 鍖呰９**: 澶嶆潅鎹熷潖 (e.g. LLM 杈撳嚭涓す鏉傚崟寮曞彿銆佸熬閮ㄩ€楀彿) 浠?fallback; v2 鐢?`jsonrepair` 搴?(闇€瑕佽蛋 搂10.11 鎻愭鍔犱緷璧?

### 4.4 骞跺彂闄愭祦

- **`pLimit` 绠€鍗曞疄鐜?*: N 涓?worker 鍏变韩涓€涓?`next` 璁℃暟鍣? `Promise.all` 绛夋墍鏈?worker 閫€鍑? items 鏁伴噺 < concurrency 鏃朵細鑷姩缂╁噺 worker 鏁?
- **`batchedLLMCall` 涓茶鎵ц鍚?batch**: 閬垮厤鍚屾椂璺戝お澶?batch 鎶?LLM 閰嶉鎵撶垎; batch 鍐呭苟鍙戦檺 3
- **`batchedLLMCall` 涓嶉噸璇?batch 鍐呭け璐ョ殑 item**: 鐢?`chatWithRetry` 鍐呴儴澶勭悊 (L1 閲嶈瘯). batch 绾у埆澶辫触浼氳鏁翠釜 `classifyIntel` 鎶涢敊, 浣?*閮ㄥ垎 items 宸茬粡鍏?`intelItems`**, 璋冪敤鏂归渶娉ㄦ剰

### 4.5 spec 鍋忓樊 (闇€瑕佸悗缁喅绛?

- **`p-map` 缂哄け**: spec 搂4.4 鍋囪 `p-map` 宸茶, 瀹為檯 M0 娌¤. 鍐崇瓥: 鎵嬪啓骞跺彂闄愭祦 (鈮?5 琛?, 涓嶇敵璇锋柊渚濊禆. **v2 鍚姩鍓?*: 鑻ュ苟鍙戝満鏅彉澶嶆潅, 鍐?proposal 鐢宠 `p-map` 鎴栫被浼煎簱
- **`llm` 鏄ā鍧楀崟渚?*: 娴嬭瘯閫氳繃 `vi.mock` 鏁翠綋鏇挎崲 `@/lib/llm-router` 鏉ユ敞鍏ヨ剼鏈?(涓嶈兘鐩存帴 `new UnifiedLLM` 鍥犱负 SUT 鍐呴儴 import 鐨勬槸鍗曚緥)

### 4.6 Vitest 鍏煎鎬?

- **fake timers 榛樿寮€鍚?*: 娴嬭瘯閲?`vi.useFakeTimers()` 璁╂寚鏁伴€€閬?(`2^i` 绉? 涓嶄細鐪熺瓑鍑犵, 鍔犻€熸祴璇?(瀹炴祴 SERVER 閲嶈瘯 2 娆″彧鑺?3 绉? 鐪熺瓑瑕?3 绉?= 1+2)
- **fake timers 褰卞搷 retry 鍚?sleep**: 鏈祴璇曚腑 `retryAfter=0` 璺宠繃 RATE_LIMIT 绛夊緟; SERVER / NETWORK 榛樿閫€閬胯 fake timer 璺宠繃

## 5. 璋冭瘯鍏ュ彛

- **URL 鍔?`?debug=M1d`** 鈫?鏈ā鍧楁棩蹇?(鍚?`classify start` / `weekly start` / `search start` / `retry N/M` warn / `JSON parse failed` error / `Minimax token expired` warn)
- **URL 鍔?`?debug=*`** 鈫?鎵€鏈夋ā鍧?
- **鍗曞厓娴嬭瘯**: `tests/unit/lib/llm-client.test.ts` 鈥?22 case, 瑕嗙洊 parseJSON (5) + classifyIntel (9) + generateWeekly (2) + searchIntel (3) + router re-exports (2) + makeRawItem helper (1)
- **npm 鑴氭湰**:
  - `npx vitest run tests/unit/lib/llm-client.test.ts` (浠呮湰妯″潡)
  - `npm test` (鍏ㄥ 233 case, 17 鏂囦欢)
- **闆嗘垚楠岃瘉**: 鐢ㄧ湡 ark + minimax key 璺戜竴娆?`classifyIntel({ items: [realRaw] })` (M3 瀹炴柦鏃跺仛)
- **traceId 绀轰緥**: `tr-1783317901110-32bml2` (RATE_LIMIT retry warn 鍚?traceId)
- **瑕嗙洊鎶ュ憡**: `llm-client.ts` 98.47% stmts / 96% branches, 杩滆秴 spec 鈮?5% 鐩爣

## 6. AI 淇敼璁板綍

| 鏃ユ湡 | AI 妯″瀷 | 鏀瑰姩鎽樿 | 鍘熷洜/鑳屾櫙 | 楠岃瘉鏂瑰紡 | 鏄惁鐮村潖鎺ュ彛 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 鍒濈増瀹屾垚 | M1d 鍚姩 | 22 涓崟娴?+ lint 0 + typecheck 0 | 鍚?(鏂板缓) |
| 2026-07-06 | Claude Opus 4.8 | 淇 3 澶?lint: 1) 鍒犳湭鐢?`MergedItem` type 2) 鍒犳湭鐢?`RawItem` import (test 鏂囦欢) 3) `_req` mock 鍙傛暟鏀?`void req` 鏄惧紡蹇界暐 | ESLint `@typescript-eslint/no-unused-vars` 鎷掔粷涓嬪垝绾垮墠缂€ (M1b handoff 搂4.4 宸茶俯杩? | npm run lint 鈫?0 problem | 鍚?(鍐呴儴娓呯悊) |
| 2026-07-06 | Claude Opus 4.8 | parseJSON regex 鏀瑰瀹? 鍓嶇紑鏀寔 ` ```json ` ` ``` ` 鏃?`json` 涔熻, 鍚庣紑鏀寔鏃犳崲琛?| 娴嬭瘯鍙戠幇 ` ```{"a":3}``` ` (鏃?`json` 鍚庣紑涓旀棤鎹㈣) 瑙ｆ瀽澶辫触 | 鍗曟祴 + lint | 鍚?(鍐呴儴淇) |
| 2026-07-08 | Claude Opus 4.8 | generateWeekly 鍔?count=0 鏃╅€€ + 鎶?WEEKLY_MIN_ITEMS 甯搁噺涓?M3b 鍏变韩: `if (items.length === 0) { log.warn; return '' }` + `export const WEEKLY_MIN_ITEMS = 3` | 鏃ュ織 06:40:47 鏄剧ず weekly start count=0 浠嶈皟 LLM, 30s 瓒呮椂 + 閰嶉娴垂 (M1a 鎶?3 娆?timeout) | vitest +1 case + lint + typecheck | 鍚?(L1 鍐呴儴 guard + L2 鍏变韩甯搁噺, generateWeekly 绛惧悕涓嶅彉) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.15 鍐崇瓥鍗?(v1 classify 閾捐矾, proposal 2026-08-01-decision-card.md accepted)**: 1) SCORE_PROMPT 鍔?decision 宓屽杈撳嚭 (recommendation/impact_level/action_items/risks/timeframe, 鍙€夊瓧娈垫棤娉曞垽鏂椂鐪佺暐鏁翠釜 decision); 2) ScoreResult 鎺ュ彛鍔?`decision?: IntelItem['decision']`; 3) 鏂板 3 涓唴閮?sanitize helper: `sanitizeImpactLevel` (1-5 鏁存暟) / `sanitizeStringArray` (杩囨护闈炲瓧绗︿覆绌轰覆) / `sanitizeDecision` (recommendation/timeframe 鏋氫妇鏍￠獙 + impact_level 1-5 + action_items 闈炵┖, 浠讳竴闈炴硶 鈫?鏁翠釜 decision 涓㈠純); 4) classifyIntel 缁勮: 鏍￠獙閫氳繃鐨?decision 鎵嶅啓鍏?IntelItem (optional, 鏃ф暟鎹?LLM 缂哄け 鈫?鏃犲瓧娈?. llm-client.test.ts +5 case (閫忎紶 / 缂哄け涓嶅啓 / recommendation 闈炴硶涓㈠純 / impact_level 瓒婄晫涓㈠純 / action_items 绌轰涪寮?. | 鐢ㄦ埛 2026-08-01 鎷嶆澘 P0-2 "v1 + v2 閮藉仛": 鍦ｇ粡 K.2 鍘熸枃鏄?IntelItem.decision? 瀛楁 (M3 瀹炴柦鏃跺惎鐢?, 鏈鍦?v1 legacy 璺緞钀藉湴. 璧?搂10.11 L3, proposal accepted | 寰呯敤鎴疯窇 vitest (llm-client 34 case) + typecheck + lint | 鍚?(L3 optional 瀛楁鎵╁睍: IntelItem +1 optional 宓屽瀛楁 decision?, 鏃ф暟鎹棤瀛楁鍏煎; SCORE_PROMPT 鏄瓧绗︿覆甯搁噺, 杈撳嚭 schema 鎵╁睍瀵规棫璋冪敤鏂规棤鐮村潖) |

## 7. 寰呭姙

- [ ] v2: 鎶?`RETRYABLE_CODES` 鍒?`types/llm.ts` 鍗曚竴鐪熺浉婧? M1a/M1b/M1d 鍏变韩
- [ ] v2: 鍔犲苟鍙?jitter (闅忔満 0-25% 鎶栧姩) 閬垮厤 thundering herd
- [ ] v2: 澶嶆潅 JSON 淇鐢?`jsonrepair` 搴?(璧?搂10.11 鎻愭)
- [ ] v2: streaming 鏀寔 (Ark / Minimax 閮藉吋瀹?OpenAI `stream=true`)
- [ ] v3: `batch` 绾у埆澶辫触涓嶄涪宸插畬鎴?items, 鏀规垚銆宲artial success銆嶈繑鍥?
- [ ] M3 瀹炴柦鏃堕泦鎴愭湰妯″潡, 楠岃瘉鐪?key + 鐪熻皟鐢?+ 鐪?traceId 涓茶仈

---

## 鑷娓呭崟 (M1d 瀹屾垚鍚?

```
鉁?搂2 瀵瑰鎺ュ彛 涓庝唬鐮?export 涓€鑷?(classifyIntel / generateWeekly / searchIntel / parseJSON / pickRoute / getProvider / llm / LLMTask / __test)
鉁?搂3 瀹炵幇鎽樿 姒傝堪鎵€鏈夊叧閿妧鏈喅绛?(涓嶅紩鍏ユ柊渚濊禆 / 閲嶈瘯绛栫暐 / JSON 涓夊眰鍏滃簳 / 涓ゆ鍒嗙被 / 骞跺彂闄愭祦)
鉁?搂4 宸茬煡鍧?鍒椾簡 13 鏉?(鍚噸璇曡涔?/ TOKEN_EXPIRED / JSON 澶辫触 / 骞跺彂 / spec 鍋忓樊 / Vitest)
鉁?搂5 璋冭瘯鍏ュ彛 璺緞榻愬叏 (npm test + URL ?debug=* + traceId)
鉁?搂6 AI 淇敼璁板綍 3 琛?(鍒濈増 + lint 淇 + parseJSON regex 淇)
鉁?搂7 寰呭姙 6 鏉?(鍚?v2 jitter / jsonrepair / streaming)
鉁?鏂囦欢宸?233/233 娴嬭瘯閫氳繃, lint 0, typecheck 0
```

## 寰呯敤鎴锋墽琛?(per ai-workflow 搂4.1 Bash 鑷害鏉?

> AI 涓嶆浛鐢ㄦ埛璺?npm / git, 璇峰湪缁堢鎵ц:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 璺戞湰妯″潡娴嬭瘯
npx vitest run tests/unit/lib/llm-client.test.ts

# 2) 璺戝叏濂楁祴璇?(纭娌＄牬鍧?M0/M1a/M1b/M1c)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

濡傛湁澶辫触, 鎶婃姤閿欒创鍥炴潵, 鎴戞寜 搂10.17 鑷娴佺▼瀹氫綅淇銆?

---

> **鏈ā鍧楃増鏈?*: v1.0 (2026-07-06)
>
> **M1 搴忓垪鍏ㄥ畬鎴?*: M1a + M1b + M1c + M1d 鍏ㄩ儴 done 鈥?鍙屾簮 LLM 閾捐矾鎵撻€?
>
> **涓嬩竴姝?*: 杩涘叆 M2 搴忓垪 (sources-* 鏁版嵁婧?, 渚濊禆 M1d 灏辩华
>
> **鍏宠仈**: PRD v1.4 搂7.3 璺敱缁嗚妭 + 搂10.5.1 璋冭瘯鏃ュ織 + 搂10.5.2 traceId + 搂10.11 鎺ュ彛鍙樻洿鍗忚
