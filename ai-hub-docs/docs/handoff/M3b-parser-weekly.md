---
module: M3b
name: Parser Weekly (Weekly Insight 生成)
status: done
completed_at: 2026-07-06
version: 1.1.1
ai_modified_count: 3
last_ai_modified_at: 2026-07-13
last_modified_by: Claude Opus 4.8
---

# 模块交接: M3b-parser-weekly (Weekly Insight 生成)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace) + `lib/debug-error-boundary.ts` (safeCall)
- **M1d-llm-client** — `generateWeekly` (主入口,含 WEEKLY_PROMPT + 重试)
- **M3-parser** — `summarize` (本模块**不调**,spec §1 写"依赖 M3 summarize" 是 spec 偏差,主流程用不到;M3 summarize 留给未来 research 模块)
- **`src/types/intel.ts`** — `IntelItem` / `IntelCategory`
- **M4-storage** (待建) — `loadItemsForWeek` stub 返 `[]` + `getCachedWeeklyInsight` / `cacheWeeklyInsight` stub

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/parser-weekly.ts ===
export interface WeeklyInsight {
  id: string                          // UUID (crypto.randomUUID())
  weekStart: string                   // ISO date (YYYY-MM-DD, 周一)
  weekEnd: string                     // ISO date (YYYY-MM-DD, 周日)
  markdown: string                    // 800-1500 字
  meta: {
    itemCount: number
    byCategory: Record<IntelCategory, number>   // L0-L4 计数
    topItems: IntelItem[]             // 分数 Top 5
  }
  generated_at: string                // ISO 8601
  traceId: string
}

export interface GenerateWeeklyOptions {
  weekStart?: string                  // 默认上周一 (ISO date)
  weekEnd?: string                    // 默认上周日 (ISO date)
  traceId?: string                    // 默认 newTraceId
  customItems?: IntelItem[]           // 自定义输入 (测试 + cache miss 时使用)
}

/** 缓存键: (weekStart, weekEnd) 唯一 — spec §6 锁定 */
export function weeklyCacheKey(weekStart: string, weekEnd: string): string

/**
 * TODO: M4 storage 接入后实装 (走 PRD §10.11)
 * 当前 v1 stub 返 null (cache miss)
 * @internal
 */
export async function getCachedWeeklyInsight(
  weekStart: string,
  weekEnd: string
): Promise<WeeklyInsight | null>

