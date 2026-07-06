---
module: M2b
name: LLM 联网搜索数据源 (Minimax search + 3 模板)
status: done
completed_at: 2026-07-06
version: 1.0.0
ai_modified_count: 0
last_ai_modified_at: null
last_modified_by: Claude Opus 4.8
---

# 模块交接: M2b-sources-llm-search (LLM 联网搜索数据源)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace) + `lib/debug-error-boundary.ts` (safeCall) + `lib/debug-flags.ts` (getDebugFlags)
- **M1d-llm-client** — `searchIntel(req)` (强制 Minimax, 失败 → M1d 内部 warn + 抛)
- **M1b-llm-minimax** — 间接走 `searchIntel()`
- **`src/types/intel.ts`** — `RawItem` (复用)
- **`src/types/source.ts`** — `Source` / `SourceConfig` (M2a 已扩展)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/sources-search-templates.ts ===
export interface SearchTemplate {
  id: string
  description: string
  template: string                                // 人读模板
  buildQuery: (params: Record<string, string>) => string
  toRawItems: (results: SearchResult[], query: string) => RawItem[]
}

export const PRICE_CHANGE_TEMPLATE: SearchTemplate
export const OFFICIAL_ANNOUNCEMENT_TEMPLATE: SearchTemplate
export const WEEKLY_PRODUCT_TEMPLATE: SearchTemplate
export const searchTemplates: readonly SearchTemplate[]   // 3 个, 顺序固定

// === src/lib/sources-llm-search.ts ===
export const llmSearchSource: Source
export const llmSearchSourceConfig: SourceConfig

export interface LLMSearchSourceOptions {
  template: SearchTemplate
  params?: Record<string, string>
  maxResults?: number        // 默认 5
  traceId?: string
}

export async function searchByTemplate(opts: LLMSearchSourceOptions): Promise<RawItem[]>

// 循环依赖注入类型 (不引用 M3, 仅类型契约)
export type ParseFunction = (raw: RawItem[]) => Promise<unknown[]>

// 配额控制 (spec §4.4, 本周 20 次)
export function getWeeklySearchCount(): number
export function bumpWeeklySearchCount(): void
export function shouldTriggerSearch(): boolean
export function __resetWeeklyCount(): void     // 测试用
export const __WEEKLY_LIMIT: number            // 测试用

