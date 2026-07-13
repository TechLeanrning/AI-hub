---
id: 2026-07-13-weekly-default-fallback
title: Weekly 默认窗口加 fallback (本周有数据用本周, 否则用上周)
status: accepted
type: interface
created_at: 2026-07-13
decided_at: 2026-07-13
decided_by: Owner
related_prd_sections: ["§4.4", "§10.11"]
affected_modules: [M3b]
---

## §1 背景

### 1.1 触发事件

2026-07-13 用户实测 (周一首次用 ai-hub):

1. 跑 Daily Brief fetch → 4 源拉到 ~32 条 raw items → M3 分类 → 入 IntelItem 缓存 (fetched_at = 2026-07-13)
2. 跑 Weekly → 周报生成失败 → UI 显示"暂无周报, 点上方'生成本周'"
3. DebugPanel 查 `?debug=M3b` log: `weekly skipped: no items` (实际是 M3b warn `too few items for weekly`, M1d 调 generateWeekly 走通但 0 条 → 返空字符串)

### 1.2 根因 (用户问 AI 后 AI 答)

`M3b.parser-weekly.ts getLastWeekRange()` (原 189-202 行):
- 今天 2026-07-13 = 周一
- 计算 "上周一~上周日" = 2026-07-06 ~ 2026-07-12
- 但用户今天才装/跑, **上周没数据** (IntelItem 都是今天 fetched_at)
- `loadItemsForWeek('2026-07-06', '2026-07-12')` → 0 条
- M3b warn + M1d `if (items.length === 0) return ''` → 返空 markdown

### 1.3 窗口错位本质

- **周一首次使用** → 本周有数据, 上周没数据 → 周报空 (用户挫败)
- **周二~周日**: 跑 Daily Brief 持续积累 → 本周数据逐步增加 → 上周始终空 (除用户手动选上周)
- **跨周一**: 上周刚结束 → 上周有数据 → 本周空 (用户错失本周日报)

**结论**: M3b 默认只看"上周",对"周一/周二首次"和"长期只用周报"用户都是反直觉的。

---

## §2 候选方案对比

| 方案 | 做法 | 优 | 缺 | 结论 |
|---|---|---|---|---|
| **A 默认 fallback (本周 → 上周)** | `pickWeekRangeWithFallback`: 本周 ≥3 → 本周; 本周 <3 → 上周; 双周都 <3 → 本周 (warn) | 一句话符合用户直觉; 新用户周一就能看本周; 老用户周一周报无缝 | 仍是启发式, 不解决"用户想看特定周"的诉求 (但该诉求用户可手动选) | **推荐** |
| **B 强制本周 (不 fallback)** | 默认只看本周 (周一~今天) | 简单; 永远是"当下周" | 周二首次跑仍 0 条 (除非周日跑); 长期用户周一周报空 | **不推荐** |
| **C 多周聚合** | 取最近 7 天 (今天-6 ~ 今天) 而非周对齐 | 永远有数据 | 失去"周报"语义; 与产品"周一晨会"节奏不符 | **不推荐** |
| **D 默认当前 ISO week (周一~周日), 不足则跳到上一个完成的 ISO week** | 等价 A, 但 ISO week 严格对齐 | 与日历习惯一致 | 周一仍只算 1 天 (不足 3 条容易 fallback); 用户实际数据是"这周累积" 而非"上周累积" | **A 更优** (本周累积 = 真实"本周") |

### 推荐: 方案 A

理由:
1. **本周 = 本周一~今天** (周一首次就有数据) + **上周 fallback** (周二~周日跑不出周报时兜底)
2. 完全符合产品圣经 §A.1 "5 分钟晨间仪式"节奏: 周一早上看本周数据
3. 实现简单 (~25 行新增, 不改 PRD 数据契约, 不改 ROUTE_TABLE)
4. 不破现有用户测试 / 缓存键 / 接口签名 (L2 内部行为变更)

---

## §3 改动范围

### 3.1 文件清单

| 文件 | L 级别 | 改动 |
|---|---|---|
| `src/lib/parser-weekly.ts` | L2 (默认行为变更, 不破接口) | 加 `getCurrentWeekRange()` (本周一~今天) + `pickWeekRangeWithFallback()` (~20 行) + `generateWeeklyInsight` 默认分支调用 fallback |
| `tests/unit/lib/parser-weekly.test.ts` | L1 (测试加固) | +3 case: 本周 ≥3 → 用本周 / 本周 <3 → fallback / 双周不足 → 用本周 |
| `ai-hub-docs/docs/handoff/M3b-parser-weekly.md` | L1 (文档同步) | §3 实现摘要补 fallback 描述 / §4 加 4.8 fallback 决策坑 / §6 AI 记录 +1 行 / §7 待办更新 |
| `ai-hub-docs/docs/sessions/2026-07-13.md` | L1 (会话记录) | 新建, 根因 + 决策 + 实施回滚路径 |

**不触发 L3**: WeeklyInsight 接口不变, GenerateWeeklyOptions 接口不变 (选项 `weekStart` / `weekEnd` / `customItems` / `traceId` 都没动)
**不触发 L4**: 无 package.json / vite.config / tsconfig 改, 无 store / router 改

### 3.2 行为定义

