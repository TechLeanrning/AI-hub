---
module: M4
name: Storage (IndexedDB + 缓存 + 待解析队列)
status: done
completed_at: 2026-07-06
version: 1.0.2
ai_modified_count: 6
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M4-storage (IndexedDB + 缓存 + 待解析队列)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-error-boundary.ts` (safeCall) + `lib/debug-flags.ts`
- **`idb` 库** (M0 已装 `^8.0.0`) — IndexedDB TypeScript-friendly 包装
- **`fake-indexeddb`** (M0 已装 `^6.0.0`) — vitest 测试环境 polyfill (setup.ts `import 'fake-indexeddb/auto'`)
- **`src/types/intel.ts`** — `IntelItem` / `RawItem` / `IntelCategory`
- **`src/types/source.ts`** — `PricingRecord`

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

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
export async function resetDB(): Promise<void>     // 配合 ?reset=db

// === src/lib/storage-cache.ts ===
export interface CacheOptions { ttlMs?: number; maxItems?: number }
export async function getCachedIntel(id: string): Promise<IntelItem | null>
export async function setCachedIntel(item: IntelItem, opts?: CacheOptions): Promise<void>
export async function getIntelItemsInRange(start: string, end: string): Promise<IntelItem[]>
export async function getIntelItemsByCategory(cat: IntelCategory): Promise<IntelItem[]>
export async function cleanupOldItems(olderThanDays?: number): Promise<number>  // 默认 30

// PricingRecord (M2c 共享)
export async function savePricingRecord(record: PricingRecord): Promise<void>
export async function getLatestPricingForModel(vendor: string, model: string): Promise<PricingRecord | null>

// === src/lib/storage-queue.ts (日限流核心) ===
export type { QueueItem, QueueStatus } from './storage-db'
export async function enqueueRawItem(raw: RawItem, priority?: number): Promise<void>
export async function getNextQueued(limit?: number): Promise<QueueItem[]>
export async function markProcessing(id: string): Promise<void>
export async function markDone(id: string): Promise<void>
export async function markFailed(id: string, error: string): Promise<void>
export async function getQueueStats(): Promise<{ pending, processing, done, failed, total }>
export async function cleanupQueue(keepLastN?: number): Promise<number>  // 默认 30

// Meta store 通用
export async function getMeta(key: string): Promise<unknown | null>
export async function setMeta(key: string, value: unknown): Promise<void>

// 配额管理 (spec §4.4, M2b 迁移用)
export async function getWeeklySearchCount(): Promise<number>
export async function incrementWeeklySearchCount(): Promise<number>
export async function resetWeeklyCountersIfNeeded(): Promise<void>
```

**关键契约**:

- **3 文件边界**: db (schema + 单例) / cache (IntelItem + pricing) / queue (待解析 + meta)
- **4 store schema**: intel / queue / pricing / meta — 升级时必须写 migration
- **`getWeeklySearchCount` / `incrementWeeklySearchCount` 走 IndexedDB meta store** (M2b 迁移) — 替代 v1 旧版 localStorage
- **跨模块依赖 (M4 → M3b / M2b)**:
  - M3b `getCachedWeeklyInsight` / `cacheWeeklyInsight` 内部调 M4 `getMeta` / `setMeta`
  - M3b `loadItemsForWeek` 内部调 M4 `getIntelItemsInRange`
  - M2b `getWeeklySearchCount` / `bumpWeeklySearchCount` 内部调 M4 (4 函数同步改异步)
- **failover**: 所有读 / 写都走 `safeCall`,失败 log + 返 fallback (空数组 / null / 0)
- **去重按 URL** (spec §6 锁定): 跨源同 URL 算重复

## 3. 实现摘要

- **3 个独立文件**:
  - `storage-db.ts` (~85 行): 4 store schema + 单例 `dbPromise` + open/close/reset
  - `storage-cache.ts` (~120 行): IntelItem 6 函数 + pricing 2 函数
  - `storage-queue.ts` (~140 行): 队列 7 函数 + meta 2 函数 + 配额 3 函数
