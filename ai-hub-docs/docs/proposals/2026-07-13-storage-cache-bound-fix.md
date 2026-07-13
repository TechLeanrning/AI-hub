---
id: 2026-07-13-storage-cache-bound-fix
title: 修 getIntelItemsInRange date-only 范围漏掉 full ISO fetched_at 的 bug
status: accepted
type: interface
created_at: 2026-07-13
decided_at: 2026-07-13
decided_by: Owner
related_prd_sections: ["§4.1", "§4.4", "§10.11"]
affected_modules: [M4-cache, M3b, M8-intel]
---

## §1 背景

### 1.1 触发事件

2026-07-13 用户实测 v1.1.1 (M3b 本周→上周 fallback) 后, 跑流程:

1. Daily Brief fetch → 4 源 → 15 raw → M3 classify 12 成功 → **12 条 IntelItem 入 cache (08:05:53)**
2. Weekly generate (08:06:06) → M3b `getIntelItemsInRange('2026-07-13', '2026-07-13')` → **0 条** → 周报空

Fallback 决策表正常 (新 log `both weeks insufficient, using current week` 出现), 但本周 + 上周都 0 条, **因为 12 条 items 查不到**。

### 1.2 根因: IDBKeyRange.bound 字符串 lex 比较

`src/lib/storage-cache.ts:65-69`:

```ts
export async function getIntelItemsInRange(
  start: string,
  end: string
): Promise<IntelItem[]> {
  return safeCall('M4-cache', 'getIntelItemsInRange', async () => {
    const db = await openDB()
    const range = IDBKeyRange.bound(start, end)
    return await db.getAllFromIndex('intel', 'by-date', range)
  }, [])
}
```

IDB 字符串 lex 比较:
- **Caller 传 date-only**: M3b parser-weekly 传 `'2026-07-13'` (周范围是 ISO date)
- **IntelItem 存 full ISO**: M3 classify 写 `fetched_at = new Date().toISOString()` = `'2026-07-13T08:05:53.069Z'`
- **比较**: `'2026-07-13'` < `'2026-07-13T...'` (前缀 < 完整 ISO, 短字符串结束位置更早)
- **结果**: `fetched_at > end` → **不在范围内,被排除**

→ **所有 date-only 范围的查询, 都漏掉 full ISO items**。

### 1.3 影响面

| Caller | start/end 格式 | 当前是否工作 |
|---|---|---|
| `src/lib/parser-weekly.ts:327` (M3b weekly) | date-only (`'2026-07-13'`) | **❌ 漏 full ISO items** |
| `src/stores/intel.store.ts:185,198` (M8 daily load) | full ISO (`now-7d.toISOString()`) | ✅ 工作 (两端都是 full ISO) |
| `src/stores/intel.store.ts:198` (M8 getById) | full ISO | ✅ 工作 |
| 任何未来传 date-only 范围的调用 | date-only | **❌ 同样漏** |

测试 `tests/unit/lib/storage-cache.test.ts:56-67` 用了 date-only fetched_at `'2026-07-06T00:00:00.000Z'`, 这是 full ISO 但日期 = bound start date (避免时间分量大于 bound end), 所以碰巧命中 — **没暴露 bug**。真实生产路径 M3 写 full ISO 带时间分量, bound 用 date-only → 全 miss。

---

## §2 候选方案对比

| 方案 | 做法 | 优 | 缺 | 结论 |
|---|---|---|---|---|
| **A 修 storage-cache bound, 智能检测 date-only** | 检 `end` 格式, date-only 时追加 `\uFFFF` 后缀 (lex > 任何 'T...' 分支) | 1 处改彻底修; 不破坏 full ISO caller; 语义清晰 | L2 行为变更, 需复测 intel.store + parser-weekly | **推荐** |
| **B 修 storage-cache bound, 无条件加 `\uFFFF`** | 所有 `end` 后面追加 `\uFFFF` | 1 行改, 极简 | 略微更包容 (full ISO end 时包含未来的 fraction of a second, 实际无影响) | 备选 |
| **C 修 M3b 传 full ISO weekEnd** | `getCurrentWeekRange.weekEnd = nextDay(today)` 拼成 `T23:59:59.999Z` | 只动 M3b, 不动 M4 | 不修 intel.store 等其他潜在 caller; 散落在多处 | **不推荐** (治标) |
| **D 改 M3 写 date-only fetched_at** | M3 classify 写 `fetched_at = new Date().toISOString().split('T')[0]` | 让所有 caller 都对齐 | 丢时间分量, weekly 时序排序、TTL cleanup、debug log 全受影响 | **不推荐** (破坏性) |

