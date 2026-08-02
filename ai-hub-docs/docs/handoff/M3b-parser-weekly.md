---
module: M3b
name: Parser Weekly (Weekly Insight 鐢熸垚)
status: done
completed_at: 2026-07-06
version: 1.1.2
ai_modified_count: 3
last_ai_modified_at: 2026-08-02
last_modified_by: Claude Opus 4.8
---

# 妯″潡浜ゆ帴: M3b-parser-weekly (Weekly Insight 鐢熸垚)

## 1. 杈撳叆渚濊禆

- **M0-bootstrap** 鈥?`lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace) + `lib/debug-error-boundary.ts` (safeCall)
- **M1d-llm-client** 鈥?`generateWeekly` (涓诲叆鍙?鍚?WEEKLY_PROMPT + 閲嶈瘯)
- **M3-parser** 鈥?`summarize` (鏈ā鍧?*涓嶈皟**,spec 搂1 鍐?渚濊禆 M3 summarize" 鏄?spec 鍋忓樊,涓绘祦绋嬬敤涓嶅埌;M3 summarize 鐣欑粰鏈潵 research 妯″潡)
- **`src/types/intel.ts`** 鈥?`IntelItem` / `IntelCategory`
- **M4-storage** (寰呭缓) 鈥?`loadItemsForWeek` stub 杩?`[]` + `getCachedWeeklyInsight` / `cacheWeeklyInsight` stub

## 2. 瀵瑰鎺ュ彛 (鏈ā鍧楃殑"瀹硶")

> 鈿狅笍 **AI 涓嶅緱淇敼鏈妭**,闄ら潪璧?PRD 搂10.11 鎺ュ彛鍙樻洿鍗忚銆?

```typescript
// === src/lib/parser-weekly.ts ===
export interface WeeklyInsight {
  id: string                          // UUID (crypto.randomUUID())
  weekStart: string                   // ISO date (YYYY-MM-DD, 鍛ㄤ竴)
  weekEnd: string                     // ISO date (YYYY-MM-DD, 鍛ㄦ棩)
  markdown: string                    // 800-1500 瀛?
  meta: {
    itemCount: number
    byCategory: Record<IntelCategory, number>   // L0-L4 璁℃暟
    topItems: IntelItem[]             // 鍒嗘暟 Top 5
  }
  generated_at: string                // ISO 8601
  traceId: string
}

export interface GenerateWeeklyOptions {
  weekStart?: string                  // 榛樿涓婂懆涓€ (ISO date)
  weekEnd?: string                    // 榛樿涓婂懆鏃?(ISO date)
  traceId?: string                    // 榛樿 newTraceId
  customItems?: IntelItem[]           // 鑷畾涔夎緭鍏?(娴嬭瘯 + cache miss 鏃朵娇鐢?
}

/** 缂撳瓨閿? (weekStart, weekEnd) 鍞竴 鈥?spec 搂6 閿佸畾 */
export function weeklyCacheKey(weekStart: string, weekEnd: string): string

/**
 * TODO: M4 storage 鎺ュ叆鍚庡疄瑁?(璧?PRD 搂10.11)
 * 褰撳墠 v1 stub 杩?null (cache miss)
 * @internal
 */
export async function getCachedWeeklyInsight(
  weekStart: string,
  weekEnd: string
): Promise<WeeklyInsight | null>

/**
 * TODO: M4 storage 鎺ュ叆鍚庡疄瑁?(璧?PRD 搂10.11)
 * 褰撳墠 v1 stub 鏄?no-op
 * @internal
 */
export async function cacheWeeklyInsight(_insight: WeeklyInsight): Promise<void>

export async function generateWeeklyInsight(
  options?: GenerateWeeklyOptions
): Promise<WeeklyInsight>