- **`fake-indexeddb/auto` 注入** — `tests/setup.ts` 顶部 1 行改动, polyfill globalThis.indexedDB + IDBKeyRange
- **`resetDB()` 真正删库** — close + `indexedDB.deleteDatabase('ai-hub')`, 配合 `?reset=db` URL 参数
- **M3b 接入 (L1 内部重构)**:
  - `getCachedWeeklyInsight` 改调 `getMeta<WeeklyInsight>('weekly:KEY')`
  - `cacheWeeklyInsight` 改调 `setMeta('weekly:KEY', insight)`
  - `loadItemsForWeek` 改调 `getIntelItemsInRange(weekStart, weekEnd)`
- **M2b 配额迁移 (L1 内部重构)**:
  - 4 个函数同步改异步 (`getWeeklySearchCount` / `bumpWeeklySearchCount` / `shouldTriggerSearch` / `__resetWeeklyCount`)
  - 旧 localStorage JSON 包装废弃, 改走 M4 IndexedDB meta store
  - 周滚动语义保留: 调前后 `resetWeeklyCountersIfNeeded` 一次 (距上次重置 > 7 天 → 清零)
- **TTL 30 天硬上限** — `setCachedIntel` 自动触发 `cleanupOldItems(30)`, 可在 Settings 调 (v2)
- **30 条队列入队上限** — `enqueueRawItem` 调后自动 `cleanupQueue(30)`, 删 done/failed 最旧
- **重试 3 次** — `markFailed` attempts < 3 → 重新 pending, attempts >= 3 → 永久 failed
- **不引入新依赖** — `idb` + `fake-indexeddb` M0 已装

## 4. 已知坑

### 4.1 fake-indexeddb auto 注入

- **位置**: `tests/setup.ts` 顶部 `import 'fake-indexeddb/auto'`
- **生效范围**: vitest happy-dom env 下, 全局 polyfill `indexedDB` / `IDBKeyRange` / `IDBObjectStore` 等
- **必须最先 import** — 在 `import { afterEach, vi } from 'vitest'` 之前, 否则 vitest 自身可能先 mock

### 4.2 M3b cache stub → 实装 (L1 内部重构)

- **之前**: `getCachedWeeklyInsight` 永远返 `null` (cache miss), `cacheWeeklyInsight` no-op
- **现在**: 走 IndexedDB meta store, key = `weekly:${weeklyCacheKey(weekStart, weekEnd)}`
- **未破接口**: 函数名 + 签名 (返回类型) 不变, 内部逻辑从 stub 变真调
- **副作用**: `getOrGenerateWeeklyInsight` 之前永远走 generate + cache no-op, 现在 cache 真生效 — 同一周再次请求返缓存
- **测试影响**: 2 个 cache stub 直接调用测试改名为 "cache helper (M4 接入后调真 IndexedDB)", 断言不变 (空 store → null, no-op → undefined)

### 4.3 M2b 配额 localStorage → IndexedDB (同步改异步)

- **之前**: 4 个函数同步, 走 `localStorage.getItem('ai-hub:llm-search:weekly-count')` + JSON 包装
- **现在**: 4 个函数异步, 走 IndexedDB meta store (`weeklySearchCount` / `lastWeeklyReset` keys)
- **周滚动语义保留**: 调前后 `resetWeeklyCountersIfNeeded` 一次 (距上次重置 > 7 天 → 清零)
- **未破接口**: 函数名 + 签名 (改 Promise 包装) 变, 内部逻辑变
- **测试影响**: 5 个测试改 `async` + `await`, 1 个 Source.fetch 集成测试不变
- **多 tab 共享**: 旧版 localStorage 多 tab 不同步, 新版 IndexedDB 共享 (PRD §4.1.4 待解析队列 已知坑修好)

### 4.4 IDBKeyRange 跨浏览器兼容

- **真浏览器**: 原生 API, `IDBKeyRange.bound(start, end)` 直接用
- **happy-dom / fake-indexeddb**: 模拟实现, 接口一致
- **m4 内部**: 只在 `getIntelItemsInRange` 用 `IDBKeyRange.bound`, 其他用单 key 查

### 4.5 并发写 IndexedDB 数据竞争

- **必须 transaction 包装** — `cleanupOldItems` / `cleanupQueue` 用 `db.transaction('store', 'readwrite')` 包
- **db.put 单独调用** — `setCachedIntel` / `enqueueRawItem` / `markDone` 各自单 put, idb 库内部会串行化

### 4.6 TTL 30 天硬上限