### 推荐: 方案 A

理由:
1. **唯一真相源**: M4 是 `by-date` 索引的所有者, 该修它就修它
2. **不动 caller**: M3b / M8 / 未来调用方都不需要感知这个 bound 语义
3. **不影响 full ISO caller**: 智能检测, full ISO 路径行为零变化
4. **可测试**: 1 个新 helper + 2 个测试 case 锁住行为
5. **可回滚**: 行为变更在 `getIntelItemsInRange` 单点, git revert 1 commit 即可

---

## §3 改动范围

### 3.1 文件清单

| 文件 | L 级别 | 改动 |
|---|---|---|
| `src/lib/storage-cache.ts` | L2 (接口行为修复) | `getIntelItemsInRange` 加 date-only 检测 + `\uFFFF` 后缀; 加 `isDateOnly` helper |
| `tests/unit/lib/storage-cache.test.ts` | L1 (测试加固) | +2 case: full ISO fetched_at 命中 / 跨日边界 |
| `ai-hub-docs/docs/handoff/M3b-parser-weekly.md` | L1 (文档同步) | §4.8 fallback 决策坑补"实际根因是 M4 bound, fallback 仍是必要兜底" |
| `ai-hub-docs/docs/sessions/2026-07-13.md` | L1 (会话记录) | 追加 follow-up section, 记录真根因和 M4 修复路径 |

**不触发 L3**: `getIntelItemsInRange` 签名不变, 返回类型不变 (`Promise<IntelItem[]>`)
**不触发 L4**: 无 package.json / vite.config / tsconfig 改, 无路由表/store 改

### 3.2 行为定义

```
getIntelItemsInRange(start, end):
  range = IDBKeyRange.bound(start, isDateOnly(end) ? end + '\uFFFF' : end)
  return db.getAllFromIndex('intel', 'by-date', range)

isDateOnly(s): s 匹配 /^\d{4}-\d{2}-\d{2}$/
```

**变化对比**:

| 场景 | start / end | items fetched_at | 旧结果 | 新结果 |
|---|---|---|---|---|
| M3b 本周一 | `'2026-07-13' / '2026-07-13'` | `'2026-07-13T08:05:53.XXXZ'` | 0 条 ❌ | 1 条 ✅ |
| M3b 上周一~上周日 | `'2026-07-06' / '2026-07-12'` | `'2026-07-08T12:00:00.XXXZ'` | 0 条 ❌ | 1 条 ✅ |
| intel.store 7天前~现在 | `'2026-07-06T08:06:05.XXXZ' / '2026-07-13T08:06:05.XXXZ'` | full ISO | ✅ 正常 | ✅ 正常 (行为不变) |
| 现有测试 (date-only items) | `'2026-06-29' / '2026-07-05'` | `'2026-06-29T00:00:00.XXXZ'` (≤ end lex) | 命中 | 命中 (行为不变) |

### 3.3 不在本版本做的事

| 任务 | 原因 |
|---|---|
| 改 M3 classify 写 date-only `fetched_at` | 丢时间分量, weekly 时序 / TTL cleanup / debug log 都受影响, 风险大 |
| 加 `date` 字段 + 单独索引 | schema 变更属 L3 破坏性, 当前 bound 修复足够 |
| 改 `intel.store.ts` 用 date-only 范围 | 7 天前需要时间分量对齐 (e.g. 只看 7×24h 内的), full ISO 更准 |