export async function getOrGenerateWeeklyInsight(
  weekStart: string,
  weekEnd: string,
  options?: Omit<GenerateWeeklyOptions, 'weekStart' | 'weekEnd'>
): Promise<WeeklyInsight>            // cache 鍛戒腑 鈫?鐩存帴杩? miss 鈫?generate + cache stub
```

**鍏抽敭濂戠害**:

- **6 涓?export**: 1 interface (WeeklyInsight) + 1 options interface (GenerateWeeklyOptions) + 1 helper (weeklyCacheKey) + 2 cache stub (getCachedWeeklyInsight / cacheWeeklyInsight) + 2 涓诲嚱鏁?(generateWeeklyInsight / getOrGenerateWeeklyInsight)
- **澶辫触鍏滃簳缁熶竴**:**涓诲嚱鏁版姏** (涓嶉潤榛?鈥?鍛ㄦ姤澶辫触鐢ㄦ埛蹇呴』鐭ラ亾),涓?M3 "涓嶆姏" 椋庢牸涓嶅悓
- **缂撳瓨閿?* `(weekStart, weekEnd)` 鍞竴 鈥?`weekStart__weekEnd` 瀛楃涓?
- **M4 stub 鏄惧紡 TODO** 鈥?2 涓?cache helper + `loadItemsForWeek` 鍐呴儴閮芥槸 v1 stub,M4 瀹炴柦鏃舵寜 搂10.11 璧?
- **Top 5 鎺掑簭** 鈥?`user_score_override ?? score` 浼樺厛,闄嶅簭,slice(0, 5) (spec 搂4.1)
- **traceId 閫忎紶** 鈥?`options.traceId ?? newTraceId()`,`withTrace` 鍖呰９, log 璧?`createLogger('M3b')`
- **绌鸿緭鍏?* 鈥?`items.length < 3` warn log (spec 搂4.1),涓嶆尅娴佺▼,缁х画璋?LLM

## 3. 瀹炵幇鎽樿

- **鍗曟枃浠?~310 琛?* (v1.1.1 鍔?fallback 鍚?: `generateWeeklyInsight` + `getOrGenerateWeeklyInsight` + 2 cache stub + `weeklyCacheKey` + `getCurrentWeekRange` + `getLastWeekRange` + `pickWeekRangeWithFallback` + `countByCategory` + `loadItemsForWeek`
- **涓嶅紩鍏ユ柊渚濊禆** (M0 閿佸寘): `getCurrentWeekRange` / `getLastWeekRange` 鐢?native Date API 鑰岄潪 dayjs,閬垮厤寮曞叆"涓轰粈涔堢敤 dayjs 涓嶇敤 Date"鐨勮В閲婃垚鏈?
- **鍖呰鑰岄潪閲嶅啓**:
  - `generateWeeklyInsight` 鏄?M1d `generateWeekly` 鐨勭函鍖呰,鍔犲懆鑼冨洿璁＄畻 + Top 5 鎺掑簭 + 鍏冧俊鎭粍瑁?
  - LLM 姝ラ (鍛ㄦ姤鐢熸垚 + 閲嶈瘯) 鍏ㄩ儴鍦?M1d 鍐呴儴,M3b 涓嶉噸鍋?
- **WEEKLY_SYSTEM_PROMPT 涓嶆寔鏈?* 鈥?娌跨敤 M3 鍐崇瓥"M3 涓嶆寔鏈?prompt"(M3b 涔熶笉鎸佹湁,M1d 鎷ユ湁 `WEEKLY_PROMPT` 鍐呴儴 const)
- **v1.1.1 鍔?fallback 閫昏緫** (`pickWeekRangeWithFallback`):
  - **鏈懆鑼冨洿** = 鏈懆涓€~浠婂ぉ (鍔ㄦ€?end, 绱Н褰撳ぉ鏁版嵁)
  - **涓婂懆鑼冨洿** = 涓婂懆涓€~涓婂懆鏃?(鍥哄畾 end=Sunday)
  - **鍐崇瓥**: 鏈懆 鈮? 鈫?鏈懆; 鏈懆 <3 鈫?涓婂懆 (info log); 鍙屽懆閮?<3 鈫?鏈懆 (warn log)
  - **瑙﹀彂鍦烘櫙**: 榛樿 (涓嶄紶 `weekStart`/`weekEnd` + 涓嶄紶 `customItems`); 鏄惧紡鑼冨洿 + customItems 鍦烘櫙涓嶈蛋 fallback
- **cache stub 绛栫暐**:
  - `getCachedWeeklyInsight` 杩?`null` + log debug 鈫?姘歌繙 cache miss 鈫?`getOrGenerateWeeklyInsight` 姘歌繙璧?generate + cache no-op
  - `cacheWeeklyInsight` 杩?`Promise.resolve()` 鈫?涓嶆姏,涓绘祦绋嬩笉鎸?
  - 鏄惧紡 `// TODO(M4):` 娉ㄩ噴鏍囪,绛?M4 瀹炴柦鏃舵寜 搂10.11 鏇挎崲