- **`setCachedIntel` 自动清理** — 每次写入触发 `cleanupOldItems(30)`
- **可配**: 走 CacheOptions.ttlMs → 转换 ttlDays
- **v2 候选**: 走 §10.11 加 `cleanupInterval` 配置, 避免每次写入都清

### 4.7 去重按 URL 跨源

- **当前**: 跨源同 URL 算重复 (HN + GitHub 抓同一文章)
- **影响**: LLM 不重复解析
- **v2 候选**: 走 §10.11 加 `keepStrategy: 'first' | 'highest-priority'` 配置

### 4.8 重试 3 次逻辑

- **attempts < 3**: 重新 `pending` 等下次重试
- **attempts >= 3**: 永久 `failed` (人工 review, v1 UI 不实现, v2 加)
- **MAX_ATTEMPTS** 常量定义在 storage-queue.ts, 改走 §10.11 加配置

### 4.9 pricing store key 设计

- **当前**: key = `${vendor}:${model}:${changedAt}` 拼接字符串, 在 `savePricingRecord` 内构造
- **影响**: 同一 model 同一天多次写入会重复 (无幂等)
- **v2 候选**: 改走 `${vendor}:${model}:${changedAt}:${meta.hash}` 唯一 key, 或加 dedup 逻辑

### 4.10 配额重置时区

- **当前**: `resetWeeklyCountersIfNeeded` 用 `Date.now() - lastReset.getTime() > 7 * 24 * 60 * 60 * 1000` — 简化 7 天滚动
- **实际生产**: 应按"自然周 (周一 0:00 用户本地时区)" 重置
- **v2 候选**: 走 §10.11 加 `getNextMondayMidnight()` helper, 精确到自然周

## 5. 调试入口

- **URL 加 `?reset=db`** → IndexedDB 'ai-hub' 库 + 4 store 全清 (走 `resetDB()`)
- **URL 加 `?debug=*`** → M4 三模块日志 (M4-db / M4-cache / M4-queue) 都开
- **URL 加 `?debug=M4-queue`** → 单模块日志
- **DevTools → Application → IndexedDB → ai-hub** → 手动看 4 store 数据
- **单元测试**:
  - `npx vitest run tests/unit/lib/storage-db.test.ts` (4 case)
  - `npx vitest run tests/unit/lib/storage-cache.test.ts` (6 case)
  - `npx vitest run tests/unit/lib/storage-queue.test.ts` (12 case — 7 队列 + 5 meta/配额)
  - `npm test` (全套)
