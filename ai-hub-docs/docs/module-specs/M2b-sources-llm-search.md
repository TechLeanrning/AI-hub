# 模块规格: M2b-sources-llm-search (LLM 联网搜索数据源)

> **模块**: M2b-sources-llm-search
> **依赖**: M1d (llm-client) + M3 (parser) + M1b (minimax 含 search)
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §8.2 (路径 B)

---

## 1. 输入依赖

- **M1d-llm-client** — `searchIntel(req)`
- **M1b-llm-minimax** — `minimaxProvider.search()`
- **M3-parser** (循环依赖:本模块要 parse 结果,M3 要本模块的输入) — **用 Interface 注入解决**

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/sources-llm-search.ts ===
export interface SearchTemplate {
  id: string
  description: string
  template: string                              // 包含 {vendor} / {date} 等占位符
  buildQuery: (params: Record<string, string>) => string
  toRawItems: (results: SearchResult[], query: string) => RawItem[]
}

export const searchTemplates: SearchTemplate[]   // 内置 3-5 个模板

export interface LLMSearchSourceOptions {
  template: SearchTemplate
  maxResults?: number
  traceId?: string
}

export const llmSearchSource: Source            // 通用接口适配
export function searchByTemplate(opts: LLMSearchSourceOptions): Promise<RawItem[]>
```

---

## 3. 文件结构

```
src/lib/
├── sources-llm-search.ts                # 主入口 + Source 适配
└── sources-search-templates.ts          # 内置模板库
```

---

## 4. 关键实现细节

### 4.1 解决循环依赖

M2b → M3 (要 parse 结果) + M3 → M2b (要 raw 输入)。**通过接口注入解决**:

```typescript
// M2b 不直接 import M3
// 而是 export 一个 parse 函数的类型,运行时由调用方注入

export type ParseFunction = (raw: RawItem[]) => Promise<IntelItem[]>

export function createLLMSearchSource(parseFn: ParseFunction): Source {
  return {
    id: 'llm-search',
    async fetch(since: Date) {
      // ... 走 searchIntel → ParseFunction
    }
  }
}
```

**调用方 (M8 stores)** 负责 wire 起来。

### 4.2 内置搜索模板 (sources-search-templates.ts)

```typescript
export const PRICE_CHANGE_TEMPLATE: SearchTemplate = {
  id: 'price-change',
  description: '追踪 LLM API 价格变化',
  template: '{vendor} {model} API price change {date}',
  buildQuery: ({ vendor, model, date }) => 
    `${vendor} ${model} API price change ${date}`,
  toRawItems: (results, query) => results.map((r, i) => ({
    source: 'llm-search',
    external_id: `price-${Date.now()}-${i}`,
    title: r.title,
    url: r.url,
    snippet: r.snippet,
    published_at: r.publishedAt ?? new Date().toISOString(),
    meta: { query, source_template: 'price-change' }
  }))
}

export const OFFICIAL_ANNOUNCEMENT_TEMPLATE: SearchTemplate = {
  id: 'official-announcement',
  description: '官方公告兜底',
  template: '{vendor} latest official announcement',
  buildQuery: ({ vendor }) => `${vendor} official blog latest announcement`,
  toRawItems: (results, query) => results.map((r, i) => ({
    source: 'llm-search',
    external_id: `announce-${Date.now()}-${i}`,
    title: r.title,
    url: r.url,
    snippet: r.snippet,
    published_at: r.publishedAt ?? new Date().toISOString(),
    meta: { query, source_template: 'official-announcement' }
  }))
}

export const WEEKLY_PRODUCT_TEMPLATE: SearchTemplate = {
  id: 'weekly-product',
  description: '本周 AI 产品发布综合',
  template: 'this week AI product launches',
  buildQuery: () => 'this week new AI product launches models APIs',
  toRawItems: (results, query) => results.map((r, i) => ({
    source: 'llm-search',
    external_id: `weekly-${Date.now()}-${i}`,
    title: r.title,
    url: r.url,
    snippet: r.snippet,
    published_at: r.publishedAt ?? new Date().toISOString(),
    meta: { query, source_template: 'weekly-product' }
  }))
}

export const searchTemplates = [
  PRICE_CHANGE_TEMPLATE,
  OFFICIAL_ANNOUNCEMENT_TEMPLATE,
  WEEKLY_PRODUCT_TEMPLATE
]
```

### 4.2 主入口实现

```typescript
export async function searchByTemplate(
  opts: LLMSearchSourceOptions
): Promise<RawItem[]> {
  const log = createLogger('M2b')
  const traceId = opts.traceId ?? newTraceId()
  
  return withTrace(traceId, async () => {
    const query = opts.template.buildQuery(/* params */)
    log.info('search start', { template: opts.template.id, query, traceId })
    
    try {
      const results = await searchIntel({
        query,
        maxResults: opts.maxResults ?? 5
      })
      
      const items = opts.template.toRawItems(results, query)
      log.info('search done', { count: items.length, traceId })
      return items
    } catch (err) {
      log.error('search failed', { template: opts.template.id, err: String(err), traceId })
      return []  // 降级:联网搜索失败不影响其他源
    }
  })
}
```

### 4.3 触发规则 (什么场景用哪个模板)

```typescript
// 不在本模块,在 M8 stores 里实现
// 推荐规则:
const TRIGGER_RULES = {
  // 每周一次,固定时间
  'weekly-product': { schedule: '周一 0:00' },
  // 用户手动触发 + L2 页面加载时
  'price-change': { manual: true, page: '/infra' },
  // 官方源失败的兜底 (M2a 抓不到时)
  'official-announcement': { fallback: ['hn', 'github', 'arxiv'] }
}
```

### 4.4 配额控制

```typescript
// 每周最多触发 20 次 (PRD §9.4)
const WEEKLY_LIMIT = 20

export function shouldTriggerSearch(): boolean {
  const count = getWeeklySearchCount()  // 从 storage 读
  return count < WEEKLY_LIMIT
}
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `sources-llm-search.test.ts` | mock searchIntel → 正常返回 / 失败降级 / traceId 传递 |
| `sources-search-templates.test.ts` | 3 个模板的 buildQuery + toRawItems |
| `weekly-limit.test.ts` | 触发计数 + 上限保护 |

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **循环依赖** 用 ParseFunction 接口注入解决,M3 不能直接 import M2b
- **Minimax m2.7 搜索是 LLM 编的** 不是真搜索,有幻觉风险,M3 parser 二次过滤
- **触发规则** 不在本模块,在 M8 stores 里 (M2b 只负责"被调用时怎么搜")
- **配额上限** 20 次/周是硬限制,触发前 check
- **去重** 联网搜索结果可能与路径 A 重复,M3 parser 阶段去重

---

## 7. 自检清单

```
□ 2 个文件按 §3 布局
□ 3 个内置模板实现 + 测试
□ searchByTemplate 单测覆盖:成功 / 失败降级 / 配额限制
□ 接口注入解决 M2b ↔ M3 循环依赖
□ ?debug=M2b 时能看到模板名 + 查询词
□ docs/handoff/M2b-sources-llm-search.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/sources-llm-search.ts` + `sources-search-templates.ts` |
| 测试 | `tests/unit/lib/sources-llm-search.test.ts` + `sources-search-templates.test.ts` |
| Handoff | `docs/handoff/M2b-sources-llm-search.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §8.2 路径 B LLM 联网搜索
>
> **下一步**: M2b + M3 都完成才能用 (parser 给搜索结果打分)