- **`getLastWeekRange` 涓浗涔犳儻** 鈥?鍛ㄤ竴涓轰竴鍛ㄥ紑濮?鍛ㄦ棩涓虹粨鏉?
- **Top 5 鎺掑簭** 鈥?`b.user_score_override ?? b.score` 浼樺厛 (spec 搂4.1)
- **澶辫触涓嶉潤榛?* 鈥?涓诲嚱鏁板灞?try/catch 涓嶅寘(璁?M1d 閿欒鑷劧鎶?,鍛ㄦ姤澶辫触鐢ㄦ埛蹇呴』鐭ラ亾

## 4. 宸茬煡鍧?

### 4.1 spec vs M1d 鍋忕: WEEKLY_SYSTEM_PROMPT 涓嶆寔鏈?

- **spec 搂4.3 鍐?*: M3b 鎸佹湁 + 鍐欏埌 prompts.ts (M0 鍙€?
- **M1d 瀹為檯**: `const WEEKLY_PROMPT` 鍐呴儴绉佹湁 const (M1d handoff 搂3 鏄庣‘"鍗曟枃浠剁瓥鐣ュ眰: classifyIntel / generateWeekly / searchIntel + chatWithRetry + parseJSON")
- **瑙ｅ喅鏂规** (娌跨敤 M3 鍐崇瓥):M3b 涓嶆寔鏈?prompt,鐩存帴璋?M1d `generateWeekly` 鍗冲彲
- **v2 鍊欓€?*: 璧?搂10.11 鎶?M1d 鍐呴儴 const 缁熶竴 export (WEEKLY_PROMPT 涔熷姞 export),M3b re-export 鍗犱綅

### 4.2 spec 搂1 "渚濊禆 M3 summarize" 鏄?spec 鍋忓樊

- **spec 搂1 鍐?*: M3b 渚濊禆 M3 鐨?summarize
- **spec 搂4.1 涓绘祦绋嬪疄闄呬笉璋?* summarize,鍙皟 M1d `generateWeekly`
- **鏈ā鍧楀喅绛?*: 涓ユ牸鎸変富娴佺▼瀹炶,`summarize` 鐣欑粰鏈潵 research 妯″潡鐢?
- **v2 鍊欓€?*: 濡傛灉鏈潵瑕佸姞 research 妯″潡,M3b 鍙墿灞曚负 `generateResearchInsight` 鍖呰 M3 `summarize`

### 4.3 getCachedWeeklyInsight / cacheWeeklyInsight v1 stub

- **褰撳墠**: `getCachedWeeklyInsight` 姘歌繙杩?`null` (cache miss) + `cacheWeeklyInsight` 姘歌繙 no-op
- **褰卞搷**: `getOrGenerateWeeklyInsight` 姘歌繙璧?generate 璺緞,缂撳瓨鏃犱綔鐢?
- **v1 鎺ュ彈**: M4 杩樻病寤?鏃?storage 鍙敤,stub 鍖栨槸鍞竴閫夋嫨
- **M4 鎺ュ叆鏂规** (璧?搂10.11):
  - `getCachedWeeklyInsight` 鏀硅皟 M4 `idb` 鏌?`weekly_insights` store,key = `weeklyCacheKey(weekStart, weekEnd)`
  - `cacheWeeklyInsight` 鏀硅皟 M4 `idb` 鍐?`weekly_insights` store
  - 鍔犻敊璇鐞?(cache 澶辫触 log + 缁х画,涓嶆姏)

### 4.4 loadItemsForWeek v1 stub 杩?[]

- **褰撳墠**: `safeCall('M3b', 'loadItemsForWeek', async () => [], [])` 鍏滃簳杩?`[]`
- **褰卞搷**: `getOrGenerateWeeklyInsight` 鍦ㄦ病浼?`customItems` 鏃?鍛ㄦ姤鍩轰簬 0 鏉?items 鐢熸垚 鈥?LLM 涔熶細缁?鏃犳暟鎹?鍛ㄦ姤
- **v1 鎺ュ彈**: M4 杩樻病寤?鏃犳暟鎹簮
- **M4 鎺ュ叆鏂规** (璧?搂10.11): 鏀硅皟 M4 `getIntelItemsInRange(weekStart, weekEnd)`

### 4.5 绌鸿緭鍏?warn 涓嶆尅娴佺▼

- **琛屼负** (spec 搂4.1): `items.length < 3` 鏃?`log.warn`,**涓嶆尅娴佺▼**,缁х画璋?LLM
- **鐞嗙敱**: LLM 涔熶細缁欏悎鐞?markdown (e.g. "鏈懆鏁版嵁涓嶈冻,浠ヤ笅鏄笂鍛ㄨ鐐?)
- **v2 鍊欓€?*: 璧?搂10.11 鍔犻厤缃?`minItemsForWeekly` 璁╃敤鎴峰彲璋?

### 4.6 澶辫触涓嶉潤榛?(涓?M3 椋庢牸涓嶅悓)

- **classify 澶辫触涓嶆姏** (M3 搂2 鍏滃簳鍐崇瓥): 涓婂眰 M4 璋冨害鍐冲畾闄嶇骇
- **summarize 澶辫触涓嶆姏** (M3 搂2 鍏滃簳鍐崇瓥): 涓棿浠跺彲闄嶇骇
- **generateWeeklyInsight 澶辫触鎶?* (M3b 鍐崇瓥): 鍛ㄦ姤鏄敤鎴蜂富鍔ㄨЕ鍙?澶辫触瑕佸彲瑙?
- **鐞嗙敱**: 鍛ㄦ姤涓嶆槸"姣忔潯鎯呮姤鐨勪腑闂寸幆鑺?,鏄?鐢ㄦ埛鐐规寜閽敓鎴愮殑浜х墿",澶辫触鐢ㄦ埛蹇呴』鐭ラ亾
- **v2 鍊欓€?*: 鍔?`onError` 鍥炶皟璁╀笂灞?M6 UI 鍙€夐檷绾?(e.g. 鏄剧ず"鍛ㄦ姤鐢熸垚澶辫触,鐐瑰嚮閲嶈瘯")

### 4.7 vitest 鍏煎鎬?

- **`vi.mock('@/lib/llm-client', importOriginal)`** 鈥?蹇呴』鐢?importOriginal 淇濈暀 `classifyIntel` / `parseJSON` / `pickRoute` / `getProvider` / `llm` / `LLMTask` re-exports
- **`vi.mock('@/lib/debug-flags', importOriginal)`** 鈥?娌跨敤 M2a 淇繃鐨勫潙,閮ㄥ垎 mock getDebugFlags 杩斿洖鍙楁帶 flags
- **cache 鍑芥暟 `vi.spyOn`** 鈥?`parser-weekly.ts` 椤堕儴 export `getCachedWeeklyInsight` / `cacheWeeklyInsight`,娴嬭瘯鐢?`vi.spyOn(parserWeekly, 'getCachedWeeklyInsight')` 鏇挎崲瀹炵幇(ES module live binding 鍐呴儴 export 鍙?mock,plan 搂"澶嶇敤娓呭崟"宸查獙璇?
- **`tests/setup.ts` afterEach** 鈥?鑷姩娓?localStorage + traceId 鍏ㄥ眬
- **`crypto.randomUUID()`** 鈥?happy-dom 宸叉敮鎸?鐪熸祻瑙堝櫒 (Chrome 92+/Firefox 95+/Safari 15.4+) 鍏ㄦ敮鎸?

### 4.8 fallback 鍐崇瓥: getCurrentWeekRange vs getLastWeekRange (v1.1.1 鍔?

- **鍦烘櫙**: 鐢ㄦ埛鍛ㄤ竴棣栨璺?ai-hub 鈫?IntelItem 閮藉湪鏈懆 (fetched_at = today) 鈫?鏃ч€昏緫 `getLastWeekRange` 杩斿洖涓婂懆涓€~涓婂懆鏃?鈫?涓婂懆娌℃暟鎹?鈫?0 鏉?鈫?鍛ㄦ姤绌?
- **淇**: 鍔?`getCurrentWeekRange` (鏈懆涓€~浠婂ぉ, 鍔ㄦ€?end) + `pickWeekRangeWithFallback` 鍐崇瓥琛?(鏈懆 鈮? 鈫?鏈懆; 鏈懆 <3 鈫?涓婂懆; 鍙屽懆閮?<3 鈫?鏈懆 + warn)
- **涓嶅姩鎺ュ彛**: WeeklyInsight / GenerateWeeklyOptions 瀛楁涓嶅彉 (L2 鍐呴儴琛屼负鍙樻洿), 涓嶈Е鍙?搂10.11
- **涓嶅姩 customItems 璺緞**: 娴嬭瘯鐢?`customItems` + 鏃犳樉寮?range 鈫?浠嶇敤 `getLastWeekRange` (鍚戝悗鍏煎 鈥?鏃?case 1/1b/6 琛屼负涓嶅彉)
- **涓嶅姩鏄惧紡 range 璺緞**: 鐢ㄦ埛浼?`weekStart`/`weekEnd` 鈫?浠嶆寜瀛楅潰鑼冨洿 (鍚戝悗鍏煎 鈥?M6 UI 鎵嬪姩閫夊懆鍦烘櫙)
- **v1.1.1.1 琛ュ厖 (M4 bound 淇)**: 2026-07-13 鐢ㄦ埛瀹炴祴鏃跺彂鐜?fallback 鍐崇瓥琛ㄨ窇寰楀 (currentCount=0, lastCount=0), 浣?**鐪熸牴鍥犱笉鏄?fallback**, 鏄?M4 `getIntelItemsInRange` bound 瀛楃涓叉瘮杈?bug 鈥?date-only 鑼冨洿 (M3b 浼?`'2026-07-13'`) 婕忔帀 full ISO `fetched_at` (`'2026-07-13T08:05:53.XXXZ'`), lex 涓ユ牸灏忎簬 bound end, 鍏ㄩ儴鎺掗櫎
  - **M4 淇**: 璇﹁ `docs/proposals/2026-07-13-storage-cache-bound-fix.md` (杩藉姞 `\uFFFF` 鍚庣紑, date-only 绔偣鍏煎 full ISO items)
  - **fallback 浠嶆槸鏈変环鍊肩殑**: 鍗充娇 M4 bound 淇ソ, fallback 浠嶈В鍐?鍛ㄤ簩/鍛ㄤ笁棣栨璺戠敤鎴?+ 闀挎湡涓嶇敤鍛ㄦ姤鐢ㄦ埛" 鐨?window mismatch UX 闂; fallback 涓嶅啀鏄?鍞竴鍏滃簳", 鑰屾槸 "鏈懆浼樺厛 + 鍙屽懆绌哄洖閫€" 鐨勫弸濂介粯璁?
- **鍐崇瓥鏂囨。**: `docs/proposals/2026-07-13-weekly-default-fallback.md` (v1.1.1 fallback) + `docs/proposals/2026-07-13-storage-cache-bound-fix.md` (v1.1.1.1 bound 淇)

## 5. 璋冭瘯鍏ュ彛

- **URL 鍔?`?debug=M3b`** 鈫?鏈ā鍧楁棩蹇?(鍚?`weekly start` / `weekly done` / `too few items for weekly` warn / `cache lookup` debug / `cache hit` info / `cache miss` info)
- **URL 鍔?`?debug=*`** 鈫?鎵€鏈夋ā鍧?
- **鍗曞厓娴嬭瘯**:
  - `npx vitest run tests/unit/lib/parser-weekly.test.ts` (18 case, 鍚富娴佺▼ 10 + cache 2 + helper 1 + cache stub 鐩存帴璋冪敤 2 + fallback 3 鈥?娉? case 13 weeklyCacheKey 鎷嗕负 2 涓?it 绠?1, 瀹為檯鎬?case 鏁?18)
  - `npm test` (鍏ㄥ)
- **闆嗘垚楠岃瘉** (寰?M6 UI 瀹炴柦鏃惰窇): 鐢?mock LLM (`?mock=llm`) 璺?`generateWeeklyInsight({ customItems: [mock3鏉 })`,楠岃瘉 markdown 娓叉煋 + traceId 涓茶仈 + topItems 鎺掑簭瀵?+ cache stub 瑙﹀彂
- **traceId 绀轰緥**: `tr-1783326396644-vcz732` (M1d `generateWeekly` 鍐呴儴 `withTrace` 閫忎紶)

## 6. AI 淇敼璁板綍

| 鏃ユ湡 | AI 妯″瀷 | 鏀瑰姩鎽樿 | 鍘熷洜/鑳屾櫙 | 楠岃瘉鏂瑰紡 | 鏄惁鐮村潖鎺ュ彛 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 鍒濈増瀹屾垚 | M3b 鍚姩 (M3 done 鍚庝笅涓€妯″潡, 鐢ㄦ埛 2026-07-06 鎷嶆澘) | 14 case 鍗曟祴 + lint + typecheck | 鍚?(鏂板缓) |
| 2026-07-06 | Claude Opus 4.8 | 淇?vi.spyOn 鏇挎崲鍚屾ā鍧楄嚜寮曠敤涓嶇┛閫?bug: 3 涓?cache 娴嬭瘯 (case 11/12 + cache stub 鐩存帴璋冪敤) 鎶?"Number of calls: 0" / "Cannot read properties of undefined (reading 'length')" / "expected undefined to be null". 鏍瑰洜: ES module live binding 闄愬埗, `vi.spyOn(parserWeekly, 'getCachedWeeklyInsight')` 鍙浛鎹㈡ā鍧?export 鍛藉悕绌洪棿, **涓嶆浛鎹?* 妯″潡鍐呴儴鍑芥暟浣撴寔鏈夌殑鍘熷寮曠敤 (M2c handoff 搂4.6 宸茶俯鍚屾). 瑙ｆ硶: 瀹炴柦渚х粰 `getOrGenerateWeeklyInsight` 鍔犲彲閫夌 4 鍙傛暟 `cacheHooks?: { get, set }`, 榛樿璧?module-level 鍑芥暟, 娴嬭瘯鍙敞鍏?`vi.fn()` 鈥?M2c 鍚屾"鍙傛暟娉ㄥ叆"妯″紡. 娴嬭瘯渚? 绉婚櫎 `vi.spyOn`, 鏀圭敤 `cacheHooks` 娉ㄥ叆. 鎬绘敼 1 瀹炴柦鍑芥暟浣?+ 2 涓?it + 1 涓?import. **娴嬭瘯渚ф敼浜?`IntelItem extends never` hack (鏈潵灏辨槸涓轰簡鎺ㄦ柇 cache 绫诲瀷, 鐜板湪鐩存帴 `Awaited<ReturnType<...>>` 鎺ㄦ柇鏇寸洿鎺?.** | 鐢ㄦ埛璺?vitest 鎶?3 澶辫触 (case 11/12 + cache stub 鐩存帴璋冪敤) | 寰呯敤鎴烽噸璺?| 鍚?(鍐呴儴淇, cacheHooks 鏄?optional 鍙傛暟, 榛樿琛屼负涓嶅彉) |
| 2026-07-06 | Claude Opus 4.8 | 淇?lint 5 澶?`@typescript-eslint/no-unused-vars`: v1 stub 鍑芥暟 (`getCachedWeeklyInsight` / `cacheWeeklyInsight` / `loadItemsForWeek`) 鐢ㄤ笅鍒掔嚎鍓嶇紑鍙傛暟 (M4 寰呮帴鍏ョ殑鍗犱綅绛惧悕), 浣?ESLint 榛樿**涓?*璞佸厤涓嬪垝绾垮墠缂€ (M1b handoff 搂4.4 + M1d handoff 搂6 绗?2 鏉″凡韪╁悓娆惧潙). 鏀逛负**涓嶇敤涓嬪垝绾垮墠缂€ + 鍑芥暟浣撳唴 `void weekStart; void weekEnd;` 鏄惧紡鏍囪** (M1d 搂6 鍚屾淇硶). 鎬绘敼 3 涓嚱鏁扮鍚?+ 3 琛?`void` 鏍囪 + 娉ㄩ噴. | 鐢ㄦ埛璺?`npm run lint` 鎶?5 涓?unused-vars error | 寰呯敤鎴烽噸璺?| 鍚?(鍐呴儴娓呯悊, 涓嶅奖鍝嶈涓? |
| 2026-07-08 | Claude Opus 4.8 | MIN 闃堝€煎父閲忓寲: 鎶?`if (items.length < 3)` 鏀逛负 `if (items.length < WEEKLY_MIN_ITEMS)`, 浠?M1d `llm-client.ts` import 鍏变韩甯搁噺 (閬垮厤涓よ竟婕傜Щ). 鏃ュ織 + meta 鍔?`min: WEEKLY_MIN_ITEMS`. | M1d 鍚屾鍔?`export const WEEKLY_MIN_ITEMS = 3` + 鏃╅€€ guard, M3b 闃堝€煎父閲忎笌 M1d 瀵归綈 (M1d 瀹?0 鏉? M3b 瀹堥槇鍊? 鍙岄噸淇濋櫓) | vitest +1 case (case 1b: 1/2 鏉′粛璋?generateWeekly) | 鍚?(L2 鍐呴儴甯搁噺鏇挎崲, generateWeeklyInsight 绛惧悕/琛屼负涓嶅彉) |
| 2026-07-13 | Claude Opus 4.8 | 鍔犳湰鍛ㄢ啋涓婂懆 fallback 閫昏緫: 鏂板 `getCurrentWeekRange` (鏈懆涓€~浠婂ぉ, 鍔ㄦ€?end) + `pickWeekRangeWithFallback` (鍐崇瓥琛? 鏈懆 鈮? 鈫?鏈懆; 鏈懆 <3 鈫?涓婂懆; 鍙屽懆閮?<3 鈫?鏈懆 + warn). `generateWeeklyInsight` 榛樿鍒嗘敮 (鏃?weekStart/weekEnd + 鏃?customItems) 璧?fallback. 鏄惧紡 range + customItems 璺緞涓嶅彉 (鍚戝悗鍏煎 鈥?M6 UI 鎵嬪姩閫夊懆 + 鏃?case 1/1b/6). +3 case (14/15/16: 鏈懆 鈮? 鐢ㄦ湰鍛?/ 鏈懆 <3 fallback / 鍙屽懆閮界┖鐢ㄦ湰鍛?. 淇 2026-07-13 鍛ㄤ竴棣栨璺?ai-hub 0 鏉＄┖鍛ㄦ姤闂 (IntelItem 閮藉湪鏈懆, 涓婂懆绌?. | 2026-07-13 鐢ㄦ埛瀹炴祴閬囧埌 0 鏉＄┖鍛ㄦ姤; 鐢ㄦ埛閫?A 鏂规 (鏈懆 鈫?涓婂懆 fallback); 鍐崇瓥鏂囨。 `docs/proposals/2026-07-13-weekly-default-fallback.md` | 寰呯敤鎴烽噸璺?(npx vitest run tests/unit/lib/parser-weekly.test.ts) | 鍚?(L2 鍐呴儴琛屼负鍙樻洿, WeeklyInsight / GenerateWeeklyOptions 鎺ュ彛/绛惧悕/瀛楁涓嶅彉) |
| 2026-07-13 | Claude Opus 4.8 (follow-up) | v1.1.1 fallback 淇悗鐢ㄦ埛瀹炴祴浠?0 鏉? 鎺掓煡鍙戠幇鐪熸牴鍥犳槸 M4 `getIntelItemsInRange` bound 瀛楃涓叉瘮杈?bug (date-only 鑼冨洿婕忔帀 full ISO fetched_at, lex 涓ユ牸灏忎簬 bound end). 鍐崇瓥 A 鏂规: M4 storage-cache 鍔?`isDateOnly` helper + date-only end 杩藉姞 `\uFFFF` 鍚庣紑 (lex > 浠讳綍 'T...' 鍒嗘敮). +3 case (`storage-cache.test.ts`: full ISO 鍛戒腑 / 璺ㄦ棩杈圭晫 / full ISO 鍥炲綊淇濇姢). 鏈?M3b handoff 搂4.8 琛ュ厖"瀹為檯鏍瑰洜鏄?M4 bound, fallback 浠嶆槸蹇呰鍏滃簳" 鈥?fallback 瑙ｅ喅 window mismatch UX, M4 淇瑙ｅ喅鏁版嵁鏌ヨ bug, 涓よ€呮浜? | 2026-07-13 12:06 鐢ㄦ埛瀹炴祴: 12 items 鍏?cache 浣?weekly 0 鏉? bound 瀛楃涓?lex 姣旇緝 bug; 鍐崇瓥鏂囨。 `docs/proposals/2026-07-13-storage-cache-bound-fix.md` | 寰呯敤鎴烽噸璺?(npx vitest run tests/unit/lib/storage-cache.test.ts) | 鍚?(L2 鍐呴儴琛屼负淇, `getIntelItemsInRange` 绛惧悕/杩斿洖绫诲瀷涓嶅彉) |

## 7. 寰呭姙

- [ ] M4 瀹炴柦鏃? 瀹炶 `getCachedWeeklyInsight` + `cacheWeeklyInsight` (璧?搂10.11) 鈥?IndexedDB / LocalStorage 浜岄€変竴
- [ ] M4 瀹炴柦鏃? `loadItemsForWeek` 鎺?M4 `getIntelItemsInRange(weekStart, weekEnd)` (璧?搂10.11) 鈥?**宸插疄瑁?2026-07-06, 鏀?v1.1.1 娌跨敤**
- [ ] M6 (UI: Weekly) 瀹炴柦鏃? 闆嗘垚鏈ā鍧?楠岃瘉 traceId 涓茶仈 + markdown 娓叉煋
- [ ] v2: `crypto.randomUUID()` 娴忚鍣ㄥ吋瀹瑰厹搴?(M0 happy-dom 宸叉敮鎸?鐪熸祻瑙堝櫒鍏ㄦ敮鎸? 绛夌湡鎶ラ敊鍐嶈ˉ)
- [ ] v2: 鍔?`onError` 鍥炶皟璁?M6 UI 鍙€夐檷绾?
- [ ] v2: 鍔犻厤缃?`minItemsForWeekly` 璁╃敤鎴峰彲璋冪┖杈撳叆闃堝€?
- [ ] v2: 璧?搂10.11 鎶?M1d 鍐呴儴 const 缁熶竴 export (WEEKLY_PROMPT 涔熷姞 export),M3b re-export 鍗犱綅
- [ ] v2: research 妯″潡鍔?`generateResearchInsight` 鍖呰 M3 `summarize` (鏈?M3b spec 搂1 鍋忕鐨?淇"璺緞)
- [ ] v2: 鏆撮湶 `usedFallback` 瀛楁鍒?WeeklyInsight (渚?UI 鎻愮ず"涓婂懆鏁版嵁"鏍囩)
- [ ] v3: 鏍囬鐩镐技搴﹁仛绫?(M3 parser 鍗囩骇鍚庡啀鑰冭檻)

---

## 鑷娓呭崟 (M3b 瀹屾垚鍚?

```
鉁?搂2 瀵瑰鎺ュ彛 涓庝唬鐮?export 涓€鑷?(6 涓?export: WeeklyInsight / GenerateWeeklyOptions / weeklyCacheKey / getCachedWeeklyInsight / cacheWeeklyInsight / generateWeeklyInsight / getOrGenerateWeeklyInsight)
鉁?搂3 瀹炵幇鎽樿 姒傝堪鎵€鏈夊叧閿妧鏈喅绛?(鍖呰 M1d / cache stub 绛栫暐 / getCurrentWeekRange / getLastWeekRange / pickWeekRangeWithFallback / Top 5 鎺掑簭 / 澶辫触涓嶉潤榛?
鉁?搂4 宸茬煡鍧?鍒?8 澶х被 (spec 鍋忕 / M1d 1 琛?/ 澶辫触鍏滃簳 / vitest / cache stub / loadItemsForWeek stub / 绌鸿緭鍏?warn / v1.1.1 fallback 鍐崇瓥)
鉁?搂5 璋冭瘯鍏ュ彛 璺緞榻愬叏 (URL ?debug=* / 1 涓祴璇曟枃浠?/ 闆嗘垚楠岃瘉鍗犱綅)
鉁?搂6 AI 淇敼璁板綍 2 琛?(鏈瀹屾垚 v1.1.1 + 涔嬪墠 v1.0.1)
鉁?搂7 寰呭姙 10 鏉?(鍚?M4/M6/v2/v3 璺嚎)
鉁?18 涓崟娴嬬洰鏍?鈮?85% 瑕嗙洊, 鍚富娴佺▼ 10 + cache 2 + helper 1 + cache stub 鐩存帴璋冪敤 2 + fallback 3
```

## 寰呯敤鎴锋墽琛?(per ai-workflow 搂4.1 Bash 鑷害鏉?

> AI 涓嶆浛鐢ㄦ埛璺?npm / git, 璇峰湪缁堢鎵ц:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 璺?M3b 娴嬭瘯 (v1.1.1 = 18 case, 鍚?fallback 3 case)
npx vitest run tests/unit/lib/parser-weekly.test.ts

# 2) 璺戝叏濂?(纭繚娌＄牬鍧?M0/M1/M2a/b/c/M3)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

濡傛湁澶辫触, 鎶婃姤閿欒创鍥炴潵, 鎴戞寜 搂10.17 鑷娴佺▼瀹氫綅淇銆?

---

> **鏈ā鍧楃増鏈?*: v1.1 (2026-07-06) 鈫?v1.1.1 (2026-07-13 fallback)
>
> **M3 搴忓垪瀹屾垚**: M3 + M3b 鈥?parser 鍏ㄩ儴鍒颁綅
>
> **涓嬩竴姝?*: M3b done 鍚?鍙紑 M4 (storage, 浼樺厛鎺ュ叆 M3b cache stub + M3 classify 鍏滃簳) 鎴?M5 (UI: Intel) 鎴?M6 (UI: Weekly)
>
> **鍏宠仈**: PRD v1.4 搂4.4 路 搂10.5 璋冭瘯/trace 路 搂10.11 鎺ュ彛鍙樻洿鍗忚
> **鏈鍐崇瓥**: `docs/proposals/2026-07-13-weekly-default-fallback.md`
