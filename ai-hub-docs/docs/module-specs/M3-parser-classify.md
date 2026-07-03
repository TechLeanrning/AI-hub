# 模块规格: M3-parser (LLM 解析层: 分类 + 评分 + 摘要)

> **模块**: M3-parser
> **依赖**: M1d (llm-client) + types/intel.ts
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §4.2 §4.3

---

## 1. 输入依赖

- **M1d-llm-client** — `classifyIntel` / `generateWeekly` / `searchIntel`
- **M0-bootstrap** — `createLogger`
- **types/intel.ts** — `RawItem` / `IntelItem` / `IntelCategory` / `SearchResult`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/parser-classify.ts ===
export interface ClassifyOptions {
  traceId?: string
  onProgress?: (done: number, total: number) => void
}

export async function classify(
  rawItems: RawItem[],
  opts?: ClassifyOptions
): Promise<{
  intelItems: IntelItem[]
  failed: RawItem[]
}>

// === src/lib/parser-summarize.ts ===
export interface SummarizeOptions {
  maxItems?: number                   // 限制输入数,防 token 超限
  focusCategory?: IntelCategory       // 只摘要某分类
}

export async function summarize(
  items: IntelItem[],
  opts?: SummarizeOptions
): Promise<string>                    // 800-1500 字 markdown

// === src/lib/parser-classify.ts (内部 exports) ===
export const SUMMARY_SYSTEM_PROMPT: string      // 给 LLM 用的 prompt
export const SCORE_SYSTEM_PROMPT: string
```

---

## 3. 文件结构

```
src/lib/
├── parser-classify.ts        # 分类 + 评分
└── parser-summarize.ts       # 摘要(用于 Weekly Insight 等)
```

---

## 4. 关键实现细节

### 4.1 内部 prompt (parser-classify.ts 顶部 export)

**SUMMARY_SYSTEM_PROMPT** (走 Minimax M2.7):

```typescript
export const SUMMARY_SYSTEM_PROMPT = `你是 AI 行业情报分析师。每条输入是一条原始情报 (title + url + snippet)。
你必须返回**严格 JSON**,字段:
{
  "category": "L0" | "L1" | "L2" | "L3" | "L4",
  "summary": "80-150 字,精炼事实"
}

分类规则:
- L0: AI 核心范式变化 (新模型发布/能力跃迁/agent 范式)
- L1: AI 工程与工具 (开发工具/开源项目/API SDK 更新)
- L2: AI 成本与激励 (价格/免费额度/补贴)
- L3: AI 产品与生态 (产品发布/公司动态/开源生态)
- L4: AI 趋势与洞察 (趋势总结/技术路径/机会)

要求:
- 返回 ONLY JSON,不要 markdown 包裹
- summary 必须中文
- 不知道分类默认 L3
`
```

**SCORE_SYSTEM_PROMPT** (走 Ark pro):

```typescript
export const SCORE_SYSTEM_PROMPT = `你是 AI 情报评分员。每条输入是一条已分类的情报。
你必须返回**严格 JSON**,字段:
{
  "why_it_matters": "100-200 字,讲清这条情报为什么重要",
  "impact_area": Array<'model'|'tool'|'cost'|'ecosystem'>,
  "time_sensitivity": 'short' | 'medium' | 'long',
  "score": 1-10 的一位小数
}

评分维度 (加权):
- 技术影响 (40%): 是否改变模型能力/架构
- 开发影响 (30%): 是否影响开发方式/工具链
- 成本影响 (20%): 是否影响 API/infra 成本
- 生态影响 (10%): 是否影响行业格局

time_sensitivity:
- short: 一周内重要
- medium: 一月内重要
- long: 长期重要

要求:
- 返回 ONLY JSON
- why_it_matters 必须中文
- 不知道怎么评默认 score=5
`
```

### 4.2 classify 主实现

```typescript
export async function classify(
  rawItems: RawItem[],
  opts?: ClassifyOptions
): Promise<{ intelItems: IntelItem[]; failed: RawItem[] }> {
  const log = createLogger('M3')
  const traceId = opts?.traceId ?? newTraceId()
  
  return withTrace(traceId, async () => {
    if (rawItems.length === 0) {
      log.info('classify: empty input', { traceId })
      return { intelItems: [], failed: [] }
    }
    
    log.info('classify start', { count: rawItems.length, traceId })
    
    const result = await classifyIntel({ items: rawItems, traceId })
    
    log.info('classify done', {
      total: result.stats.total,
      classified: result.stats.classified,
      failed: result.stats.failed,
      traceId
    })
    
    opts?.onProgress?.(result.stats.classified, result.stats.total)
    
    return {
      intelItems: result.intelItems,
      failed: result.failed
    }
  })
}
```

**关键**: `classify` 是**纯包装**,核心逻辑在 M1d `classifyIntel`。这样:
- M1d 知道 LLM 怎么调
- M3 知道业务怎么组织
- 单测只测 M3 时, mock M1d 即可

### 4.3 单测 mock M1d

```typescript
// tests/unit/lib/parser-classify.test.ts
import { vi } from 'vitest'
import * as llmClient from '@/lib/llm-client'