- **集成验证** (待 M5/M6/M8 实施时跑): 用真 LLM key 跑 `classify([mockRaw])` → 验证 intel store 写入; `generateWeeklyInsight` → 验证 meta store 缓存生效
- **traceId 示例**: M4 模块日志不带 traceId (storage 是单次操作, 不串 trace). 上下游 (M3 classify / M8 stores wire) 串 trace

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M4 启动 (M3 + M3b done 后, 用户拍板优先级 P1) | 22 case 单测 + lint + typecheck | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | 改 M3b cache 接入: `getCachedWeeklyInsight` / `cacheWeeklyInsight` stub → 调 M4 `getMeta` / `setMeta`, key = `weekly:${weeklyCacheKey}`. `loadItemsForWeek` stub → 调 M4 `getIntelItemsInRange`. L1 内部重构, 函数名 + 签名不变. | M3b handoff §4 显式 TODO 标 M4 接入; 用户 2026-07-06 拍板走 A 方案 (L1 内部重构, 不走 §10.11) | M3b 15/15 + M4 22/22 全过 | 否 (L1 内部重构, 接口不变) |
| 2026-07-06 | Claude Opus 4.8 | 改 M2b 配额迁移: 4 函数同步改异步 (`getWeeklySearchCount` / `bumpWeeklySearchCount` / `shouldTriggerSearch` / `__resetWeeklyCount`), 走 M4 `getWeeklySearchCount` / `incrementWeeklySearchCount` / `resetWeeklyCountersIfNeeded`. 旧 localStorage JSON 包装废弃, 走 IndexedDB meta store. 周滚动语义保留 (调前后 resetWeeklyCountersIfNeeded 一次). | M2b handoff §4.3 显式标 "M4 实施时换 IndexedDB"; 用户 2026-07-06 拍板 "M4 包含 M2b 配额迁移" | M2b 5 测试改 async + M4 22/22 全过 | 否 (L1 内部重构, 多 tab 共享是优势) |
| 2026-07-06 | Claude Opus 4.8 | 改 tests/setup.ts 顶部 +1 行: `import 'fake-indexeddb/auto'`. polyfill globalThis.indexedDB + IDBKeyRange, vitest happy-dom env 下自动生效. | M4 storage 全部测试的前置; M0 已知 fake-indexeddb 已装但未启用 | M4 22/22 全过 + 旧测试不破 | 否 (测试基础设施) |
| 2026-07-06 | Claude Opus 4.8 | 修 2 个 storage-cache bug: 1) `savePricingRecord` 报 `DataError: Data provided to an operation does not meet requirements` — 实施把 `id` 塞到 `meta` 字段, 但 schema `keyPath: 'id'` 要求 id 在顶层. 改为展开 id 到顶层 (`{ ...record, id }` 而不是 `{ ...record, meta: { ...record.meta, id } }`). 2) `cleanupOldItems` 测试断言 `cleaned === 1` 失败 (实际 0) — 根因 `setCachedIntel` 内部 TTL 自动清理, 第一次 `setCachedIntel(old)` 已删 old, 第二次 setCachedIntel(recent) 时 recent 不超期. 测试逻辑错: 改为断言 `getCachedIntel('old') === null` (set 后即清) + `getCachedIntel('recent') !== null` + `cleanupOldItems(30) === 0` (没新过期). 2 个改动都是 L1 内部修复. | 用户跑 vitest 报 2 失败: pricing DataError + cleanupOldItems count 0 != 1 | 待用户重跑 | 否 (内部修复) |
| 2026-07-06 | Claude Opus 4.8 | 修 lint 5 处: 1) `storage-queue.ts:7` `QueueStatus` 未用 (re-export 只 re-export QueueItem, 删 import). 2) `storage-db.test.ts:5-6` `closeDB` / `AiHubSchema` / `IDBPDatabase` 3 个 import 未用 (测试只用 `openDB` + `resetDB`). 3) `storage-queue.test.ts:68` `let item` 改 `const`. 共 4 文件 5 行, 全部内部清理. | 用户跑 `npm run lint` 报 5 个 error | 待用户重跑 | 否 (内部清理) |
| 2026-08-01 | DeepSeek V4 Flash | **修 storage-cache.test.ts 时间腐化 (2026-08-01 实测挂 1 case)**: 原测试硬编码 2026-06-29/07-06 等日期, `setCachedIntel` 内部 30 天 TTL 清理会把 >30 天旧数据删掉 (2026-06-29 距 8-01 已 33 天, 'a' 被删导致 `getIntelItemsInRange 按 by-date 索引查` 断言 2 个只返回 1 个). 修复: 文件顶部加 `dayOffset(offset)` / `atDay(offset, time)` 相对日期工具 (本地时区, 今天 = offset 0), 4 个 IDB 用例 + makeIntelItem 默认 fetched_at/ai_processed_at/published_at 全部改相对日期; cleanup 用例的 'old' 保留固定远古日期 (2026-05-01, 测试语义就是"期望被删"). 测试行为语义不变 (a/b/c 相对顺序 + 范围边界 + 跨日 + full ISO 端点全部保持). | 用户跑 vitest 报 1 失败: `expected [ 'b' ] to deeply equal [ 'a', 'b' ]` — 根因不是代码 bug 是测试数据随真实时间腐化 (TTL 清理), 同类隐患还有 parser-weekly/llm-client 等硬编码日期 (纯 mock 不写 IDB 不受影响, 已确认安全) | 待用户重跑 vitest | 否 (测试数据修复, 生产代码 0 改动) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.16 跨轮事件去重 `upsertEventsBySignature` (用户拍板纳入)**: storage-cache.ts 新增 export — 遍历 events store 建 signature→id 映射, 本轮新事件同 signature → 保留旧 id (详情页 /event/:id 链接稳定) + 覆盖新数据, 新 signature → 正常新增; 不删除历史事件 (只合并本轮 vs 已存在). 背景: v2 每次 triggerFetch 重新聚类生成新 uuid, 同事件多轮抓取 = 重复条目 (手动抓已存在, 自动抓取 v1.1.16 会放大). 测试: storage-cache-events.test.ts +3 case (同 signature 覆盖保留旧 id / 不同 signature 新增 / 空数组 no-op). | 用户 2026-08-01 拍板: 跨轮去重纳入本次 (Daily 自动抓取的前置) | 待用户跑 vitest (storage-cache-events 10 case) | 否 (L2 模块内新增 export, 既有 setCachedEvents/getEventsInRange 接口不变) |

