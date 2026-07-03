# 模块规格: M3b-parser-weekly (Weekly Insight 生成)

> **模块**: M3b-parser-weekly
> **依赖**: M3 (parser) + M1d (llm-client)
> **预估工期**: 0.3 天
> **关联**: PRD v1.4 §4.4 §15

---

## 1. 输入依赖

- **M3-parser** — `summarize` (通用)
- **M1d-llm-client** — `generateWeekly`
- **types/intel.ts** — `IntelItem`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/parser-weekly.ts ===
export interface WeeklyInsight {
  id: string                          // UUID
  weekStart: string                   // ISO date
  weekEnd: string                     // ISO date
  markdown: string                    // 800-1500 字
  meta: {
    itemCount: number
    byCategory: Record<IntelCategory, number>
    topItems: IntelItem[]             // 分数 Top 5
  }
  generated_at: string
  traceId: string
}

export interface GenerateWeeklyOptions {
  weekStart?: string                  // 默认上周一
  weekEnd?: string                    // 默认上周日
  traceId?: string
  customItems?: IntelItem[]           // 自定义输入 (测试用)
}

export async function generateWeeklyInsight(
  options?: GenerateWeeklyOptions
): Promise<WeeklyInsight>
```

---

## 3. 文件结构

```
src/lib/parser-weekly.ts    # 单文件
```

---

## 4. 关键实现细节

### 4.1 主流程

```typescript
export async function generateWeeklyInsight(
  options: GenerateWeeklyOptions = {}
): Promise<WeeklyInsight> {
  const log = createLogger('M3b')
  const traceId = options.traceId ?? newTraceId()
  
  return withTrace(traceId, async () => {
    // 1. 计算周范围
    const { weekStart, weekEnd } = options.weekStart && options.weekEnd
      ? { weekStart: options.weekStart, weekEnd: options.weekEnd }
      : getLastWeekRange()
    
    log.info('weekly start', { weekStart, weekEnd, traceId })
    
    // 2. 拉取数据
    const items = options.customItems ?? await loadItemsForWeek(weekStart, weekEnd)
    
    if (items.length < 3) {
      log.warn('too few items for weekly', { count: items.length, traceId })
    }
    
    // 3. 调用 M1d 生成
    const markdown = await generateWeekly({
      items,
      startDate: weekStart,
      endDate: weekEnd
    })
    
    // 4. 构造返回
    const insight: WeeklyInsight = {
      id: crypto.randomUUID(),
      weekStart,
      weekEnd,
      markdown,
      meta: {
        itemCount: items.length,
        byCategory: countByCategory(items),
        topItems: items
          .sort((a, b) => (b.user_score_override ?? b.score) - (a.user_score_override ?? a.score))
          .slice(0, 5)
      },
      generated_at: new Date().toISOString(),
      traceId
    }
    
    log.info('weekly done', { 
      itemCount: insight.meta.itemCount,
      markdownLen: markdown.length,
      traceId 
    })
    
    return insight
  })
}

function getLastWeekRange(): { weekStart: string; weekEnd: string } {
  const now = new Date()
  const dayOfWeek = now.getDay()  // 0=Sun
  const lastMonday = new Date(now)
  lastMonday.setDate(now.getDate() - dayOfWeek - 6)  // 上周一
  const lastSunday = new Date(lastMonday)
  lastSunday.setDate(lastMonday.getDate() + 6)
  
  return {
    weekStart: lastMonday.toISOString().split('T')[0],
    weekEnd: lastSunday.toISOString().split('T')[0]
  }
}

function countByCategory(items: IntelItem[]): Record<IntelCategory, number> {
  const counts: Record<IntelCategory, number> = { L0: 0, L1: 0, L2: 0, L3: 0, L4: 0 }
  for (const item of items) counts[item.category]++
  return counts
}
```

### 4.2 loadItemsForWeek (从 IndexedDB 拉)

```typescript
async function loadItemsForWeek(weekStart: string, weekEnd: string): Promise<IntelItem[]> {
  // M4 storage 提供 getIntelItemsInRange (待 M4 完成后接入)
  // v1: 这里直接 mock 路径
  return safeCall('M3b', 'loadItemsForWeek', async () => {
    // 实际实现需要等 M4
    return []
  }, [])
}
```

**v1 简化**: M3b 假设 M4 已存在并提供 `getIntelItemsInRange`。M3b 单测时 mock 此函数。

### 4.3 Weekly markdown 模板引导

```typescript
// 在 prompts.ts (M0 可选) 中加 WEEKLY_SYSTEM_PROMPT
const WEEKLY_SYSTEM_PROMPT = `你是 AI 行业资深分析师。基于用户提供的本周情报,生成 800-1500 字的 markdown 周报。

结构建议:
1. 开头 1 段概述本周最重要的 2-3 个变化
2. 按 L0-L4 分类组织:
   - ### L0 范式变化
   - ### L1 工程与工具
   - ### L2 成本与激励
   - ### L3 产品与生态
3. 结尾 1 段"下周值得关注"

要求:
- 引用具体情报 (用 [标题](url) 格式)
- 避免空话套话
- 中文输出
- markdown 格式,不要 JSON
- 重点突出,不要面面俱到
`
```

### 4.4 缓存与去重

```typescript
// 避免每周重复生成
export async function getOrGenerateWeeklyInsight(
  weekStart: string,
  weekEnd: string
): Promise<WeeklyInsight> {
  const cached = await getCachedWeeklyInsight(weekStart, weekEnd)
  if (cached) return cached
  
  const fresh = await generateWeeklyInsight({ weekStart, weekEnd })
  await cacheWeeklyInsight(fresh)
  return fresh
}
```

**v1 缓存** 暂用 M4 storage (待 M4 完成后实现)。

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `parser-weekly.test.ts` | mock M3 + M1d → 正常生成 / 物品数 < 3 warn / week 范围计算 |
| `getLastWeekRange.test.ts` | 各种日期 → 正确的 weekStart/weekEnd |
| `countByCategory.test.ts` | 5 分类混合 → 准确计数 |
| `getOrGenerateWeeklyInsight.test.ts` | 缓存命中 / 缓存 miss → 重新生成 |

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **依赖 M4** storage 提供 `getIntelItemsInRange`,M3b 单测需要 mock 此函数
- **周范围** 中国习惯是周一到周日,代码按此
- **markdown 长度** 800-1500 字是软目标,LLM 可能输出超出
- **Top 5 取 user_score_override** 优先于 LLM 给的 score
- **缓存键** `(weekStart, weekEnd)` 是 unique key
- **生成失败** 不缓存,让用户重试

---

## 7. 自检清单

```
□ src/lib/parser-weekly.ts 单文件 ≤ 200 行
□ export 与 §2 一致
□ 单测覆盖 4 个文件
□ ?debug=M3b 时能看到 week 范围 + item 数 + traceId
□ docs/handoff/M3b-parser-weekly.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/parser-weekly.ts` |
| 测试 | `tests/unit/lib/parser-weekly.test.ts` |
| Handoff | `docs/handoff/M3b-parser-weekly.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.4 信息展示、§4.1 Weekly Insight
>
> **下一步**: M3b 完成后,才能开 M6 (UI: Weekly)