// re-exports for upper layer (M3 / M4 / M8)
export { getProvider } from '@/lib/llm-client'
export type { LLMTask } from '@/lib/llm-client'
```

**关键契约**:

- **3 个内置模板,id 固定**: `price-change` / `official-announcement` / `weekly-product` — 调度层按 id 引用,不要按实例 `===` 比较
- **`buildQuery(params)` 的 keys 由模板自己定义** — `price-change` 用 `vendor/model/date`, 其他两个用 `vendor`(甚至无参)
- **`toRawItems(results, query)` 把 SearchResult 转 RawItem** — `external_id` 加前缀 (`price-`/`announce-`/`weekly-`) 避免和其他源 URL 冲突; `meta` 字段固定含 `query` 与 `source_template`
- **`Source.fetch(since)` 默认跑 WEEKLY_PRODUCT_TEMPLATE** — 其他模板通过 `searchByTemplate({ template, params })` 显式调用
- **`Source.fetch` 触发守门**: 配额未满 → bumpWeeklySearchCount + 跑; 用完 → 返空 + warn 日志
- **`searchByTemplate` 失败不抛** — 走 safeCall,返回 `[]`;让调用方决定降级
- **`getProvider` / `LLMTask` re-export**: 让上层 (M3 parser / M8 stores) 只 import 一个模块

## 3. 实现摘要

- **2 个文件**: `sources-search-templates.ts` (3 模板) + `sources-llm-search.ts` (主入口 + Source 适配 + 配额)
- **不引入新依赖** (M0 锁包);周计数器走 localStorage 占位,M4 storage 实施后换 IndexedDB
- **循环依赖解法** (spec §4.1): 不 import M3;仅导出 `ParseFunction = (raw) => Promise<unknown[]>` 类型契约,M8 stores wire 时传入实际 parse 函数
- **失败降级链路**: `safeCall` 在 `searchByTemplate` 内层包;`searchIntel` 抛任何错 (TOKEN_EXPIRED / NETWORK / RATE_LIMIT) 都返回 `[]`,不影响整条数据链
- **traceId 透传**: `LLMSearchSourceOptions.traceId` 可选,不传则新建;`withTrace` 包裹整个 `searchIntel` 调用,日志链路内可见
- **mock 路径**: `/tests/mocks/sources/llm-search-mock.json` (RawItem[] 数组);与 M2a 同款,走 `getDebugFlags().mocks.sources`
- **配额上限 20/周** (spec §4.4 + PRD §9.4): `getWeeklySearchCount()` 读 `localStorage['ai-hub:llm-search:weekly-count']`,周滚动 (跨自然周清零);`__WEEKLY_LIMIT` 给测试用
- **失败也占用配额**: 设计选择 — `bumpWeeklySearchCount()` 在 `searchIntel` 调 *前* +1;失败也消耗 1 次本周配额,避免被攻击 (反复调失败不损耗) — 这是 spec 没明说但推荐的语义

## 4. 已知坑

### 4.1 循环依赖 (M2b ↔ M3)

- **结构**: M2b 输出 RawItem, M3 parser 输出 IntelItem;M3 又要 M2b 的原始输入
- **解法**: M2b 不 import M3, 仅暴露 `ParseFunction = (raw) => Promise<unknown[]>` 类型;`createLLMSearchSource(parseFn)` 在 spec §2 提到但当前实现里 `Source.fetch` 不直接调用 parse (因为接口必须返回 `RawItem[]`), 所以 parse 调用实际发生在 M8 stores wire 时
- **未来**: v2 实施 M8 时实现 `createLLMSearchSource(parseFn)` factory

### 4.2 Minimax search 是 LLM 编的 (幻觉)

- **风险**: `m2.7.search()` 返回的 SearchResult[] 其实是模型从 prompt 编出来的, 不是真搜索引擎 (M1b 没接真 web search)
- **缓解**: M3 parser 阶段二次过滤 (评分 < 5 的丢);`meta.query` 与 `source_template` 字段留 trace
- **影响**: 路径 B 的 raw 命中率低于路径 A (M2a 直接抓的);Path B 是 *兜底*, 路径 A 是 *主要*

### 4.3 配额限制

- **硬上限 20/周** (spec §4.4): 触发前 `shouldTriggerSearch()` 守门, 用完直接返 `[]` + warn 日志
- **v1 用 localStorage**: 多 tab 不同步, M4 实施时换 IndexedDB (共享)
- **测试期注意**: `__resetWeeklyCount()` 必须 `afterEach` 调,否则用例之间计数污染
- **失败也 +1**: 当前设计;若 spec 调整为"失败不计数"需走 §10.11

### 4.4 mock 与真请求的隔离

- **`?mock=sources=true` 路径**: `Source.fetch` 先检查 mock 开关,命中直接走 local JSON,**不计入配额** (避免 UI 测试刷爆周配额)
- **`searchByTemplate` 不读 mock**: 因为它是更低层 API, 直接发请求; 调用方 (M8) 若想 mock 应自己 stub `searchIntel`

### 4.5 spec 偏差

- **`createLLMSearchSource(parseFn)` factory 未实现**: spec §4.1 提到,但当前 `Source.fetch` 接口必须返回 `RawItem[]`,注入 parseFn 没意义。等 v2 抽 `Source.postProcess` 钩子时再补
- **`LLMSearchSourceOptionsNoTemplate` 在 spec 没列**: 我加了 templateId 字段但当前实现没用 (默认走 weekly-product);留给 v2 模板动态选择时用
- **`weekly-limit.test.ts` (spec §5 列的) 合并到主测试**: spec §8 实际交付物只列了 2 个测试文件 (llm-search + search-templates),weekly-limit 配额测试已并入 `sources-llm-search.test.ts` 的 `weekly quota` describe 块

### 4.6 vitest 兼容性

- **`vi.mock('@/lib/llm-client')` 必须 importOriginal**: M2b 还要 re-export `getProvider` 与 `LLMTask`,不能整体替换
- **`vi.mock('@/lib/debug-flags')` 漏 export bug**: 同 M2a, M1d/M2a 修复后这个 module 沿用 importOriginal 模式
- **`localStorage` 受 `tests/setup.ts` afterEach 清**: 配额测试依赖 `__resetWeeklyCount()`,但 setup 全清也兜底

## 5. 调试入口

- **URL 加 `?debug=M2b`** → 本模块日志 (含 `search start` / `search done` / `search failed` / `weekly quota exceeded` warn / mock mode) 写到 console + `localStorage['ai-hub:logs:M2b']`
- **URL 加 `?debug=*`** → 所有模块全开
- **URL 加 `?mock=sources`** → 所有 sources (M2a + M2b) 走本地 mock,不调真 Minimax
- **单元测试**:
  - `npx vitest run tests/unit/lib/sources-search-templates.test.ts` (3 模板的 buildQuery + toRawItems)
  - `npx vitest run tests/unit/lib/sources-llm-search.test.ts` (主入口 + 配额 + Source.fetch)
  - `npm test` (全套, 含 M0/M1/M2a)
- **集成验证** (待 M8 实施时跑): 用真 Minimax key 跑 `searchByTemplate({ template: WEEKLY_PRODUCT_TEMPLATE })`, 确认 traceId 串联 + raw item 字段对得上 `RawItem` schema
- **traceId 示例**: `tr-1783317901110-32bml2` (链路内,与 M1d/M1b/M1c 风格一致)
- **覆盖报告**: `searchByTemplate` + 配额 + Source.fetch 覆盖目标 ≥ 85%

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M2b 启动 | 2 套单测 + lint + typecheck | 否 (新建) |

## 7. 待办

- [ ] M3 实施时: 用 M1d `classifyIntel({ items: searchByTemplate(...) })` 跑路径 B, 验证 score/summary 二次过滤有效
- [ ] M4 实施时: `localStorage` 配额计数器换 IndexedDB (multi-tab 共享)
- [ ] M8 实施时: 实装 `createLLMSearchSource(parseFn)` factory, wire 上 M3 parser
- [ ] v2: 加 `LLMSearchSourceOptionsNoTemplate.templateId` 让 Source.fetch 支持多模板切换
- [ ] v2: 接入真 web search (Minimax m2.7 之外的源,如 Tavily / Brave Search API) — 当前 m2.7.search 是 LLM 编造,幻觉多
- [ ] v2: streaming 搜索结果 (Minimax 支持 stream)
- [ ] v3: 周配额可配置 (从 Settings UI 调整,从 config store 读)

---

## 自检清单 (M2b 完成后)

```
✅ §2 对外接口 与 2 个文件 export 一致
✅ §3 实现摘要 概述关键技术决策 (循环依赖解法 / safeCall / traceId / mock 路径)
✅ §4 已知坑 列 6 大类 (循环 / 幻觉 / 配额 / mock / spec 偏差 / vitest)
✅ §5 调试入口 路径齐全 (URL ?debug=* / ?mock=sources / 2 个测试文件)
✅ §6 AI 修改记录 1 行 (本次完成)
✅ §7 待办 7 条 (含 M3/M4/M8/v2/v3 路线)
✅ 2 套单测目标 ≥ 85% 覆盖, 含 mock path / 失败降级 / 配额守门 / traceId 透传
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑本模块 2 个测试
npx vitest run tests/unit/lib/sources-llm-search.test.ts tests/unit/lib/sources-search-templates.test.ts

# 2) 跑全套测试 (确保没破坏 M0/M1/M2a)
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
> **下一步**: M2b 完成 → M2 序列仅剩 **M2c-sources-pricing** (LLM 价格监控)
>
> **关联**: PRD v1.4 §8.2 路径 B · §9.4 配额限制 · §10.5 调试/trace · §10.11 接口变更协议
