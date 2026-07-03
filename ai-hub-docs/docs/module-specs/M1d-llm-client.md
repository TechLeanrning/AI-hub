# 模块规格: M1d-llm-client (LLM 统一入口 + 自动重试)

> **模块**: M1d-llm-client
> **依赖**: M1a + M1b + M1c
> **预估工期**: 0.3 天
> **关联**: PRD v1.4 §7.3 §10.5

---

## 1. 输入依赖

- **M1c-llm-router** — `llm` (UnifiedLLM 实例) + `pickRoute`
- **M0-bootstrap** — `createLogger`, `newTraceId`, `safeCall`, `withTrace`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/llm-client.ts ===
export interface ClassifyRequest {
  items: RawItem[]                        // 输入:原始情报
  traceId?: string
}

export interface ClassifyResult {
  intelItems: IntelItem[]                 // 已分类+评分的情报
  failed: RawItem[]                       // 处理失败的 (用于重试/丢队列)
  stats: { total: number; classified: number; failed: number }
}

export interface WeeklyRequest {
  items: IntelItem[]                      // 输入:已分类情报
  startDate: string                       // ISO
  endDate: string                         // ISO
}

export interface SearchRequest {
  query: string                           // 自然语言查询
  maxResults?: number                     // 默认 5
}

export async function classifyIntel(req: ClassifyRequest): Promise<ClassifyResult>
export async function generateWeekly(req: WeeklyRequest): Promise<string>     // 返回 markdown
export async function searchIntel(req: SearchRequest): Promise<SearchResult[]>