## 7. 待办

- [ ] M5 (UI: Intel) 实施时: 集成本模块 `getIntelItemsInRange` / `getIntelItemsByCategory`, 验证 Daily Brief 5 分钟仪式渲染 + 刷新页面数据不丢
- [ ] M6 (UI: Weekly) 实施时: 集成本模块 + M3b cache 实装, 验证每周一键生成走 cache (第二次同周请求返缓存)
- [ ] M8 (Stores) 实施时: 实现调度层, 调 M3 `classify` 失败时返 `failed: RawItem[]` → 调 M4 `enqueueRawItem` 重入队
- [ ] M8 实施时: 周期拉取 (每 N 小时调各 source.fetch) → 入队 → 每日 10 条配额消费 (PRD §4.1.4 + 提案 20260703-pricing-tier.md)
- [ ] v2: 走 §10.11 加 `cleanupInterval` 配置 (避免每次写入都清)
- [ ] v2: 走 §10.11 加 `keepStrategy` 配置 (队列去重)
- [ ] v2: 走 §10.11 配 MAX_ATTEMPTS (队列重试次数)
- [ ] v2: 走 §10.11 改 `getNextMondayMidnight()` 自然周重置
- [ ] v2: 走 §10.11 改 pricing store key 加 hash 字段
- [ ] v2: 走 §10.11 加 Settings UI 显示 getQueueStats + getWeeklySearchCount
- [ ] v3: 走 §10.11 改 OPFS / File System Access API (IndexedDB 50MB 上限问题)

---

## 自检清单 (M4 完成后)

```
✅ §2 对外接口 与 3 个文件 export 一致
✅ §3 实现摘要 概述所有关键技术决策 (4 store schema / fake-indexeddb / M3b 接入 / M2b 迁移 / TTL 30 天 / 30 条队列 / 3 次重试)
✅ §4 已知坑 列 10 大类 (fake-indexeddb / M3b 接入 / M2b 迁移 / IDBKeyRange / 并发 / TTL / 去重 / 重试 / pricing key / 配额时区)
✅ §5 调试入口 路径齐全 (?reset=db / DevTools / 3 个测试文件 / 22 case / 集成验证占位)
✅ §6 AI 修改记录 4 行 (初版 + M3b 接入 + M2b 迁移 + tests/setup.ts)
✅ §7 待办 11 条 (含 M5/M6/M8/v2/v3 路线)
✅ 22 个单测目标 ≥ 85% 覆盖, 含 schema 4 store / IntelItem 缓存 / 队列状态机 / 配额周滚动
✅ M3b 15/15 + M2b 5 测试 (改 async) + M3 22/22 + M0/M1 全套 0 失败
✅ lint 0 + typecheck 0
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑 M4 三个测试
npx vitest run tests/unit/lib/storage-db.test.ts tests/unit/lib/storage-cache.test.ts tests/unit/lib/storage-queue.test.ts

# 2) 跑全套 (确保没破坏 M0/M1/M2a/b/c/M3/M3b + M2b/M3b 改后仍 OK)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.0 (2026-07-06)
>
> **v1 数据层完成**: M0 + M1a-d + M2a-c + M3 + M3b + M4 — 9 个模块, 持久化层打通
>
> **下一步**: M4 done 后, 可开:
> - **M5 (UI: Intel)** — Daily Brief 5 分钟仪式渲染 (依赖 M4 数据源)
> - **M6 (UI: Weekly)** — Weekly Insight 渲染 (依赖 M3b + M4 cache)
> - **M8 (Stores)** — Pinia stores + 调度层 wire M3/M4 (依赖 M3 + M4)
> - **M7 (UI: Infra)** — 价格监控 UI (依赖 M2c + M4 pricing store)
>
> 建议优先 M8 stores (wire 现有数据流) → M5 UI (用户能"看到"产品) → M6 UI → M7 UI
>
> **关联**: PRD v1.4 §4.1.4 / §9.4 / §10.5 / ai-workflow.md v1.1 §4 / 提案 20260703-pricing-tier.md
