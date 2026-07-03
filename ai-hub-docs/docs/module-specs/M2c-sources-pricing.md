# 模块规格: M2c-sources-pricing (L2 价格监控)

> **模块**: M2c-sources-pricing
> **依赖**: M0 (脚手架)
> **预估工期**: 0.3 天
> **关联**: PRD v1.4 §4.1 §8.3

---

## 1. 输入依赖

- **M0-bootstrap** — `createLogger`, `safeCall`
- **types/source.ts** — `Source` 接口

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/sources-pricing-ark.ts ===
export const arkPricingSource: Source
export type ArkPricingRecord = PricingRecord
export async function fetchArkPricing(): Promise<PricingRecord[]>

// === src/lib/sources-pricing-minimax.ts ===
export const minimaxPricingSource: Source
export type MinimaxPricingRecord = PricingRecord
export async function fetchMinimaxPricing(): Promise<PricingRecord[]>

// === PricingRecord 类型 (types/source.ts 已建) ===
export interface PricingRecord {
  vendor: 'ark' | 'minimax' | 'openai' | 'anthropic'
  model: string
  inputPrice?: number                  // 元/千 tokens
  outputPrice?: number
  contextWindow?: number
  changedAt: string                    // ISO
  delta?: number                       // 与上次相比 (正=涨,负=降)
  meta?: { oldInputPrice?: number; oldOutputPrice?: number }
}
```

---

## 3. 文件结构

```
src/lib/
├── sources-pricing-ark.ts
└── sources-pricing-minimax.ts
```

每个文件: 单文件实现,无子目录。

---

## 4. 关键实现细节

### 4.1 sources-pricing-ark.ts

**数据源**: 调用 `arkcli pricing models --modality LLM` 命令 (后端命令) 或直接 HTTP API

**v1 实现 (后端 CLI)**:
```typescript
export async function fetchArkPricing(): Promise<PricingRecord[]> {
  const log = createLogger('M2c-ark')
  
  return safeCall('M2c-ark', 'fetchPricing', async () => {
    // v1: 用 arkcli 命令 (后端或 Node 环境)
    // v2: 改 HTTP API
    const result = await execArkCli('pricing', ['models', '--modality', 'LLM', '--output', 'json'])
    const data = JSON.parse(result.stdout)
    
    return data.items.flatMap((m: any): PricingRecord[] => {
      return m.ChargeItems
        .filter((c: any) => c.Type === 'InferencePrompt' || c.Type === 'InferenceCompletion')
        .map((c: any): PricingRecord => ({
          vendor: 'ark',
          model: m.FoundationModelName,
          inputPrice: c.Type === 'InferencePrompt' ? c.Price : undefined,
          outputPrice: c.Type === 'InferenceCompletion' ? c.Price : undefined,
          changedAt: new Date().toISOString(),
          meta: { 
            chargeType: c.Type, 
            originalPrice: c.OriginalPrice,
            state: m.State
          }
        }))
    })
  }, [])
}
```

**v2 改造**: 改 HTTP API 走浏览器直连。

**已知坑**:
- arkcli 是 CLI 工具,v1 必须在 Node 环境跑,**纯浏览器 v1 不支持**
- 解决: PricingRecord 数据由用户在 Settings 手动 refresh 触发 (M0 debug panel 加按钮)
- 或者: 数据从 `arkcli pricing plans` 服务端 pre-render 注入

### 4.2 sources-pricing-minimax.ts

**数据源**: 公开价格页 (但 WebFetch 被拒绝) → **v1 用本地缓存**

**v1 实现**:
```typescript
const MINIMAX_PRICING = [
  { model: 'MiniMax-M2.7', inputPrice: 1.0, outputPrice: 8.0, contextWindow: 128000 },  // 估,需实测
  { model: 'MiniMax-M2.7-highspeed', inputPrice: 0.5, outputPrice: 4.0, contextWindow: 128000 }
] as const  // v1: 写死,v2 改动态

export async function fetchMinimaxPricing(): Promise<PricingRecord[]> {
  return MINIMAX_PRICING.map(p => ({
    vendor: 'minimax',
    ...p,
    changedAt: new Date('2026-07-03').toISOString()  // 写死的"基准时间"
  }))
}
```

**v2 改造**: 加 Network panel 抓真实价格,或用户手动输入。

### 4.3 去重与变化检测

```typescript
export async function detectPriceChanges(
  current: PricingRecord[],
  previous: PricingRecord[],
  log: Logger
): Promise<PricingRecord[]> {
  const prevMap = new Map(previous.map(p => [`${p.vendor}:${p.model}`, p]))
  
  return current.map(c => {
    const prev = prevMap.get(`${c.vendor}:${c.model}`)
    if (!prev) return c
    
    const inputDelta = c.inputPrice && prev.inputPrice 
      ? (c.inputPrice - prev.inputPrice) / prev.inputPrice 
      : undefined
    const outputDelta = c.outputPrice && prev.outputPrice
      ? (c.outputPrice - prev.outputPrice) / prev.outputPrice
      : undefined
    
    if (inputDelta || outputDelta) {
      log.info('price changed', {
        model: c.model,
        vendor: c.vendor,
        inputDelta,
        outputDelta
      })
    }
    
    return {
      ...c,
      delta: inputDelta ?? outputDelta,
      meta: { 
        ...c.meta, 
        oldInputPrice: prev.inputPrice, 
        oldOutputPrice: prev.outputPrice 
      }
    }
  })
}
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `sources-pricing-ark.test.ts` | mock execArkCli → 正常 / 命令失败 fallback / JSON 解析 |
| `sources-pricing-minimax.test.ts` | 写死数据返回 / detectPriceChanges 增量计算 |
| `detect-changes.test.ts` | 首次抓取无 delta / 价格变化有 delta / 价格不变无 delta |

**覆盖目标**: ≥ 80%

---

## 6. 已知坑

- **arkcli CLI v1 限制** 必须 Node 环境,纯浏览器跑需要 v2 改造
- **Minimax 价格写死** v1 不实时,v2 要么用户手动要么抓 HTML
- **价格变化不通知** v1 仅 log,v2 加 Settings 通知
- **去重逻辑** `vendor:model` 作为 unique key

---

## 7. 自检清单

```
□ 2 个源文件按 §3 布局
□ PricingRecord 类型与 §2 一致
□ detectPriceChanges 单测覆盖 3 个 case
□ ?debug=M2c 时能看到价格变化日志
□ docs/handoff/M2c-sources-pricing.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/sources-pricing-{ark,minimax}.ts` |
| 测试 | `tests/unit/lib/sources-pricing-*.test.ts` |
| Handoff | `docs/handoff/M2c-sources-pricing.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.1 L2 监控、§8.3 L2 pricing 专用抓取
>
> **下一步**: M2c 完成后,才能开 M7 (UI: Infra)