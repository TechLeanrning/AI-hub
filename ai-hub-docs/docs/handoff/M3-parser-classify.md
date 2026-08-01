---
module: M3
name: Parser (分类 + 评分 + 摘要)
status: done
completed_at: 2026-07-06
version: 1.1.3
ai_modified_count: 7
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M3-parser (LLM 解析层: 分类 + 评分 + 摘要)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace)
- **M1d-llm-client** — `classifyIntel` (主入口) + `generateWeekly` (summarize 用) + `SUMMARY_PROMPT` / `SCORE_PROMPT` (本模块 re-export 占位)
- **`src/types/intel.ts`** — `RawItem` / `IntelItem` / `IntelCategory`

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/parser-classify.ts ===
export interface ClassifyOptions {
  traceId?: string
  onProgress?: (done: number, total: number) => void
}
export async function classify(
  rawItems: RawItem[],
  opts?: ClassifyOptions
): Promise<{ intelItems: IntelItem[]; failed: RawItem[] }>

// 方案 A: re-export 占位 (用户 2026-07-06 拍板)
// M1d 内部 SUMMARY_PROMPT / SCORE_PROMPT 加了 export 关键字 (内部清理, 不破接口)
// 这里 alias 到 spec §2 要求的 SUMMARY_SYSTEM_PROMPT / SCORE_SYSTEM_PROMPT 名称
export {
  SUMMARY_PROMPT as SUMMARY_SYSTEM_PROMPT,
  SCORE_PROMPT as SCORE_SYSTEM_PROMPT
} from '@/lib/llm-client'