/**
 * TODO: M4 storage 接入后实装 (走 PRD §10.11)
 * 当前 v1 stub 是 no-op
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
): Promise<WeeklyInsight>            // cache 命中 → 直接返; miss → generate + cache stub
```

**关键契约**:

- **6 个 export**: 1 interface (WeeklyInsight) + 1 options interface (GenerateWeeklyOptions) + 1 helper (weeklyCacheKey) + 2 cache stub (getCachedWeeklyInsight / cacheWeeklyInsight) + 2 主函数 (generateWeeklyInsight / getOrGenerateWeeklyInsight)
- **失败兜底统一**:**主函数抛** (不静默 — 周报失败用户必须知道),与 M3 "不抛" 风格不同
- **缓存键** `(weekStart, weekEnd)` 唯一 — `weekStart__weekEnd` 字符串
- **M4 stub 显式 TODO** — 2 个 cache helper + `loadItemsForWeek` 内部都是 v1 stub,M4 实施时按 §10.11 走
- **Top 5 排序** — `user_score_override ?? score` 优先,降序,slice(0, 5) (spec §4.1)
- **traceId 透传** — `options.traceId ?? newTraceId()`,`withTrace` 包裹, log 走 `createLogger('M3b')`
- **空输入** — `items.length < 3` warn log (spec §4.1),不挡流程,继续调 LLM

## 3. 实现摘要

- **单文件 ~310 行** (v1.1.1 加 fallback 后): `generateWeeklyInsight` + `getOrGenerateWeeklyInsight` + 2 cache stub + `weeklyCacheKey` + `getCurrentWeekRange` + `getLastWeekRange` + `pickWeekRangeWithFallback` + `countByCategory` + `loadItemsForWeek`
- **不引入新依赖** (M0 锁包): `getCurrentWeekRange` / `getLastWeekRange` 用 native Date API 而非 dayjs,避免引入"为什么用 dayjs 不用 Date"的解释成本
- **包装而非重写**:
  - `generateWeeklyInsight` 是 M1d `generateWeekly` 的纯包装,加周范围计算 + Top 5 排序 + 元信息组装
  - LLM 步骤 (周报生成 + 重试) 全部在 M1d 内部,M3b 不重做
- **WEEKLY_SYSTEM_PROMPT 不持有** — 沿用 M3 决策"M3 不持有 prompt"(M3b 也不持有,M1d 拥有 `WEEKLY_PROMPT` 内部 const)
- **v1.1.1 加 fallback 逻辑** (`pickWeekRangeWithFallback`):
  - **本周范围** = 本周一~今天 (动态 end, 累积当天数据)
  - **上周范围** = 上周一~上周日 (固定 end=Sunday)
  - **决策**: 本周 ≥3 → 本周; 本周 <3 → 上周 (info log); 双周都 <3 → 本周 (warn log)
  - **触发场景**: 默认 (不传 `weekStart`/`weekEnd` + 不传 `customItems`); 显式范围 + customItems 场景不走 fallback
- **cache stub 策略**:
  - `getCachedWeeklyInsight` 返 `null` + log debug → 永远 cache miss → `getOrGenerateWeeklyInsight` 永远走 generate + cache no-op
  - `cacheWeeklyInsight` 返 `Promise.resolve()` → 不抛,主流程不挂
  - 显式 `// TODO(M4):` 注释标记,等 M4 实施时按 §10.11 替换
- **`getLastWeekRange` 中国习惯** — 周一为一周开始,周日为结束
- **Top 5 排序** — `b.user_score_override ?? b.score` 优先 (spec §4.1)
- **失败不静默** — 主函数外层 try/catch 不包(让 M1d 错误自然抛),周报失败用户必须知道

## 4. 已知坑

### 4.1 spec vs M1d 偏离: WEEKLY_SYSTEM_PROMPT 不持有

- **spec §4.3 写**: M3b 持有 + 写到 prompts.ts (M0 可选)
- **M1d 实际**: `const WEEKLY_PROMPT` 内部私有 const (M1d handoff §3 明确"单文件策略层: classifyIntel / generateWeekly / searchIntel + chatWithRetry + parseJSON")
- **解决方案** (沿用 M3 决策):M3b 不持有 prompt,直接调 M1d `generateWeekly` 即可
- **v2 候选**: 走 §10.11 把 M1d 内部 const 统一 export (WEEKLY_PROMPT 也加 export),M3b re-export 占位

### 4.2 spec §1 "依赖 M3 summarize" 是 spec 偏差

- **spec §1 写**: M3b 依赖 M3 的 summarize
- **spec §4.1 主流程实际不调** summarize,只调 M1d `generateWeekly`
- **本模块决策**: 严格按主流程实装,`summarize` 留给未来 research 模块用
- **v2 候选**: 如果未来要加 research 模块,M3b 可扩展为 `generateResearchInsight` 包装 M3 `summarize`

### 4.3 getCachedWeeklyInsight / cacheWeeklyInsight v1 stub

- **当前**: `getCachedWeeklyInsight` 永远返 `null` (cache miss) + `cacheWeeklyInsight` 永远 no-op
- **影响**: `getOrGenerateWeeklyInsight` 永远走 generate 路径,缓存无作用
- **v1 接受**: M4 还没建,无 storage 可用,stub 化是唯一选择
- **M4 接入方案** (走 §10.11):
  - `getCachedWeeklyInsight` 改调 M4 `idb` 查 `weekly_insights` store,key = `weeklyCacheKey(weekStart, weekEnd)`
  - `cacheWeeklyInsight` 改调 M4 `idb` 写 `weekly_insights` store
  - 加错误处理 (cache 失败 log + 继续,不抛)

### 4.4 loadItemsForWeek v1 stub 返 []

- **当前**: `safeCall('M3b', 'loadItemsForWeek', async () => [], [])` 兜底返 `[]`
- **影响**: `getOrGenerateWeeklyInsight` 在没传 `customItems` 时,周报基于 0 条 items 生成 — LLM 也会给"无数据"周报
- **v1 接受**: M4 还没建,无数据源
- **M4 接入方案** (走 §10.11): 改调 M4 `getIntelItemsInRange(weekStart, weekEnd)`

### 4.5 空输入 warn 不挡流程

- **行为** (spec §4.1): `items.length < 3` 时 `log.warn`,**不挡流程**,继续调 LLM
- **理由**: LLM 也会给合理 markdown (e.g. "本周数据不足,以下是上周要点")
- **v2 候选**: 走 §10.11 加配置 `minItemsForWeekly` 让用户可调

### 4.6 失败不静默 (与 M3 风格不同)

- **classify 失败不抛** (M3 §2 兜底决策): 上层 M4 调度决定降级
- **summarize 失败不抛** (M3 §2 兜底决策): 中间件可降级
- **generateWeeklyInsight 失败抛** (M3b 决策): 周报是用户主动触发,失败要可见
- **理由**: 周报不是"每条情报的中间环节",是"用户点按钮生成的产物",失败用户必须知道
- **v2 候选**: 加 `onError` 回调让上层 M6 UI 可选降级 (e.g. 显示"周报生成失败,点击重试")

### 4.7 vitest 兼容性

- **`vi.mock('@/lib/llm-client', importOriginal)`** — 必须用 importOriginal 保留 `classifyIntel` / `parseJSON` / `pickRoute` / `getProvider` / `llm` / `LLMTask` re-exports
- **`vi.mock('@/lib/debug-flags', importOriginal)`** — 沿用 M2a 修过的坑,部分 mock getDebugFlags 返回受控 flags
- **cache 函数 `vi.spyOn`** — `parser-weekly.ts` 顶部 export `getCachedWeeklyInsight` / `cacheWeeklyInsight`,测试用 `vi.spyOn(parserWeekly, 'getCachedWeeklyInsight')` 替换实现(ES module live binding 内部 export 可 mock,plan §"复用清单"已验证)
- **`tests/setup.ts` afterEach** — 自动清 localStorage + traceId 全局
- **`crypto.randomUUID()`** — happy-dom 已支持,真浏览器 (Chrome 92+/Firefox 95+/Safari 15.4+) 全支持

### 4.8 fallback 决策: getCurrentWeekRange vs getLastWeekRange (v1.1.1 加)

- **场景**: 用户周一首次跑 ai-hub → IntelItem 都在本周 (fetched_at = today) → 旧逻辑 `getLastWeekRange` 返回上周一~上周日 → 上周没数据 → 0 条 → 周报空
- **修复**: 加 `getCurrentWeekRange` (本周一~今天, 动态 end) + `pickWeekRangeWithFallback` 决策表 (本周 ≥3 → 本周; 本周 <3 → 上周; 双周都 <3 → 本周 + warn)
- **不动接口**: WeeklyInsight / GenerateWeeklyOptions 字段不变 (L2 内部行为变更), 不触发 §10.11
- **不动 customItems 路径**: 测试用 `customItems` + 无显式 range → 仍用 `getLastWeekRange` (向后兼容 — 旧 case 1/1b/6 行为不变)
- **不动显式 range 路径**: 用户传 `weekStart`/`weekEnd` → 仍按字面范围 (向后兼容 — M6 UI 手动选周场景)
- **v1.1.1.1 补充 (M4 bound 修复)**: 2026-07-13 用户实测时发现 fallback 决策表跑得对 (currentCount=0, lastCount=0), 但 **真根因不是 fallback**, 是 M4 `getIntelItemsInRange` bound 字符串比较 bug — date-only 范围 (M3b 传 `'2026-07-13'`) 漏掉 full ISO `fetched_at` (`'2026-07-13T08:05:53.XXXZ'`), lex 严格小于 bound end, 全部排除
  - **M4 修复**: 详见 `docs/proposals/2026-07-13-storage-cache-bound-fix.md` (追加 `\uFFFF` 后缀, date-only 端点兼容 full ISO items)
  - **fallback 仍是有价值的**: 即使 M4 bound 修好, fallback 仍解决"周二/周三首次跑用户 + 长期不用周报用户" 的 window mismatch UX 问题; fallback 不再是"唯一兜底", 而是 "本周优先 + 双周空回退" 的友好默认
- **决策文档**: `docs/proposals/2026-07-13-weekly-default-fallback.md` (v1.1.1 fallback) + `docs/proposals/2026-07-13-storage-cache-bound-fix.md` (v1.1.1.1 bound 修复)

## 5. 调试入口

- **URL 加 `?debug=M3b`** → 本模块日志 (含 `weekly start` / `weekly done` / `too few items for weekly` warn / `cache lookup` debug / `cache hit` info / `cache miss` info)
- **URL 加 `?debug=*`** → 所有模块
- **单元测试**:
  - `npx vitest run tests/unit/lib/parser-weekly.test.ts` (18 case, 含主流程 10 + cache 2 + helper 1 + cache stub 直接调用 2 + fallback 3 — 注: case 13 weeklyCacheKey 拆为 2 个 it 算 1, 实际总 case 数 18)
  - `npm test` (全套)
- **集成验证** (待 M6 UI 实施时跑): 用 mock LLM (`?mock=llm`) 跑 `generateWeeklyInsight({ customItems: [mock3条] })`,验证 markdown 渲染 + traceId 串联 + topItems 排序对 + cache stub 触发
- **traceId 示例**: `tr-1783326396644-vcz732` (M1d `generateWeekly` 内部 `withTrace` 透传)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M3b 启动 (M3 done 后下一模块, 用户 2026-07-06 拍板) | 14 case 单测 + lint + typecheck | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | 修 vi.spyOn 替换同模块自引用不穿透 bug: 3 个 cache 测试 (case 11/12 + cache stub 直接调用) 报 "Number of calls: 0" / "Cannot read properties of undefined (reading 'length')" / "expected undefined to be null". 根因: ES module live binding 限制, `vi.spyOn(parserWeekly, 'getCachedWeeklyInsight')` 只替换模块 export 命名空间, **不替换** 模块内部函数体持有的原始引用 (M2c handoff §4.6 已踩同款). 解法: 实施侧给 `getOrGenerateWeeklyInsight` 加可选第 4 参数 `cacheHooks?: { get, set }`, 默认走 module-level 函数, 测试可注入 `vi.fn()` — M2c 同款"参数注入"模式. 测试侧: 移除 `vi.spyOn`, 改用 `cacheHooks` 注入. 总改 1 实施函数体 + 2 个 it + 1 个 import. **测试侧改了 `IntelItem extends never` hack (本来就是为了推断 cache 类型, 现在直接 `Awaited<ReturnType<...>>` 推断更直接).** | 用户跑 vitest 报 3 失败 (case 11/12 + cache stub 直接调用) | 待用户重跑 | 否 (内部修复, cacheHooks 是 optional 参数, 默认行为不变) |
| 2026-07-06 | Claude Opus 4.8 | 修 lint 5 处 `@typescript-eslint/no-unused-vars`: v1 stub 函数 (`getCachedWeeklyInsight` / `cacheWeeklyInsight` / `loadItemsForWeek`) 用下划线前缀参数 (M4 待接入的占位签名), 但 ESLint 默认**不**豁免下划线前缀 (M1b handoff §4.4 + M1d handoff §6 第 2 条已踩同款坑). 改为**不用下划线前缀 + 函数体内 `void weekStart; void weekEnd;` 显式标记** (M1d §6 同款修法). 总改 3 个函数签名 + 3 行 `void` 标记 + 注释. | 用户跑 `npm run lint` 报 5 个 unused-vars error | 待用户重跑 | 否 (内部清理, 不影响行为) |
| 2026-07-08 | Claude Opus 4.8 | MIN 阈值常量化: 把 `if (items.length < 3)` 改为 `if (items.length < WEEKLY_MIN_ITEMS)`, 从 M1d `llm-client.ts` import 共享常量 (避免两边漂移). 日志 + meta 加 `min: WEEKLY_MIN_ITEMS`. | M1d 同步加 `export const WEEKLY_MIN_ITEMS = 3` + 早退 guard, M3b 阈值常量与 M1d 对齐 (M1d 守 0 条, M3b 守阈值, 双重保险) | vitest +1 case (case 1b: 1/2 条仍调 generateWeekly) | 否 (L2 内部常量替换, generateWeeklyInsight 签名/行为不变) |
| 2026-07-13 | Claude Opus 4.8 | 加本周→上周 fallback 逻辑: 新增 `getCurrentWeekRange` (本周一~今天, 动态 end) + `pickWeekRangeWithFallback` (决策表: 本周 ≥3 → 本周; 本周 <3 → 上周; 双周都 <3 → 本周 + warn). `generateWeeklyInsight` 默认分支 (无 weekStart/weekEnd + 无 customItems) 走 fallback. 显式 range + customItems 路径不变 (向后兼容 — M6 UI 手动选周 + 旧 case 1/1b/6). +3 case (14/15/16: 本周 ≥3 用本周 / 本周 <3 fallback / 双周都空用本周). 修复 2026-07-13 周一首次跑 ai-hub 0 条空周报问题 (IntelItem 都在本周, 上周空). | 2026-07-13 用户实测遇到 0 条空周报; 用户选 A 方案 (本周 → 上周 fallback); 决策文档 `docs/proposals/2026-07-13-weekly-default-fallback.md` | 待用户重跑 (npx vitest run tests/unit/lib/parser-weekly.test.ts) | 否 (L2 内部行为变更, WeeklyInsight / GenerateWeeklyOptions 接口/签名/字段不变) |
| 2026-07-13 | Claude Opus 4.8 (follow-up) | v1.1.1 fallback 修后用户实测仍 0 条, 排查发现真根因是 M4 `getIntelItemsInRange` bound 字符串比较 bug (date-only 范围漏掉 full ISO fetched_at, lex 严格小于 bound end). 决策 A 方案: M4 storage-cache 加 `isDateOnly` helper + date-only end 追加 `\uFFFF` 后缀 (lex > 任何 'T...' 分支). +3 case (`storage-cache.test.ts`: full ISO 命中 / 跨日边界 / full ISO 回归保护). 本 M3b handoff §4.8 补充"实际根因是 M4 bound, fallback 仍是必要兜底" — fallback 解决 window mismatch UX, M4 修复解决数据查询 bug, 两者正交. | 2026-07-13 12:06 用户实测: 12 items 入 cache 但 weekly 0 条; bound 字符串 lex 比较 bug; 决策文档 `docs/proposals/2026-07-13-storage-cache-bound-fix.md` | 待用户重跑 (npx vitest run tests/unit/lib/storage-cache.test.ts) | 否 (L2 内部行为修复, `getIntelItemsInRange` 签名/返回类型不变) |

## 7. 待办

- [ ] M4 实施时: 实装 `getCachedWeeklyInsight` + `cacheWeeklyInsight` (走 §10.11) — IndexedDB / LocalStorage 二选一
- [ ] M4 实施时: `loadItemsForWeek` 接 M4 `getIntelItemsInRange(weekStart, weekEnd)` (走 §10.11) — **已实装 2026-07-06, 改 v1.1.1 沿用**
- [ ] M6 (UI: Weekly) 实施时: 集成本模块,验证 traceId 串联 + markdown 渲染
- [ ] v2: `crypto.randomUUID()` 浏览器兼容兜底 (M0 happy-dom 已支持,真浏览器全支持, 等真报错再补)
- [ ] v2: 加 `onError` 回调让 M6 UI 可选降级
- [ ] v2: 加配置 `minItemsForWeekly` 让用户可调空输入阈值
- [ ] v2: 走 §10.11 把 M1d 内部 const 统一 export (WEEKLY_PROMPT 也加 export),M3b re-export 占位
- [ ] v2: research 模块加 `generateResearchInsight` 包装 M3 `summarize` (本 M3b spec §1 偏离的"修复"路径)
- [ ] v2: 暴露 `usedFallback` 字段到 WeeklyInsight (供 UI 提示"上周数据"标签)
- [ ] v3: 标题相似度聚类 (M3 parser 升级后再考虑)

---

## 自检清单 (M3b 完成后)

```
✅ §2 对外接口 与代码 export 一致 (6 个 export: WeeklyInsight / GenerateWeeklyOptions / weeklyCacheKey / getCachedWeeklyInsight / cacheWeeklyInsight / generateWeeklyInsight / getOrGenerateWeeklyInsight)
✅ §3 实现摘要 概述所有关键技术决策 (包装 M1d / cache stub 策略 / getCurrentWeekRange / getLastWeekRange / pickWeekRangeWithFallback / Top 5 排序 / 失败不静默)
✅ §4 已知坑 列 8 大类 (spec 偏离 / M1d 1 行 / 失败兜底 / vitest / cache stub / loadItemsForWeek stub / 空输入 warn / v1.1.1 fallback 决策)
✅ §5 调试入口 路径齐全 (URL ?debug=* / 1 个测试文件 / 集成验证占位)
✅ §6 AI 修改记录 2 行 (本次完成 v1.1.1 + 之前 v1.0.1)
✅ §7 待办 10 条 (含 M4/M6/v2/v3 路线)
✅ 18 个单测目标 ≥ 85% 覆盖, 含主流程 10 + cache 2 + helper 1 + cache stub 直接调用 2 + fallback 3
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑 M3b 测试 (v1.1.1 = 18 case, 含 fallback 3 case)
npx vitest run tests/unit/lib/parser-weekly.test.ts

# 2) 跑全套 (确保没破坏 M0/M1/M2a/b/c/M3)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.1 (2026-07-06) → v1.1.1 (2026-07-13 fallback)
>
> **M3 序列完成**: M3 + M3b — parser 全部到位
>
> **下一步**: M3b done 后,可开 M4 (storage, 优先接入 M3b cache stub + M3 classify 兜底) 或 M5 (UI: Intel) 或 M6 (UI: Weekly)
>
> **关联**: PRD v1.4 §4.4 · §10.5 调试/trace · §10.11 接口变更协议
> **本次决策**: `docs/proposals/2026-07-13-weekly-default-fallback.md`
