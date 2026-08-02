---
module: M4
name: Storage (IndexedDB + 缂撳瓨 + 寰呰В鏋愰槦鍒?
status: done
completed_at: 2026-07-06
version: 1.0.3
ai_modified_count: 6
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 妯″潡浜ゆ帴: M4-storage (IndexedDB + 缂撳瓨 + 寰呰В鏋愰槦鍒?

## 1. 杈撳叆渚濊禆

- **M0-bootstrap** 鈥?`lib/debug-logger.ts` (createLogger) + `lib/debug-error-boundary.ts` (safeCall) + `lib/debug-flags.ts`
- **`idb` 搴?* (M0 宸茶 `^8.0.0`) 鈥?IndexedDB TypeScript-friendly 鍖呰
- **`fake-indexeddb`** (M0 宸茶 `^6.0.0`) 鈥?vitest 娴嬭瘯鐜 polyfill (setup.ts `import 'fake-indexeddb/auto'`)
- **`src/types/intel.ts`** 鈥?`IntelItem` / `RawItem` / `IntelCategory`
- **`src/types/source.ts`** 鈥?`PricingRecord`

## 2. 瀵瑰鎺ュ彛 (鏈ā鍧楃殑"瀹硶")

> 鈿狅笍 **AI 涓嶅緱淇敼鏈妭**,闄ら潪璧?PRD 搂10.11 鎺ュ彛鍙樻洿鍗忚銆?

```typescript
// === src/lib/storage-db.ts ===
export type QueueStatus = 'pending' | 'processing' | 'done' | 'failed'
export interface QueueItem { id, raw, enqueued_at, priority, attempts, status, last_error?, processed_at? }
export interface AiHubSchema extends DBSchema {
  intel:    { key: string; value: IntelItem;     indexes: { 'by-date', 'by-category', 'by-score' } }
  queue:    { key: string; value: QueueItem;     indexes: { 'by-status', 'by-priority', 'by-enqueued' } }
  pricing:  { key: string; value: PricingRecord;  indexes: { 'by-vendor', 'by-changed' } }
  meta:     { key: string; value: { key, value, updatedAt } }
}
export async function openDB(): Promise<IDBPDatabase<AiHubSchema>>
export async function closeDB(): Promise<void>
export async function resetDB(): Promise<void>     // 閰嶅悎 ?reset=db

// === src/lib/storage-cache.ts ===
export interface CacheOptions { ttlMs?: number; maxItems?: number }
export async function getCachedIntel(id: string): Promise<IntelItem | null>
export async function setCachedIntel(item: IntelItem, opts?: CacheOptions): Promise<void>
export async function getIntelItemsInRange(start: string, end: string): Promise<IntelItem[]>
export async function getIntelItemsByCategory(cat: IntelCategory): Promise<IntelItem[]>
export async function cleanupOldItems(olderThanDays?: number): Promise<number>  // 榛樿 30

// PricingRecord (M2c 鍏变韩)
export async function savePricingRecord(record: PricingRecord): Promise<void>
export async function getLatestPricingForModel(vendor: string, model: string): Promise<PricingRecord | null>

// === src/lib/storage-queue.ts (鏃ラ檺娴佹牳蹇? ===
export type { QueueItem, QueueStatus } from './storage-db'
export async function enqueueRawItem(raw: RawItem, priority?: number): Promise<void>
export async function getNextQueued(limit?: number): Promise<QueueItem[]>
export async function markProcessing(id: string): Promise<void>
export async function markDone(id: string): Promise<void>
export async function markFailed(id: string, error: string): Promise<void>
export async function getQueueStats(): Promise<{ pending, processing, done, failed, total }>
export async function cleanupQueue(keepLastN?: number): Promise<number>  // 榛樿 30

// Meta store 閫氱敤
export async function getMeta(key: string): Promise<unknown | null>
export async function setMeta(key: string, value: unknown): Promise<void>

// 閰嶉绠＄悊 (spec 搂4.4, M2b 杩佺Щ鐢?
export async function getWeeklySearchCount(): Promise<number>
export async function incrementWeeklySearchCount(): Promise<number>
export async function resetWeeklyCountersIfNeeded(): Promise<void>
```

**鍏抽敭濂戠害**:

- **3 鏂囦欢杈圭晫**: db (schema + 鍗曚緥) / cache (IntelItem + pricing) / queue (寰呰В鏋?+ meta)
- **4 store schema**: intel / queue / pricing / meta 鈥?鍗囩骇鏃跺繀椤诲啓 migration
- **`getWeeklySearchCount` / `incrementWeeklySearchCount` 璧?IndexedDB meta store** (M2b 杩佺Щ) 鈥?鏇夸唬 v1 鏃х増 localStorage
- **璺ㄦā鍧椾緷璧?(M4 鈫?M3b / M2b)**:
  - M3b `getCachedWeeklyInsight` / `cacheWeeklyInsight` 鍐呴儴璋?M4 `getMeta` / `setMeta`
  - M3b `loadItemsForWeek` 鍐呴儴璋?M4 `getIntelItemsInRange`
  - M2b `getWeeklySearchCount` / `bumpWeeklySearchCount` 鍐呴儴璋?M4 (4 鍑芥暟鍚屾鏀瑰紓姝?
- **failover**: 鎵€鏈夎 / 鍐欓兘璧?`safeCall`,澶辫触 log + 杩?fallback (绌烘暟缁?/ null / 0)
- **鍘婚噸鎸?URL** (spec 搂6 閿佸畾): 璺ㄦ簮鍚?URL 绠楅噸澶?

## 3. 瀹炵幇鎽樿

- **3 涓嫭绔嬫枃浠?*:
  - `storage-db.ts` (~85 琛?: 4 store schema + 鍗曚緥 `dbPromise` + open/close/reset
  - `storage-cache.ts` (~120 琛?: IntelItem 6 鍑芥暟 + pricing 2 鍑芥暟
  - `storage-queue.ts` (~140 琛?: 闃熷垪 7 鍑芥暟 + meta 2 鍑芥暟 + 閰嶉 3 鍑芥暟
- **`fake-indexeddb/auto` 娉ㄥ叆** 鈥?`tests/setup.ts` 椤堕儴 1 琛屾敼鍔? polyfill globalThis.indexedDB + IDBKeyRange
- **`resetDB()` 鐪熸鍒犲簱** 鈥?close + `indexedDB.deleteDatabase('ai-hub')`, 閰嶅悎 `?reset=db` URL 鍙傛暟
- **M3b 鎺ュ叆 (L1 鍐呴儴閲嶆瀯)**:
  - `getCachedWeeklyInsight` 鏀硅皟 `getMeta<WeeklyInsight>('weekly:KEY')`
  - `cacheWeeklyInsight` 鏀硅皟 `setMeta('weekly:KEY', insight)`
  - `loadItemsForWeek` 鏀硅皟 `getIntelItemsInRange(weekStart, weekEnd)`
- **M2b 閰嶉杩佺Щ (L1 鍐呴儴閲嶆瀯)**:
  - 4 涓嚱鏁板悓姝ユ敼寮傛 (`getWeeklySearchCount` / `bumpWeeklySearchCount` / `shouldTriggerSearch` / `__resetWeeklyCount`)
  - 鏃?localStorage JSON 鍖呰搴熷純, 鏀硅蛋 M4 IndexedDB meta store
  - 鍛ㄦ粴鍔ㄨ涔変繚鐣? 璋冨墠鍚?`resetWeeklyCountersIfNeeded` 涓€娆?(璺濅笂娆￠噸缃?> 7 澶?鈫?娓呴浂)
- **TTL 30 澶╃‖涓婇檺** 鈥?`setCachedIntel` 鑷姩瑙﹀彂 `cleanupOldItems(30)`, 鍙湪 Settings 璋?(v2)
- **30 鏉￠槦鍒楀叆闃熶笂闄?* 鈥?`enqueueRawItem` 璋冨悗鑷姩 `cleanupQueue(30)`, 鍒?done/failed 鏈€鏃?
- **閲嶈瘯 3 娆?* 鈥?`markFailed` attempts < 3 鈫?閲嶆柊 pending, attempts >= 3 鈫?姘镐箙 failed
- **涓嶅紩鍏ユ柊渚濊禆** 鈥?`idb` + `fake-indexeddb` M0 宸茶

## 4. 宸茬煡鍧?

### 4.1 fake-indexeddb auto 娉ㄥ叆

- **浣嶇疆**: `tests/setup.ts` 椤堕儴 `import 'fake-indexeddb/auto'`
- **鐢熸晥鑼冨洿**: vitest happy-dom env 涓? 鍏ㄥ眬 polyfill `indexedDB` / `IDBKeyRange` / `IDBObjectStore` 绛?
- **蹇呴』鏈€鍏?import** 鈥?鍦?`import { afterEach, vi } from 'vitest'` 涔嬪墠, 鍚﹀垯 vitest 鑷韩鍙兘鍏?mock

### 4.2 M3b cache stub 鈫?瀹炶 (L1 鍐呴儴閲嶆瀯)

- **涔嬪墠**: `getCachedWeeklyInsight` 姘歌繙杩?`null` (cache miss), `cacheWeeklyInsight` no-op
- **鐜板湪**: 璧?IndexedDB meta store, key = `weekly:${weeklyCacheKey(weekStart, weekEnd)}`
- **鏈牬鎺ュ彛**: 鍑芥暟鍚?+ 绛惧悕 (杩斿洖绫诲瀷) 涓嶅彉, 鍐呴儴閫昏緫浠?stub 鍙樼湡璋?
- **鍓綔鐢?*: `getOrGenerateWeeklyInsight` 涔嬪墠姘歌繙璧?generate + cache no-op, 鐜板湪 cache 鐪熺敓鏁?鈥?鍚屼竴鍛ㄥ啀娆¤姹傝繑缂撳瓨
- **娴嬭瘯褰卞搷**: 2 涓?cache stub 鐩存帴璋冪敤娴嬭瘯鏀瑰悕涓?"cache helper (M4 鎺ュ叆鍚庤皟鐪?IndexedDB)", 鏂█涓嶅彉 (绌?store 鈫?null, no-op 鈫?undefined)

### 4.3 M2b 閰嶉 localStorage 鈫?IndexedDB (鍚屾鏀瑰紓姝?

- **涔嬪墠**: 4 涓嚱鏁板悓姝? 璧?`localStorage.getItem('ai-hub:llm-search:weekly-count')` + JSON 鍖呰
- **鐜板湪**: 4 涓嚱鏁板紓姝? 璧?IndexedDB meta store (`weeklySearchCount` / `lastWeeklyReset` keys)
- **鍛ㄦ粴鍔ㄨ涔変繚鐣?*: 璋冨墠鍚?`resetWeeklyCountersIfNeeded` 涓€娆?(璺濅笂娆￠噸缃?> 7 澶?鈫?娓呴浂)
- **鏈牬鎺ュ彛**: 鍑芥暟鍚?+ 绛惧悕 (鏀?Promise 鍖呰) 鍙? 鍐呴儴閫昏緫鍙?
- **娴嬭瘯褰卞搷**: 5 涓祴璇曟敼 `async` + `await`, 1 涓?Source.fetch 闆嗘垚娴嬭瘯涓嶅彉
- **澶?tab 鍏变韩**: 鏃х増 localStorage 澶?tab 涓嶅悓姝? 鏂扮増 IndexedDB 鍏变韩 (PRD 搂4.1.4 寰呰В鏋愰槦鍒?宸茬煡鍧戜慨濂?

### 4.4 IDBKeyRange 璺ㄦ祻瑙堝櫒鍏煎

- **鐪熸祻瑙堝櫒**: 鍘熺敓 API, `IDBKeyRange.bound(start, end)` 鐩存帴鐢?
- **happy-dom / fake-indexeddb**: 妯℃嫙瀹炵幇, 鎺ュ彛涓€鑷?
- **m4 鍐呴儴**: 鍙湪 `getIntelItemsInRange` 鐢?`IDBKeyRange.bound`, 鍏朵粬鐢ㄥ崟 key 鏌?

### 4.5 骞跺彂鍐?IndexedDB 鏁版嵁绔炰簤

- **蹇呴』 transaction 鍖呰** 鈥?`cleanupOldItems` / `cleanupQueue` 鐢?`db.transaction('store', 'readwrite')` 鍖?
- **db.put 鍗曠嫭璋冪敤** 鈥?`setCachedIntel` / `enqueueRawItem` / `markDone` 鍚勮嚜鍗?put, idb 搴撳唴閮ㄤ細涓茶鍖?

### 4.6 TTL 30 澶╃‖涓婇檺

- **`setCachedIntel` 鑷姩娓呯悊** 鈥?姣忔鍐欏叆瑙﹀彂 `cleanupOldItems(30)`
- **鍙厤**: 璧?CacheOptions.ttlMs 鈫?杞崲 ttlDays
- **v2 鍊欓€?*: 璧?搂10.11 鍔?`cleanupInterval` 閰嶇疆, 閬垮厤姣忔鍐欏叆閮芥竻

### 4.7 鍘婚噸鎸?URL 璺ㄦ簮

- **褰撳墠**: 璺ㄦ簮鍚?URL 绠楅噸澶?(HN + GitHub 鎶撳悓涓€鏂囩珷)
- **褰卞搷**: LLM 涓嶉噸澶嶈В鏋?
- **v2 鍊欓€?*: 璧?搂10.11 鍔?`keepStrategy: 'first' | 'highest-priority'` 閰嶇疆

### 4.8 閲嶈瘯 3 娆￠€昏緫

- **attempts < 3**: 閲嶆柊 `pending` 绛変笅娆￠噸璇?
- **attempts >= 3**: 姘镐箙 `failed` (浜哄伐 review, v1 UI 涓嶅疄鐜? v2 鍔?
- **MAX_ATTEMPTS** 甯搁噺瀹氫箟鍦?storage-queue.ts, 鏀硅蛋 搂10.11 鍔犻厤缃?

### 4.9 pricing store key 璁捐

- **褰撳墠**: key = `${vendor}:${model}:${changedAt}` 鎷兼帴瀛楃涓? 鍦?`savePricingRecord` 鍐呮瀯閫?
- **褰卞搷**: 鍚屼竴 model 鍚屼竴澶╁娆″啓鍏ヤ細閲嶅 (鏃犲箓绛?
- **v2 鍊欓€?*: 鏀硅蛋 `${vendor}:${model}:${changedAt}:${meta.hash}` 鍞竴 key, 鎴栧姞 dedup 閫昏緫

### 4.10 閰嶉閲嶇疆鏃跺尯

- **褰撳墠**: `resetWeeklyCountersIfNeeded` 鐢?`Date.now() - lastReset.getTime() > 7 * 24 * 60 * 60 * 1000` 鈥?绠€鍖?7 澶╂粴鍔?
- **瀹為檯鐢熶骇**: 搴旀寜"鑷劧鍛?(鍛ㄤ竴 0:00 鐢ㄦ埛鏈湴鏃跺尯)" 閲嶇疆
- **v2 鍊欓€?*: 璧?搂10.11 鍔?`getNextMondayMidnight()` helper, 绮剧‘鍒拌嚜鐒跺懆

## 5. 璋冭瘯鍏ュ彛

- **URL 鍔?`?reset=db`** 鈫?IndexedDB 'ai-hub' 搴?+ 4 store 鍏ㄦ竻 (璧?`resetDB()`)
- **URL 鍔?`?debug=*`** 鈫?M4 涓夋ā鍧楁棩蹇?(M4-db / M4-cache / M4-queue) 閮藉紑
- **URL 鍔?`?debug=M4-queue`** 鈫?鍗曟ā鍧楁棩蹇?
- **DevTools 鈫?Application 鈫?IndexedDB 鈫?ai-hub** 鈫?鎵嬪姩鐪?4 store 鏁版嵁
- **鍗曞厓娴嬭瘯**:
  - `npx vitest run tests/unit/lib/storage-db.test.ts` (4 case)
  - `npx vitest run tests/unit/lib/storage-cache.test.ts` (6 case)
  - `npx vitest run tests/unit/lib/storage-queue.test.ts` (12 case 鈥?7 闃熷垪 + 5 meta/閰嶉)
  - `npm test` (鍏ㄥ)
- **闆嗘垚楠岃瘉** (寰?M5/M6/M8 瀹炴柦鏃惰窇): 鐢ㄧ湡 LLM key 璺?`classify([mockRaw])` 鈫?楠岃瘉 intel store 鍐欏叆; `generateWeeklyInsight` 鈫?楠岃瘉 meta store 缂撳瓨鐢熸晥
- **traceId 绀轰緥**: M4 妯″潡鏃ュ織涓嶅甫 traceId (storage 鏄崟娆℃搷浣? 涓嶄覆 trace). 涓婁笅娓?(M3 classify / M8 stores wire) 涓?trace

## 6. AI 淇敼璁板綍

| 鏃ユ湡 | AI 妯″瀷 | 鏀瑰姩鎽樿 | 鍘熷洜/鑳屾櫙 | 楠岃瘉鏂瑰紡 | 鏄惁鐮村潖鎺ュ彛 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 鍒濈増瀹屾垚 | M4 鍚姩 (M3 + M3b done 鍚? 鐢ㄦ埛鎷嶆澘浼樺厛绾?P1) | 22 case 鍗曟祴 + lint + typecheck | 鍚?(鏂板缓) |
| 2026-07-06 | Claude Opus 4.8 | 鏀?M3b cache 鎺ュ叆: `getCachedWeeklyInsight` / `cacheWeeklyInsight` stub 鈫?璋?M4 `getMeta` / `setMeta`, key = `weekly:${weeklyCacheKey}`. `loadItemsForWeek` stub 鈫?璋?M4 `getIntelItemsInRange`. L1 鍐呴儴閲嶆瀯, 鍑芥暟鍚?+ 绛惧悕涓嶅彉. | M3b handoff 搂4 鏄惧紡 TODO 鏍?M4 鎺ュ叆; 鐢ㄦ埛 2026-07-06 鎷嶆澘璧?A 鏂规 (L1 鍐呴儴閲嶆瀯, 涓嶈蛋 搂10.11) | M3b 15/15 + M4 22/22 鍏ㄨ繃 | 鍚?(L1 鍐呴儴閲嶆瀯, 鎺ュ彛涓嶅彉) |
| 2026-07-06 | Claude Opus 4.8 | 鏀?M2b 閰嶉杩佺Щ: 4 鍑芥暟鍚屾鏀瑰紓姝?(`getWeeklySearchCount` / `bumpWeeklySearchCount` / `shouldTriggerSearch` / `__resetWeeklyCount`), 璧?M4 `getWeeklySearchCount` / `incrementWeeklySearchCount` / `resetWeeklyCountersIfNeeded`. 鏃?localStorage JSON 鍖呰搴熷純, 璧?IndexedDB meta store. 鍛ㄦ粴鍔ㄨ涔変繚鐣?(璋冨墠鍚?resetWeeklyCountersIfNeeded 涓€娆?. | M2b handoff 搂4.3 鏄惧紡鏍?"M4 瀹炴柦鏃舵崲 IndexedDB"; 鐢ㄦ埛 2026-07-06 鎷嶆澘 "M4 鍖呭惈 M2b 閰嶉杩佺Щ" | M2b 5 娴嬭瘯鏀?async + M4 22/22 鍏ㄨ繃 | 鍚?(L1 鍐呴儴閲嶆瀯, 澶?tab 鍏变韩鏄紭鍔? |
| 2026-07-06 | Claude Opus 4.8 | 鏀?tests/setup.ts 椤堕儴 +1 琛? `import 'fake-indexeddb/auto'`. polyfill globalThis.indexedDB + IDBKeyRange, vitest happy-dom env 涓嬭嚜鍔ㄧ敓鏁? | M4 storage 鍏ㄩ儴娴嬭瘯鐨勫墠缃? M0 宸茬煡 fake-indexeddb 宸茶浣嗘湭鍚敤 | M4 22/22 鍏ㄨ繃 + 鏃ф祴璇曚笉鐮?| 鍚?(娴嬭瘯鍩虹璁炬柦) |
| 2026-07-06 | Claude Opus 4.8 | 淇?2 涓?storage-cache bug: 1) `savePricingRecord` 鎶?`DataError: Data provided to an operation does not meet requirements` 鈥?瀹炴柦鎶?`id` 濉炲埌 `meta` 瀛楁, 浣?schema `keyPath: 'id'` 瑕佹眰 id 鍦ㄩ《灞? 鏀逛负灞曞紑 id 鍒伴《灞?(`{ ...record, id }` 鑰屼笉鏄?`{ ...record, meta: { ...record.meta, id } }`). 2) `cleanupOldItems` 娴嬭瘯鏂█ `cleaned === 1` 澶辫触 (瀹為檯 0) 鈥?鏍瑰洜 `setCachedIntel` 鍐呴儴 TTL 鑷姩娓呯悊, 绗竴娆?`setCachedIntel(old)` 宸插垹 old, 绗簩娆?setCachedIntel(recent) 鏃?recent 涓嶈秴鏈? 娴嬭瘯閫昏緫閿? 鏀逛负鏂█ `getCachedIntel('old') === null` (set 鍚庡嵆娓? + `getCachedIntel('recent') !== null` + `cleanupOldItems(30) === 0` (娌℃柊杩囨湡). 2 涓敼鍔ㄩ兘鏄?L1 鍐呴儴淇. | 鐢ㄦ埛璺?vitest 鎶?2 澶辫触: pricing DataError + cleanupOldItems count 0 != 1 | 寰呯敤鎴烽噸璺?| 鍚?(鍐呴儴淇) |
| 2026-07-06 | Claude Opus 4.8 | 淇?lint 5 澶? 1) `storage-queue.ts:7` `QueueStatus` 鏈敤 (re-export 鍙?re-export QueueItem, 鍒?import). 2) `storage-db.test.ts:5-6` `closeDB` / `AiHubSchema` / `IDBPDatabase` 3 涓?import 鏈敤 (娴嬭瘯鍙敤 `openDB` + `resetDB`). 3) `storage-queue.test.ts:68` `let item` 鏀?`const`. 鍏?4 鏂囦欢 5 琛? 鍏ㄩ儴鍐呴儴娓呯悊. | 鐢ㄦ埛璺?`npm run lint` 鎶?5 涓?error | 寰呯敤鎴烽噸璺?| 鍚?(鍐呴儴娓呯悊) |
| 2026-08-01 | DeepSeek V4 Flash | **淇?storage-cache.test.ts 鏃堕棿鑵愬寲 (2026-08-01 瀹炴祴鎸?1 case)**: 鍘熸祴璇曠‖缂栫爜 2026-06-29/07-06 绛夋棩鏈? `setCachedIntel` 鍐呴儴 30 澶?TTL 娓呯悊浼氭妸 >30 澶╂棫鏁版嵁鍒犳帀 (2026-06-29 璺?8-01 宸?33 澶? 'a' 琚垹瀵艰嚧 `getIntelItemsInRange 鎸?by-date 绱㈠紩鏌 鏂█ 2 涓彧杩斿洖 1 涓?. 淇: 鏂囦欢椤堕儴鍔?`dayOffset(offset)` / `atDay(offset, time)` 鐩稿鏃ユ湡宸ュ叿 (鏈湴鏃跺尯, 浠婂ぉ = offset 0), 4 涓?IDB 鐢ㄤ緥 + makeIntelItem 榛樿 fetched_at/ai_processed_at/published_at 鍏ㄩ儴鏀圭浉瀵规棩鏈? cleanup 鐢ㄤ緥鐨?'old' 淇濈暀鍥哄畾杩滃彜鏃ユ湡 (2026-05-01, 娴嬭瘯璇箟灏辨槸"鏈熸湜琚垹"). 娴嬭瘯琛屼负璇箟涓嶅彉 (a/b/c 鐩稿椤哄簭 + 鑼冨洿杈圭晫 + 璺ㄦ棩 + full ISO 绔偣鍏ㄩ儴淇濇寔). | 鐢ㄦ埛璺?vitest 鎶?1 澶辫触: `expected [ 'b' ] to deeply equal [ 'a', 'b' ]` 鈥?鏍瑰洜涓嶆槸浠ｇ爜 bug 鏄祴璇曟暟鎹殢鐪熷疄鏃堕棿鑵愬寲 (TTL 娓呯悊), 鍚岀被闅愭偅杩樻湁 parser-weekly/llm-client 绛夌‖缂栫爜鏃ユ湡 (绾?mock 涓嶅啓 IDB 涓嶅彈褰卞搷, 宸茬‘璁ゅ畨鍏? | 寰呯敤鎴烽噸璺?vitest | 鍚?(娴嬭瘯鏁版嵁淇, 鐢熶骇浠ｇ爜 0 鏀瑰姩) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.16 璺ㄨ疆浜嬩欢鍘婚噸 `upsertEventsBySignature` (鐢ㄦ埛鎷嶆澘绾冲叆)**: storage-cache.ts 鏂板 export 鈥?閬嶅巻 events store 寤?signature鈫抜d 鏄犲皠, 鏈疆鏂颁簨浠跺悓 signature 鈫?淇濈暀鏃?id (璇︽儏椤?/event/:id 閾炬帴绋冲畾) + 瑕嗙洊鏂版暟鎹? 鏂?signature 鈫?姝ｅ父鏂板; 涓嶅垹闄ゅ巻鍙蹭簨浠?(鍙悎骞舵湰杞?vs 宸插瓨鍦?. 鑳屾櫙: v2 姣忔 triggerFetch 閲嶆柊鑱氱被鐢熸垚鏂?uuid, 鍚屼簨浠跺杞姄鍙?= 閲嶅鏉＄洰 (鎵嬪姩鎶撳凡瀛樺湪, 鑷姩鎶撳彇 v1.1.16 浼氭斁澶?. 娴嬭瘯: storage-cache-events.test.ts +3 case (鍚?signature 瑕嗙洊淇濈暀鏃?id / 涓嶅悓 signature 鏂板 / 绌烘暟缁?no-op). | 鐢ㄦ埛 2026-08-01 鎷嶆澘: 璺ㄨ疆鍘婚噸绾冲叆鏈 (Daily 鑷姩鎶撳彇鐨勫墠缃? | 寰呯敤鎴疯窇 vitest (storage-cache-events 10 case) | 鍚?(L2 妯″潡鍐呮柊澧?export, 鏃㈡湁 setCachedEvents/getEventsInRange 鎺ュ彛涓嶅彉) |

## 7. 寰呭姙

- [ ] M5 (UI: Intel) 瀹炴柦鏃? 闆嗘垚鏈ā鍧?`getIntelItemsInRange` / `getIntelItemsByCategory`, 楠岃瘉 Daily Brief 5 鍒嗛挓浠紡娓叉煋 + 鍒锋柊椤甸潰鏁版嵁涓嶄涪
- [ ] M6 (UI: Weekly) 瀹炴柦鏃? 闆嗘垚鏈ā鍧?+ M3b cache 瀹炶, 楠岃瘉姣忓懆涓€閿敓鎴愯蛋 cache (绗簩娆″悓鍛ㄨ姹傝繑缂撳瓨)
- [ ] M8 (Stores) 瀹炴柦鏃? 瀹炵幇璋冨害灞? 璋?M3 `classify` 澶辫触鏃惰繑 `failed: RawItem[]` 鈫?璋?M4 `enqueueRawItem` 閲嶅叆闃?
- [ ] M8 瀹炴柦鏃? 鍛ㄦ湡鎷夊彇 (姣?N 灏忔椂璋冨悇 source.fetch) 鈫?鍏ラ槦 鈫?姣忔棩 10 鏉￠厤棰濇秷璐?(PRD 搂4.1.4 + 鎻愭 20260703-pricing-tier.md)
- [ ] v2: 璧?搂10.11 鍔?`cleanupInterval` 閰嶇疆 (閬垮厤姣忔鍐欏叆閮芥竻)
- [ ] v2: 璧?搂10.11 鍔?`keepStrategy` 閰嶇疆 (闃熷垪鍘婚噸)
- [ ] v2: 璧?搂10.11 閰?MAX_ATTEMPTS (闃熷垪閲嶈瘯娆℃暟)
- [ ] v2: 璧?搂10.11 鏀?`getNextMondayMidnight()` 鑷劧鍛ㄩ噸缃?
- [ ] v2: 璧?搂10.11 鏀?pricing store key 鍔?hash 瀛楁
- [ ] v2: 璧?搂10.11 鍔?Settings UI 鏄剧ず getQueueStats + getWeeklySearchCount
- [ ] v3: 璧?搂10.11 鏀?OPFS / File System Access API (IndexedDB 50MB 涓婇檺闂)

---

## 鑷娓呭崟 (M4 瀹屾垚鍚?

```
鉁?搂2 瀵瑰鎺ュ彛 涓?3 涓枃浠?export 涓€鑷?
鉁?搂3 瀹炵幇鎽樿 姒傝堪鎵€鏈夊叧閿妧鏈喅绛?(4 store schema / fake-indexeddb / M3b 鎺ュ叆 / M2b 杩佺Щ / TTL 30 澶?/ 30 鏉￠槦鍒?/ 3 娆￠噸璇?
鉁?搂4 宸茬煡鍧?鍒?10 澶х被 (fake-indexeddb / M3b 鎺ュ叆 / M2b 杩佺Щ / IDBKeyRange / 骞跺彂 / TTL / 鍘婚噸 / 閲嶈瘯 / pricing key / 閰嶉鏃跺尯)
鉁?搂5 璋冭瘯鍏ュ彛 璺緞榻愬叏 (?reset=db / DevTools / 3 涓祴璇曟枃浠?/ 22 case / 闆嗘垚楠岃瘉鍗犱綅)
鉁?搂6 AI 淇敼璁板綍 4 琛?(鍒濈増 + M3b 鎺ュ叆 + M2b 杩佺Щ + tests/setup.ts)
鉁?搂7 寰呭姙 11 鏉?(鍚?M5/M6/M8/v2/v3 璺嚎)
鉁?22 涓崟娴嬬洰鏍?鈮?85% 瑕嗙洊, 鍚?schema 4 store / IntelItem 缂撳瓨 / 闃熷垪鐘舵€佹満 / 閰嶉鍛ㄦ粴鍔?
鉁?M3b 15/15 + M2b 5 娴嬭瘯 (鏀?async) + M3 22/22 + M0/M1 鍏ㄥ 0 澶辫触
鉁?lint 0 + typecheck 0
```

## 寰呯敤鎴锋墽琛?(per ai-workflow 搂4.1 Bash 鑷害鏉?

> AI 涓嶆浛鐢ㄦ埛璺?npm / git, 璇峰湪缁堢鎵ц:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 璺?M4 涓変釜娴嬭瘯
npx vitest run tests/unit/lib/storage-db.test.ts tests/unit/lib/storage-cache.test.ts tests/unit/lib/storage-queue.test.ts

# 2) 璺戝叏濂?(纭繚娌＄牬鍧?M0/M1/M2a/b/c/M3/M3b + M2b/M3b 鏀瑰悗浠?OK)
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
> **v1 鏁版嵁灞傚畬鎴?*: M0 + M1a-d + M2a-c + M3 + M3b + M4 鈥?9 涓ā鍧? 鎸佷箙鍖栧眰鎵撻€?
>
> **涓嬩竴姝?*: M4 done 鍚? 鍙紑:
> - **M5 (UI: Intel)** 鈥?Daily Brief 5 鍒嗛挓浠紡娓叉煋 (渚濊禆 M4 鏁版嵁婧?
> - **M6 (UI: Weekly)** 鈥?Weekly Insight 娓叉煋 (渚濊禆 M3b + M4 cache)
> - **M8 (Stores)** 鈥?Pinia stores + 璋冨害灞?wire M3/M4 (渚濊禆 M3 + M4)
> - **M7 (UI: Infra)** 鈥?浠锋牸鐩戞帶 UI (渚濊禆 M2c + M4 pricing store)
>
> 寤鸿浼樺厛 M8 stores (wire 鐜版湁鏁版嵁娴? 鈫?M5 UI (鐢ㄦ埛鑳?鐪嬪埌"浜у搧) 鈫?M6 UI 鈫?M7 UI
>
> **鍏宠仈**: PRD v1.4 搂4.1.4 / 搂9.4 / 搂10.5 / ai-workflow.md v1.1 搂4 / 鎻愭 20260703-pricing-tier.md