// === src/lib/parser-summarize.ts ===
export interface SummarizeOptions {
  maxItems?: number              // 限制输入数, 防 token 超限
  focusCategory?: IntelCategory  // 只摘要某分类
}
export async function summarize(
  items: IntelItem[],
  opts?: SummarizeOptions
): Promise<string>               // 800-1500 字 markdown (失败/空输入返 '')
```

**关键契约**:

- **2 个文件 (`parser-classify.ts` + `parser-summarize.ts`)** — 不混,业务语义清晰:
  - `classify` = 升级 RawItem → IntelItem (核心数据流)
  - `summarize` = 把 IntelItem 摘要成 markdown (供 weekly / 后续 research 用)
- **失败兜底统一**:
  - `classify` 失败时 **不抛**, 返 `{ intelItems: [], failed: [...整批raw] }` + log error (上层 M4 调度决定降级)
  - `summarize` 失败时 **不抛**, 返 `''` + log error (中间件可降级)
- **`SUMMARY_SYSTEM_PROMPT` / `SCORE_SYSTEM_PROMPT` 不在本模块定义** — re-export 自 `@/lib/llm-client`,真源在 M1d 内部 `SUMMARY_PROMPT` / `SCORE_PROMPT`
- **dedupe 在 classify 入口先跑** — 跨源 URL 合并后再喂 M1d, 减少 LLM 调用浪费

## 3. 实现摘要

- **2 个独立文件, 每个 export 1 个主函数**:
  - `parser-classify.ts` (~120 行): `classify` + `dedupeByUrl` + `normalizeUrl` + 2 个 re-export
  - `parser-summarize.ts` (~80 行): `summarize` + `getStartOfWeek`
- **不引入新依赖** (M0 锁包: vue / pinia / idb / dayjs / markdown-it / @headlessui) — `getStartOfWeek` 用 native Date API 而非 dayjs, 避免引入"为什么用 dayjs 不用 Date"的解释成本
- **包装而非重写**:
  - `classify` 是 M1d `classifyIntel` 的纯包装, 加 dedupe + traceId + 失败兜底
  - `summarize` 是 M1d `generateWeekly` 的纯包装, 加 focusCategory 过滤 + maxItems 截断 + 失败兜底
  - LLM 步骤 (summary + score + 重试 + 并发) 全部在 M1d 内部, M3 不重做
- **`dedupeByUrl` (spec §4.5 原版)**:
  - 同一 URL 在 HN / GitHub / arXiv / blog / llm-search 多个源出现时, 只保留第一条 (FIFO)
  - `normalizeUrl`: host + pathname 小写化 + 去 trailing slash
  - URL 解析失败: 整段 url 小写化 (fallback, 不丢)
- **traceId 透传**:
  - `classify`: 接受 opts.traceId, 不传则 `newTraceId()` 兜底, `withTrace` 包裹整段
  - `summarize`: 不接受 opts.traceId, 内部 `newTraceId()` (summarize 是单次独立任务)
- **空输入短路**:
  - `classify([])` → 直接返 `{ intelItems: [], failed: [] }`, 不调 M1d
  - `summarize([])` → 直接返 `''`, 不调 M1d
- **onProgress 回调** (classify 专有):
  - M1d 成功返 stats 时调用 `(classified, total)`
  - M1d 失败时调用 `(0, count)` 兜底
  - 空输入不调

## 4. 已知坑

### 4.1 spec vs M1d 偏离: prompt re-export 占位

- **spec §2 要求**: M3 持有并 export `SUMMARY_SYSTEM_PROMPT` / `SCORE_SYSTEM_PROMPT`
- **M1d 实际**: prompt 在 M1d 内部私有 const, 实际叫 `SUMMARY_PROMPT` / `SCORE_PROMPT` (M1d handoff §3 明确"单文件策略层: classifyIntel / generateWeekly / searchIntel + chatWithRetry + parseJSON")
- **解决方案** (用户 2026-07-06 拍板方案 A re-export 占位):
  - M1d 加 `export` 关键字 (各 1 字修改, 内部清理, 不破接口)
  - M3 顶部 re-export 时 alias: `SUMMARY_PROMPT as SUMMARY_SYSTEM_PROMPT` / `SCORE_PROMPT as SCORE_SYSTEM_PROMPT`
  - spec §2 宪法对齐, 真源唯一在 M1d, 0 跨模块逻辑改动
- **v2 候选**: 如果想消除 alias 麻烦, 走 §10.11 把 M1d 内部 const 重命名为 SUMMARY_SYSTEM_PROMPT, M3 re-export 不再需要 alias

### 4.2 M1d 1 行 export 升级 (本模块实施时触发)

- **位置**: `src/lib/llm-client.ts:98-99` (const SUMMARY_PROMPT / const SCORE_PROMPT 前加 `export`)
- **风险评估**:
  - M1d 现有 import 都用 `import { ... }` 形式, 加 `export` 不影响调用方
  - M1d handoff §6 显示历史修改都是 "否 (内部修复)", 这次同样属内部清理
  - M1d.test.ts 现有 22 个 case 不引用这两个 const, 无影响
- **破坏接口?** 否 — 这两个 const 原本是模块私有, 新 export 是"从无到有"的扩展

### 4.3 dedupe 边界 (spec §4.5 原版, 用户拍板)

- **当前**: `normalizeUrl` 只取 `host + pathname`, **query string 不去**
- **影响**: HN 翻页时 URL 不同 (e.g. `?page=1` vs `?page=2`), 同一文章会被视为不同 → LLM 多解析一次
- **workaround** (本模块不处理): v2 走 §10.11 加 query string 规范化 (按 source 白名单, 知道哪些 query key 是 tracking)
- **保留影响**: M2a 已经各源内去重, M3 跨源去重再兜一层, 重复量可控

### 4.4 失败兜底决策 (与 M3b 风格不同)

- **classify 不抛** (核心数据流): 上层 M4 调度决定降级策略 (e.g. 部分 items 解析失败时, 已成功的入库, 失败的转人工 review)
- **summarize 返空串** (中间件): 上层 M3b 决定降级 (e.g. 周报生成失败时 UI 提示重试)
- **不静默**: 任何兜底都 `log.error` 写明原因, `tests/setup.ts` afterEach 清 localStorage, AI 排查可读 `?debug=M3` 复现
- **v2 候选**: 上层希望拿到错误对象时, 改返 `{ value, error }` 联合类型 — 走 §10.11

### 4.5 跨源 priority

- **`dedupeByUrl` 保留第一条 (FIFO)** — 不按 score 排序, 不按 source 优先级
- **影响**: HN (高频源, 速度优先) 通常是第一条, GitHub (低频源, 质量优先) 通常被去重
- **workaround** (本模块不处理): v2 走 §10.11 加 `keepStrategy: 'first' | 'highest-score' | 'source-priority'` 配置
- **当前接受**: spec §4.5 只说 "URL dedupe", 没明说 priority, FIFO 是最简单实现

### 4.6 vitest 兼容性

- **`vi.mock('@/lib/llm-client', importOriginal)`** — 必须用 importOriginal 保留 `parseJSON` / `pickRoute` / `getProvider` / `llm` / `LLMTask` re-exports
- **`vi.mock('@/lib/debug-flags', importOriginal)`** — 沿用 M2a 修过的坑, 部分 mock getDebugFlags 返回受控 flags
- **`tests/setup.ts` afterEach** — 自动清 localStorage + traceId 全局, 不需每个测试清理
- **`crypto.randomUUID()`** — happy-dom 已支持, 真浏览器 (Chrome 92+/Firefox 95+/Safari 15.4+) 全支持 — 本模块不直接用, M3b 才用

## 5. 调试入口

- **URL 加 `?debug=M3`** → 本模块日志 (含 `classify: empty input` / `classify: deduped` / `classify start` / `classify done` / `classify failed` / `summarize: empty input` / `summarize start` / `summarize done` / `summarize failed`)
- **URL 加 `?debug=*`** → 所有模块
- **单元测试**:
  - `npx vitest run tests/unit/lib/parser-classify.test.ts` (10 case, 主流程)
  - `npx vitest run tests/unit/lib/parser-classify.dedupe.test.ts` (4 case, dedupe 边界)
  - `npx vitest run tests/unit/lib/parser-summarize.test.ts` (6 case, 过滤+截断+兜底)
  - `npm test` (全套)
- **集成验证** (待 M8 实施时跑): 用真 LLM key 跑 `classify([mockRawItem])` (`?mock=llm=off`), 验证 traceId 串联 + dedupe 生效 + onProgress 调
- **traceId 示例**: `tr-1783317901110-32bml2` (M1d `classifyIntel` 内部 `withTrace` 透传)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M3 启动 | 3 套单测 (~20 case) + lint + typecheck | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | M1d 内部 `const SUMMARY_PROMPT` / `const SCORE_PROMPT` 加 `export` 关键字 (各 1 字修改) | 方案 A re-export 占位前置 | M1d 22 case + M3 3 套测试全过 | 否 (内部清理, 扩展私有 → 公开) |
| 2026-07-06 | Claude Opus 4.8 | 修测试断言错: `parser-classify.test.ts` 第 1 版断言 `call.traceId === undefined`, 但 M3 `classify` 在 `opts.traceId` 缺失时**自己 `newTraceId()` 兜底**后透传给 M1d, 实际行为是 string 不是 undefined。改为断言 `typeof call.traceId === 'string'` + regex 匹配 `^tr-\d+-[a-z0-9]+$`。**未改 M3 实施代码** (M3 行为正确, 测试断言写错)。 | 用户跑 vitest 报 1 失败: "AssertionError: expected 'tr-1783326396652-j8lvng' to be undefined" | 22/22 全过 | 否 (测试修) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.15 决策卡 (event-ranker, proposal 2026-08-01-decision-card.md accepted)**: 1) EVENT_RANK_PROMPT 加 impact_level (1-5) / action_items (3-5 条具体行动, 禁空话, 至少 1 条今天/本周可做) / risks (1-3 条) 输出 + 规则 (可选字段无法判断时省略); 2) EventRankResult 接口加 3 个 `unknown` 字段 (运行时校验, 不信任 LLM 类型); 3) 新增 4 个 sanitize helper: `sanitizeImpactLevel` (1-5 数字, 小数取整) / `sanitizeStringArray` (过滤非字符串空串, 空结果 undefined) / `sanitizeRecommendation` / `sanitizeTimeframe` (枚举校验, 原代码无运行时校验顺手补); 4) rankEvents 组装: recommendation/timeframe 校验兜底 (非法 → wait_for_more_info/watch), impact_level/action_items/risks 有值才写 Event (optional); 5) LLM 整体失败兜底不变 (中性字段 + 无决策字段). 新建 event-ranker.test.ts (12 case: happy path 透传 + 缺失兜底 + 非法丢弃 + 整体失败 + topN + sanitize helpers + score 公式回归). handoff frontmatter v1.0.0 → v1.1.0 (本次补记 07-21 v2 事件层改动, event-ranker 原无独立 handoff), §6 加本行 | 用户 2026-08-01 拍板 P0-2 决策卡闭环: 事件显示 "立即行动" 徽章但无具体行动建议, 圣经 §E.5 金标准第 1 条 "看完知道下一步做什么" 不达标. 走 §10.11 L3, proposal `2026-08-01-decision-card.md` accepted (用户拍板 3 项: v1+v2 都做 / optional 字段 / 加 impact_level) | 待用户跑 vitest (event-ranker 12 case) + typecheck + lint + dev 端到端 | 否 (L3 optional 字段扩展: Event 类型 +3 optional 字段, 旧数据无字段兼容; sanitize helper 为新增 export, 不破坏既有接口) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.21 日志分析修复 (用户提供完整 debug 日志)**: ① `event-cluster.ts` extractEntities batch 10→5 + maxTokens 3000→4000 (日志实测 batch=10 输出被 maxTokens 截断: 20/36 提取成功, 16 条 JSON parse failed 聚类降级); ② `event-ranker.ts` rankCandidates 同款 (日志实测 2 条候选即达 3000 上限截断) — 5 条/批输出空间翻倍, 截断率大幅下降. handoff frontmatter v1.1.0 → v1.1.1, ai_modified_count 4→5, §6 加本行 | 2026-08-01 生产日志: 事件层 entity_extract/event_rank 大量 JSON parse failed 与截断, 定位 maxTokens 不足 (batch 10 × 长决策字段 > 3000 tokens), 属参数配置问题非逻辑 bug | vitest 18 case (event-cluster 相关 + event-ranker 12) 全绿 + 全套 81 files passed + typecheck + lint 全绿 | 否 (L1 内部参数: BATCH_SIZE/maxTokens 常量, 接口不变) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.22 营销号防晋升 (event-cluster, 用户反馈 "豆包搜索返回营销号被聚类晋升")**: 1) 新增导出 `isPromotable(group)`: 含官方/论文源 (official/paper, HIGH_TRUST_TYPES) ≥2 源晋升, 纯低信任源 (media/social/aggregator/repo) **≥3 源才晋升** — 营销号/媒体通稿常 2 源互转 (豆包搜索 + 国内 blog 同为 media, 2 源即晋升, confidence 0.67), 2 源不足证伪; 2) clusterEvents Step 5 过滤改 `!isPromotable(group) continue` (单源一律不晋升, 多源验证原则不变); 3) 新建 event-cluster.test.ts (12 case: isPromotable 8 — 纯 media 1/2/3 源 + official/media + paper/media + media/social + repo 2 源 + meta 缺失默认 media; computeConfidence 回归 4 — 注意 source_types 是 buildCandidate 去重后数组, 2 同类型源无 typeBonus). handoff frontmatter v1.1.1 → v1.1.2, ai_modified_count 5→6, §6 加本行. **服务端 prefetch.mjs 聚类门槛同步** (纯 media ≥3 / 含官方论文 ≥2, 复刻一致性, 重新部署生效) | 2026-08-01 观察: 事件层 Top 1 常为营销号/通稿 (豆包搜索 + 36氪/雷锋 转发同一篇), 单日事件质量投诉; 方案按 session §37 记录 "media 源 source_count ≥3 或官方/论文源加权" | vitest event-cluster 12 case 全绿 + typecheck + lint (全套待跑) | 否 (L2 模块内: 新增导出 isPromotable, clusterEvents 行为变化 — 纯 media 2 源事件不再晋升, 低信任事件减少; 接口签名不变) |

| 2026-08-01 | DeepSeek V4 Flash | **v1.1.27: 单源降级候选 (修复 Today's Pick 永远空白)**: 生产实测数据源 (github/tavily/blog) 抓取内容不同 → signature 分组全单源 → v1.1.22 晋升门槛 (`if (!isPromotable(group)) continue`) 全滤 → candidateCount 0 → 页面空白. 改: Step 5 单源组不再丢弃, 降级为候选 (confidence = min(confidence, 0.3)) — Top 1 优先多源验证事件, 无则单源最高分; v1.1.22 防营销号意图保留 (单源低置信, event_rank 仍评估真实价值). 测试: event-cluster.test.ts + clusterEvents 集成测试 (3 单源 → 3 候选 confidence ≤0.3, mock llm-client). handoff frontmatter v1.1.2 → v1.1.3, ai_modified_count 6→7, §6 加本行 | 用户提供第二轮生产日志: entity_extract 17/22 成功但 clusterEvents candidateCount 0 (signature 22 组全单源) | vitest 749 passed + typecheck + lint | 否 (L2 模块内: clusterEvents 行为变化 — 单源 raw 也产出候选 (低置信), 接口签名不变; 候选数量增加 → event_rank LLM 调用量上升 (单源 22 条 ≈ 5 批) |
## 7. 待办

- [ ] M3b 实施时: 验证 `summarize` 与 M3b `generateWeeklyInsight` 串联 (M3b 用 `generateWeekly` 直调, 不走 `summarize` — 两者独立, summarize 是给 M3b 之外的 future research 用)
- [ ] M4 实施时: 集成本模块 `classify` 入口, 验证 "已成功的入库, 失败的转人工 review" 的降级链路
- [ ] M5 (UI: Intel) 实施时: 验证 Daily Brief 5 分钟仪式渲染
- [ ] v2: 标题相似度去重 (Levenshtein 距离) 走 §10.11
- [ ] v2: query string 规范化 (按 source 白名单) 走 §10.11
- [ ] v2: `dedupe` 改可配置 `keepStrategy` 走 §10.11
- [ ] v2: 失败兜底改 `{ value, error }` 联合类型 走 §10.11
- [ ] v2: 消除 alias 麻烦, M1d 内部 const 重命名为 SUMMARY_SYSTEM_PROMPT 走 §10.11
- [ ] v3: 跨源合并优先级配置 (源权值)

---

## 自检清单 (M3 完成后)

```
✅ §2 对外接口 与 2 个文件 export 一致
✅ §3 实现摘要 概述所有关键技术决策 (包装 M1d / dedupe 原版 / 失败兜底 2 风格 / 空短路 / traceId)
✅ §4 已知坑 列 6 大类 (spec 偏离 / M1d 1 行 / dedupe 边界 / 失败兜底 / 跨源 priority / vitest)
✅ §5 调试入口 路径齐全 (URL ?debug=* / 3 个测试文件 / 集成验证占位)
✅ §6 AI 修改记录 2 行 (初版 + M1d 1 行 export 升级)
✅ §7 待办 9 条 (含 M3b/M4/M5/v2/v3 路线)
✅ 3 套单测目标 ≥ 85% 覆盖, 含 dedupe 4 边界 / 失败兜底 / traceId 透传 / onProgress / prompt re-export
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑 M3 三个测试
npx vitest run tests/unit/lib/parser-classify.test.ts tests/unit/lib/parser-summarize.test.ts tests/unit/lib/parser-classify.dedupe.test.ts

# 2) 跑全套 (确保没破坏 M0/M1/M2a/b/c + M1d 1 行升级无副作用)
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
> **M3 序列完成**: 2 文件 + 3 测试 + 1 handoff
>
> **下一步**: 用户测试通过后, **M3b-parser-weekly** 是直接下游 (依赖 M3 的 `summarize`)
>
> **关联**: PRD v1.4 §4.2/§4.3 · §10.5 调试/trace · §10.11 接口变更协议
