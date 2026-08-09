---
module: M3b
name: Parser Weekly (Weekly Insight 生成)
status: done
completed_at: 2026-07-06
version: 1.1.2
ai_modified_count: 3
last_ai_modified_at: 2026-08-02
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M3b-parser-weekly (Weekly Insight 生成)

> 注意: 本文档 v1.1.47 重写 (原文件编码损坏不可读)。接口以 `src/lib/parser-weekly.ts` 为准。

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-trace.ts` (newTraceId / withTrace) + `lib/debug-error-boundary.ts` (safeCall)
- **M1d-llm-client** — `generateWeekly` (主入口, 含 WEEKLY_PROMPT + 重试; v1.1.43 支持 SSE 流式)
- **M1e-llm-deepseek** — 唯一 LLM provider (v1.1.25 全切)
- **`src/types/intel.ts`** — `IntelItem` / `IntelCategory` / `WeeklyInsight` (v1.1.1 移到 types)
- **M4-storage** — `getMeta` / `setMeta` (cache) + `getIntelItemsInRange` / `getEventsInRange` (loadItemsForWeek)
- **`sources-github-weekly.ts`** — GitHub 周报板块 (v1.1.39)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/parser-weekly.ts ===
export type { WeeklyInsight }  // 定义在 src/types/intel.ts
export interface GenerateWeeklyOptions {
  weekStart?: string           // 默认上周一
  weekEnd?: string             // 默认上周日
  traceId?: string             // 默认 newTraceId
  customItems?: IntelItem[]    // 自定义输入 (测试 + cache miss)
  enableGithubStats?: boolean  // v1.1.39 GitHub 板块开关, 默认 true
  onDelta?: (text: string) => void  // v1.1.43 流式输出回调
}
export async function generateWeeklyInsight(options?: GenerateWeeklyOptions): Promise<WeeklyInsight>
export async function getOrGenerateWeeklyInsight(weekStart: string, weekEnd: string, opts?: GenerateWeeklyOptions): Promise<WeeklyInsight>
export async function getCachedWeeklyInsight(weekStart: string, weekEnd: string): Promise<WeeklyInsight | null>
export async function cacheWeeklyInsight(insight: WeeklyInsight): Promise<void>
export function weeklyCacheKey(weekStart: string, weekEnd: string): string
```

## 3. 关键实现

- **周范围计算**: 默认上周一 ~ 上周日 (ISO 周一开头)
- **loadItemsForWeek (v2)**: 先读 intel (v1), 不足再读 events (v2) 并转 IntelItem 合并 — 解决 v2 只写 events 时周报读 0 条返空
  - 转换: `Event.{title,summary,category,why_it_matters,final_score}` → IntelItem 同名字段
  - 派生: `impact_area` 从 impact 4 维 ≥7 阈值; `time_sensitivity` 从 timeframe 映射
- **GitHub 板块 (v1.1.39)**: `fetchGitHubWeeklyStats` 拉 repo star/commit/issue 统计, 并入周报
- **流式输出 (v1.1.43)**: `onDelta` 透传 M1d generateWeekly SSE, 边生成边渲染
- **缓存**: IndexedDB meta store, key = `weeklyCacheKey(weekStart, weekEnd)`; 失败不静默 (周报失败用户必须知道)

## 4. 排查

- `?debug=M3b` 看周报生成日志
- 测试: `npx vitest run tests/unit/lib/parser-weekly.test.ts tests/unit/stores/weekly.store.test.ts`
- 常见: 周报空 (loadItemsForWeek 读 0 条 → 检查 events 有无) / GitHub 板块拉取失败 (token) / 流式中断 (SSE 不可重试)

## 5. AI 协作约定

| 场景 | AI 应该 | 备注 |
|---|---|---|
| 周报空 | 先查 loadItemsForWeek 数据源 | v2 events fallback 已接 |
| 流式渲染 | 保持 onDelta 透传 | 不要改回非流式 |
| GitHub 板块 | 走 fetchGitHubWeeklyStats | 开关在 Settings |