// 暴露给上层 (parser / sources) 用
export { pickRoute, getProvider, llm } from '@/lib/llm-router'
```

**核心原则**:
- **业务语义命名** (classifyIntel / generateWeekly / searchIntel),不暴露 LLM 术语
- **自动 traceId 串联** — 高层调用不必关心 traceId
- **自动重试** — 429 + 5xx 重试 2 次,网络错误重试 1 次
- **JSON 输出校验** — 解析失败 → retry 1 次 → 仍失败 → 抛出 `LLMParseError`

---

## 3. 文件结构

```
src/lib/llm-client.ts    # 单文件 (≤ 200 行目标)
```

---

## 4. 关键实现细节

### 4.1 classifyIntel (核心)

**职责**: 把 `RawItem[]` → `IntelItem[]`,期间调用 2 次 LLM:
1. 第一次 (summary): 分类 + 摘要 → L1 字段 (category / summary)
2. 第二次 (score): 评分 + why_it_matters → L2 字段 (impact_area / score / time_sensitivity)

```typescript
export async function classifyIntel(req: ClassifyRequest): Promise<ClassifyResult> {
  const traceId = req.traceId ?? newTraceId()
  const log = createLogger('M1d')
  
  return withTrace(traceId, async () => {
    log.info('classify start', { count: req.items.length, traceId })
    
    // Step 1: summary + category (走 Minimax 路由)
    const summaries = await batchedLLMCall(
      req.items,
      item => llm.chat('summary', {
        system: SUMMARY_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: stringifyItem(item) }],
        jsonMode: true,
        maxTokens: 500
      }),
      { batchSize: 10, traceId }
    )
    
    // Step 2: score + why_it_matters (走 Ark pro 路由)
    const merged = mergeWithSummary(req.items, summaries)
    const scored = await batchedLLMCall(
      merged,
      item => llm.chat('score', {
        system: SCORE_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: stringifyItem(item) }],
        jsonMode: true,
        maxTokens: 800
      }),
      { batchSize: 5, traceId }  // score 限 batch 小,因为输入更长
    )
    
    return buildClassifyResult(req.items, scored, traceId)
  })
}
```

### 4.2 重试机制

```typescript
async function chatWithRetry(
  task: LLMTask,
  req: ChatRequest,
  traceId: string,
  maxRetries = 2
): Promise<ChatResponse> {
  const log = createLogger('M1d')
  let lastErr: unknown
  
  for (let i = 0; i <= maxRetries; i++) {
    try {
      return await llm.chat(task, req)
    } catch (err: any) {
      lastErr = err
      const isRetryable = 
        err.code === 'RATE_LIMIT' || 
        err.code === 'SERVER' ||
        err.code === 'NETWORK'
      
      if (!isRetryable || i === maxRetries) throw err
      
      const waitSec = err.retryAfter ?? Math.pow(2, i)  // 指数退避
      log.warn(`retry ${i+1}/${maxRetries}`, { 
        task, code: err.code, waitSec, traceId 
      })
      await sleep(waitSec * 1000)
    }
  }
  throw lastErr
}
```

### 4.3 JSON 校验与 fallback

```typescript
function parseJSON<T>(raw: string, fallback: T, context: string): T {
  try {
    return JSON.parse(raw)
  } catch {
    // 简单修复:strip markdown 包裹
    const stripped = raw.replace(/^```json?\n?/, '').replace(/\n?```$/, '').trim()
    try {
      return JSON.parse(stripped)
    } catch {
      const log = createLogger('M1d')
      log.error('JSON parse failed', { context, raw: raw.slice(0, 200) })
      return fallback
    }
  }
}
```

### 4.4 batchedLLMCall

**批量并行** (每批 max N 个,并发上限 3):

```typescript
async function batchedLLMCall<T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
  opts: { batchSize: number; traceId: string }
): Promise<R[]> {
  const results: R[] = []
  const concurrency = 3
  
  for (let i = 0; i < items.length; i += opts.batchSize) {
    const batch = items.slice(i, i + opts.batchSize)
    const batchResults = await pMap(batch, fn, { concurrency })
    results.push(...batchResults)
  }
  return results
}
```

**pMap 用法**: 用户装 `p-map`,是 M0 锁定依赖之一 (PRD §6.1)。

### 4.5 generateWeekly

**输入**: `IntelItem[]` (本周 + 上周)
**输出**: 800-1500 字 markdown 文本

```typescript
export async function generateWeekly(req: WeeklyRequest): Promise<string> {
  const traceId = newTraceId()
  const log = createLogger('M1d')
  
  return withTrace(traceId, async () => {
    log.info('weekly start', { count: req.items.length, traceId })
    
    const prompt = buildWeeklyPrompt(req.items, req.startDate, req.endDate)
    const res = await chatWithRetry('weekly', {
      system: WEEKLY_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 4096,
      temperature: 0.5     // 周报需要更确定性
    }, traceId)
    
    return res.content
  })
}
```

### 4.6 searchIntel (代理)

```typescript
export async function searchIntel(req: SearchRequest): Promise<SearchResult[]> {
  const traceId = newTraceId()
  const log = createLogger('M1d')
  log.info('search start', { query: req.query, traceId })
  
  try {
    return await llm.search({ query: req.query, maxResults: req.maxResults ?? 5 })
  } catch (err: any) {
    if (err.code === 'TOKEN_EXPIRED') {
      log.warn('Minimax token expired, prompting re-auth', { traceId })
    }
    throw err
  }
}
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `classify.test.ts` | mock llm → 正常路径 / 解析失败兜底 / 分类+评分两次调用顺序 |
| `weekly.test.ts` | mock → 返回 markdown / 超长 prompt 处理 |
| `search.test.ts` | mock → 返回 SearchResult[] / token expired 提示 |
| `retry.test.ts` | mock 顺序: 失败→重试→成功 / RATE_LIMIT/SERVER 可重试 / AUTH/PARSE 不可重试 |
| `json-parse.test.ts` | 合法 JSON / markdown 包裹 / 完全损坏 → 三种 fallback |

**覆盖目标**: ≥ 85%

---

## 6. 已知坑

- **两次 LLM 调用** (summary + score) 增加延迟,可考虑并行 (v2)
- **batch 大小** summary 用 10 (输入短),score 用 5 (输入长),过大可能超 token
- **重试次数上限 2** — 防止配额耗尽
- **JSON 修复简陋** 只处理 markdown 包裹,更复杂用 `jsonrepair` 库 (v2)
- **search 返回是 m2.7 编的** 不是真实搜索,需 §6 已知坑已记录
- **token expired 处理** v1 仅 log.warn,真正 re-auth 留给 M-debug 处理

---

## 7. 自检清单

```
□ src/lib/llm-client.ts 单文件 ≤ 200 行
□ export 与 §2 对外接口一致
□ 单元测试覆盖:重试 × JSON 解析 × batch × 各业务函数
□ ?debug=M1d 时能看到完整调用链
□ docs/handoff/M1d-llm-client.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/llm-client.ts` (单文件) |
| 测试 | `tests/unit/lib/llm-client.test.ts` |
| Handoff | `docs/handoff/M1d-llm-client.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **M1 序列全完成条件**: M1a + M1b + M1c + M1d 全部完工
>
> **关联**: PRD v1.4 §7 双供应商路由、§10.5 调试基础设施