```
generateWeeklyInsight(options?):
  if options.weekStart && options.weekEnd:
    // 显式范围 (测试 + 手动选周)
    weekStart, weekEnd = options.weekStart, options.weekEnd
    items = options.customItems ?? loadItemsForWeek(weekStart, weekEnd)
  else if options.customItems:
    // 测试场景 (无显式范围): 用上周作为默认范围 (向后兼容)
    weekStart, weekEnd = getLastWeekRange()
    items = options.customItems
  else:
    // 生产默认: 本周 → 上周 fallback
    picked = pickWeekRangeWithFallback(
      current = getCurrentWeekRange(),  // 本周一~今天
      last    = getLastWeekRange(),     // 上周一~上周日
      fetch   = loadItemsForWeek
    )
    weekStart, weekEnd, items = picked.weekStart, picked.weekEnd, picked.items
```

`pickWeekRangeWithFallback` 决策表:

| 本周 count | 上周 count | 选哪个 | log |
|---|---|---|---|
| ≥ 3 | 任意 | 本周 | (无额外日志) |
| < 3 | ≥ 3 | 上周 | `info: weekly fallback to last week` |
| < 3 | < 3 | 本周 | `warn: both weeks insufficient, using current` |

**未选中的周数据不入库**: `cacheWeeklyInsight` 仍只写选中的 weekStart/weekEnd 键, 不污染缓存。

### 3.3 不在本版本做的事

| 任务 | 原因 |
|---|---|
| UI 加"切换周范围"控件 | 用户手动选周 = 通过 store.currentWeekStart (M6 store action); 本次不动 M6 |
| 周报生成后跨周聚合 | 周报语义就是单周, 跨周聚合属于 v2 "月度报告" 范畴 |
| 暴露 `usedFallback` 字段到 WeeklyInsight | 用户层不需要; 决策通过 log 留痕; 升级为字段属 L3 改类型 |

---

## §4 风险评估

### 4.1 技术风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| `getIntelItemsInRange` 调用 2 次 (本周 + 上周) → DB IO ×2 | 低 | 低 | 单次 IO 走 `by-date` 索引; 假数据 0ms; 真数据 < 10ms; 不引入新依赖 |
| `now.toISOString()` UTC vs 本地时区错位 | 中 | 中 | 测试用 fake-indexeddb 不依赖时区; 真使用 + Asia/Shanghai (UTC+8) 凌晨 0-8 点跨日时, weekEnd 可能差 1 天 → 接受 (圣经没规定时区) |
| 测试 `resetDB` 没覆盖新增的 case → 跨 case 缓存污染 | 低 | 中 | beforeEach 已 `resetDB()` (parser-weekly.test.ts:57), 新增 3 case 都依赖 DB 隔离 |
| fallback 触发时 `cacheWeeklyInsight` 写错的 weekStart → 后续 cache 命中错位 | 低 | 中 | cache key 严格用选中的 weekStart/weekEnd, 不会和"上周本来该写的"混淆 (新 key) |

### 4.2 产品风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 用户预期"周报 = 上周" (产品圣经 §A.1 暗示) | 中 | 中 | 本周 ≥3 时仍用本周 (符合"今天开始新一轮周"直觉); fallback 是兜底, 不影响主路径 |
| 周一跑出"本周周报" 但内容只有 1 天 → 显得稀疏 | 中 | 低 | LLM prompt 已写"800-1500 字", 1 条也可能出周报 (M1d 守 0 条, M3b 守阈值) |
| 上周 fallback 时, 用户看到"上周要点" 误以为是本周 | 低 | 中 | WeeklyView UI 已经在 meta 显示 `weekStart`/`weekEnd`, 副标题明确; DebugPanel 看 log 也能区分 |

### 4.3 商业风险

无 (不改 LLM 调用模式, 不增配额, 不动价格)

---

## §5 验证方式

| 时间点 | 检查项 | 通过标准 |
|---|---|---|
| 实施后立即 | `npx vitest run tests/unit/lib/parser-weekly.test.ts` | 18 case 全过 (15 旧 + 3 新), 覆盖率 ≥ 85% |
| 实施后立即 | `npm run lint` | 0 错误 (无新增 unused-vars) |
| 实施后立即 | `npm run typecheck` | 0 错误 (WeeklyInsight 类型不变) |
| 实施后立即 | `npm run dev` + 跑 Daily Brief → 跑 Weekly | 调试面板 `?debug=M3b`: 看到 `weekly fallback to last week` 或 不出现 "weekly skipped" warn; UI 显示有 markdown 周报 |
| 上线第 1 周 | 周一/周二首次跑用户的反馈 | ≥ 80% 用户看到非空周报 |

---

## §6 决策记录

| 日期 | 状态变化 | 决策人 | 一句话理由 |
|---|---|---|---|
| 2026-07-13 | draft → proposed | AI 创建 | 2026-07-13 (周一) 用户实测遇到 0 条问题, 用户选 A 方案 |
| 2026-07-13 | proposed → accepted | Owner | 接受 A 方案 (本周 → 上周 fallback), 本提案即实施依据 |

---

## §7 模板之外的状态

- 本提案 **status: accepted**
- 实施范围: §3.1 4 文件
- 回滚路径: `pickWeekRangeWithFallback` 加 `feature flag` (debug-flags 加 `weeklyFallbackEnabled`, 默认 true, false 走老路径) — **v2 候选**, 本次不实施 (L2 简单决策, 不需 flag)
- 相关: `sessions/2026-07-13.md` 实施过程

---

> **关联文档**:
> - PRD §4.4 (Weekly Insight 业务规则)
> - ai-workflow §5 (Q5 决策树, 本提案属 "内部行为变更" 走 L2 + 留痕, 不走 §10.11 强约束)
> - sessions/2026-07-13.md (本次实施回滚路径)