vi.mock('@/lib/llm-client', () => ({
  classifyIntel: vi.fn()
}))

test('classify 调用 M1d 并返回结果', async () => {
  vi.mocked(llmClient.classifyIntel).mockResolvedValue({
    intelItems: [{ /* mock */ } as any],
    failed: [],
    stats: { total: 1, classified: 1, failed: 0 }
  })
  
  const result = await classify([mockRawItem])
  expect(result.intelItems).toHaveLength(1)
  expect(llmClient.classifyIntel).toHaveBeenCalledWith(
    expect.objectContaining({ items: [mockRawItem] })
  )
})
```

### 4.4 summarize (用于 Weekly 等场景)

```typescript
export async function summarize(
  items: IntelItem[],
  opts?: SummarizeOptions
): Promise<string> {
  const log = createLogger('M3')
  const traceId = newTraceId()
  
  return withTrace(traceId, async () => {
    let inputItems = items
    if (opts?.focusCategory) {
      inputItems = inputItems.filter(i => i.category === opts.focusCategory)
    }
    if (opts?.maxItems) {
      inputItems = inputItems.slice(0, opts.maxItems)
    }
    
    log.info('summarize start', { 
      input: items.length, 
      used: inputItems.length, 
      traceId 
    })
    
    const markdown = await generateWeekly({
      items: inputItems,
      startDate: getStartOfWeek(),
      endDate: new Date().toISOString()
    })
    
    return markdown
  })
}
```

### 4.5 dedupe 逻辑 (跨源去重)

**问题**: 同一情报可能从 HN + GitHub + LLM-search 都抓到

**实现位置**: M3 classify 前置步骤

```typescript
function dedupeByUrl(rawItems: RawItem[]): RawItem[] {
  const seen = new Set<string>()
  return rawItems.filter(item => {
    const key = normalizeUrl(item.url)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function normalizeUrl(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname}`.toLowerCase().replace(/\/$/, '')
  } catch {
    return url.toLowerCase()
  }
}
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `parser-classify.test.ts` | mock M1d → 正常 / 空输入 / 失败 → failed[] 兜底 |
| `parser-summarize.test.ts` | mock generateWeekly → 正常 / focusCategory 过滤 / maxItems 截断 |
| `dedupe.test.ts` | 完全相同 URL / URL 带 trailing slash / 不同 URL 但同文章 / 跨源同 URL |

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **prompts 写在 ts 文件里** v1 简单,以后想动态改可以从后端拉 (v2)
- **dedupe 按 URL** 不按内容,内容近似去重是 v2
- **traceId 透传** M3 必须接受 traceId 并透传给 M1d,不能自己生成新的
- **空输入** M3 必须短路,不调 LLM
- **mock M1d 时** 必须 mock 完整 `ClassifyResult` 形状,不能部分

---

## 7. 自检清单

```
□ 2 个文件按 §3 布局
□ SUMMARY_SYSTEM_PROMPT + SCORE_SYSTEM_PROMPT 是中文清晰指令
□ classify/summarize 单测覆盖各种 case
□ dedupe 单测覆盖 4 种 URL 情况
□ ?debug=M3 时能看到 traceId 串联
□ docs/handoff/M3-parser-classify.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/parser-{classify,summarize}.ts` |
| 测试 | `tests/unit/lib/parser-*.test.ts` |
| Handoff | `docs/handoff/M3-parser-classify.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.2 情报解析、§4.3 评分算法
>
> **下一步**: M3 完成后才能开 M5 (UI: Intel) 和 M3b (parser weekly)