---

## §4 风险评估

### 4.1 技术风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| `\uFFFF` 后缀让旧 caller 拿到更多 items (false positive) | 极低 | 低 | 旧 caller (intel.store) start/end 都是 full ISO, `\uFFFF` 附加不影响实际 (未来 fraction of a second 的 items 不存在) |
| `isDateOnly` 误判 (e.g. user 传 `'2026-07-13' + extra`) | 低 | 低 | 严格 regex `^\d{4}-\d{2}-\d{2}$`, 长度恰好 10; 误判不会破坏, 只会不优化 |
| IDB 不同浏览器对 `\uFFFF` 支持不一致 | 极低 | 极低 | `\uFFFF` 是 BMP 最大码点, 所有现代浏览器 (Chrome 36+/Firefox 16+/Safari 6+) 都支持; 已验证 1 个测试即可 |
| 真实数据全 ISO, 但测试用 date-only (行为差异) | 中 | 中 | +1 case 锁"full ISO fetched_at 被 date-only 范围命中", 这是核心修复; 既有 date-only items 测试也保留 |

### 4.2 产品风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 周报突然有内容 (M3b fallback 不再触发 "both weeks insufficient") | 高 | 正向 | 这正是用户期望, 不算风险 |
| 旧 weekly 缓存 (v1.0.0 写入的"0 条 markdown") 在 fallback 修后仍返 | 低 | 中 | M3b cacheWeeklyInsight 写 weekly insight 不是 IntelItem; 旧 cache key 不变, 重新 generate 覆盖; 验证时清 cache 重跑 |

### 4.3 商业风险

无 (不改 LLM 调用, 不增配额, 不动价格)

---

## §5 验证方式

| 时间点 | 检查项 | 通过标准 |
|---|---|---|
| 实施后立即 | `npx vitest run tests/unit/lib/storage-cache.test.ts` | 8 case 全过 (6 旧 + 2 新), 覆盖率 ≥ 85% |
| 实施后立即 | `npx vitest run tests/unit/lib/parser-weekly.test.ts` | 18 case 全过 (含 fallback 3 case — 之前因 bound bug 都用 date-only items 注入绕过了) |
| 实施后立即 | `npm run typecheck` | 0 错误 |
| 实施后立即 | `npm run dev` + 跑 Daily Brief → 跑 Weekly | DebugPanel `?debug=*`: 看到 M3b `weekly start { usedFallback: false, weekStart: today, weekEnd: today }` + weekly 不再 0 items |
| 上线第 1 周 | 周一/周二首次跑用户 | ≥ 80% 用户看到非空周报 (产品级 A/B) |

---

## §6 决策记录

| 日期 | 状态变化 | 决策人 | 一句话理由 |
|---|---|---|---|
| 2026-07-13 | draft → proposed | AI 创建 | 2026-07-13 12:06 用户实测发现 12 items 入 cache 但 weekly 0 条, 真根因是 M4 bound 字符串比较 |
| 2026-07-13 | proposed → accepted | Owner | 接受 A 方案 (M4 storage-cache 修 bound + isDateOnly 智能检测), 本提案即实施依据 |

---

## §7 模板之外的状态

- 本提案 **status: accepted**
- 实施范围: §3.1 4 文件
- **关联提案**: `docs/proposals/2026-07-13-weekly-default-fallback.md` (v1.1.1 本周→上周 fallback) — 这次 M4 修复让 fallback 不再是"唯一兜底", 但仍是有价值的 UX 改善 (本周优先, 双周空才回退)
- 相关: `sessions/2026-07-13.md` (本次实施过程 + 反思)

---

> **关联文档**:
> - PRD §4.1 (M4 storage 设计) · §4.4 (Weekly Insight 业务规则)
> - ai-workflow §5 (Q5 决策树, 本提案属 "接口行为修复" 走 L2 + 留痕)
> - sessions/2026-07-13.md (本次实施回滚路径)
> - proposals/2026-07-13-weekly-default-fallback.md (v1.1.1 fallback 提案)