# 模块规格: M7-ui-infra (Infra Watch UI 组件)

> **模块**: M7-ui-infra
> **依赖**: M2c (pricing sources) + M4 (storage) + Vue 3
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §4.4 §8.3 §9.5

---

## 1. 输入依赖

- **M2c-sources-pricing** — `fetchArkPricing`, `fetchMinimaxPricing`
- **M4-storage** — `savePricingRecord`, `getLatestPricingForModel`
- **types/source.ts** — `PricingRecord`
- **M9-views** 提供路由 `/infra`

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/components/infra/PricingCard.vue ===
interface PricingCardProps {
  record: PricingRecord
  previous?: PricingRecord        // 上次记录 (用于显示 delta)
  showDelta?: boolean             // 默认 true
}

// === src/components/infra/PricingTimeline.vue ===
defineProps<{
  vendor: 'ark' | 'minimax' | 'openai' | 'anthropic'
  history: PricingRecord[]        // 按时间倒序
}>()

// === src/components/infra/QuotaCard.vue ===
interface QuotaCardProps {
  provider: 'ark' | 'minimax'
  used: number
  total: number
  resetAt?: string
  warningThreshold?: number        // 默认 0.2 (20%)
}

// === src/components/infra/RefreshPricingButton.vue ===
defineEmits<{
  (e: 'refresh'): void
}>()

// === src/composables/useInfra.ts ===
export interface UseInfraReturn {
  arkPricing: Ref<PricingRecord[]>
  minimaxPricing: Ref<PricingRecord[]>
  arkQuota: Ref<{ used: number; total: number; resetAt?: string }>
  minimaxQuota: Ref<{ used: number; total: number }>
  refresh: () => Promise<void>
  loading: Ref<boolean>
}
export function useInfra(): UseInfraReturn
```

---

## 3. 文件结构

```
src/components/infra/
├── PricingCard.vue           # 单个模型价格卡片
├── PricingTimeline.vue       # 价格时间线 (自写 SVG)
├── PricingComparisonTable.vue # 多 vendor 对比表
├── QuotaCard.vue             # 配额卡片 (Ark / Minimax)
├── RefreshPricingButton.vue  # "刷新价格"按钮
└── PricingChangeAlert.vue    # 价格变化提醒 (banner)
```

`src/composables/useInfra.ts`

---

## 4. 关键实现细节

### 4.1 PricingCard.vue

```vue
<template>
  <article class="pricing-card border rounded-lg p-4 hover:shadow-md">
    <header class="flex items-center justify-between mb-3">
      <h3 class="font-semibold text-base">{{ record.model }}</h3>
      <VendorBadge :vendor="record.vendor" />
    </header>
    
    <dl class="grid grid-cols-2 gap-2 text-sm">
      <div>
        <dt class="text-gray-500 text-xs">输入</dt>
        <dd class="font-mono">
          {{ formatPrice(record.inputPrice) }}
          <span v-if="showDelta && delta?.input" 
                :class="delta.input > 0 ? 'text-red-500' : 'text-green-500'">
            {{ delta.input > 0 ? '↑' : '↓' }} {{ Math.abs(delta.input * 100).toFixed(1) }}%
          </span>
        </dd>
      </div>
      <div>
        <dt class="text-gray-500 text-xs">输出</dt>
        <dd class="font-mono">
          {{ formatPrice(record.outputPrice) }}
          <span v-if="showDelta && delta?.output"
                :class="delta.output > 0 ? 'text-red-500' : 'text-green-500'">
            {{ delta.output > 0 ? '↑' : '↓' }} {{ Math.abs(delta.output * 100).toFixed(1) }}%
          </span>
        </dd>
      </div>
    </dl>
    
    <footer class="mt-3 pt-3 border-t border-gray-100 text-xs text-gray-500">
      上下文: {{ formatContext(record.contextWindow) }}
      · 更新于 {{ formatRelative(record.changedAt) }}
    </footer>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PricingRecord } from '@/types/source'

const props = defineProps<PricingCardProps>()

const delta = computed(() => {
  if (!props.previous) return null
  const inDelta = props.record.inputPrice && props.previous.inputPrice
    ? (props.record.inputPrice - props.previous.inputPrice) / props.previous.inputPrice
    : undefined
  const outDelta = props.record.outputPrice && props.previous.outputPrice
    ? (props.record.outputPrice - props.previous.outputPrice) / props.previous.outputPrice
    : undefined
  return { input: inDelta, output: outDelta }
})

function formatPrice(price?: number): string {
  if (price === undefined) return '-'
  return `¥${price}/千tokens`
}

function formatContext(ctx?: number): string {
  if (!ctx) return '-'
  return ctx >= 1000 ? `${ctx / 1000}K` : `${ctx}`
}

function formatRelative(iso: string): string {
  const d = new Date(iso)
  const days = Math.floor((Date.now() - d.getTime()) / (24 * 60 * 60 * 1000))
  if (days === 0) return '今天'
  if (days === 1) return '昨天'
  return `${days} 天前`
}
</script>
```

### 4.2 QuotaCard.vue (含预警)

```vue
<template>
  <article :class="['quota-card', 'border', 'rounded-lg', 'p-4', cardBorderClass]">
    <header class="flex items-center justify-between mb-2">
      <h3 class="font-semibold">{{ providerLabel }}</h3>
      <span :class="['text-xs', 'px-2', 'py-0.5', 'rounded', badgeClass]">
        {{ statusLabel }}
      </span>
    </header>
    
    <div class="mb-2">
      <div class="text-2xl font-mono">{{ used.toLocaleString() }} / {{ total.toLocaleString() }}</div>
      <div class="text-xs text-gray-500">
        {{ percentUsed.toFixed(1) }}% 使用
        <span v-if="resetAt"> · {{ resetAtLabel }} 重置</span>
      </div>
    </div>
    
    <div class="h-2 bg-gray-200 rounded">
      <div :class="['h-2', 'rounded', barClass]" :style="{ width: `${percentUsed}%` }" />
    </div>
    
    <p v-if="isWarning" class="mt-2 text-xs text-yellow-700">
      ⚠️ 剩余不足 {{ ((1 - warningThreshold) * 100) }}%,建议减少调用
    </p>
    <p v-if="isCritical" class="mt-2 text-xs text-red-700">
      🚨 剩余不足 10%,已降级为只缓存不解析
    </p>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'

const props = withDefaults(defineProps<QuotaCardProps>(), {
  warningThreshold: 0.2
})

const percentUsed = computed(() => (props.used / props.total) * 100)
const remainingPercent = computed(() => 1 - percentUsed.value / 100)

const isWarning = computed(() => remainingPercent.value < props.warningThreshold && remainingPercent.value > 0.1)
const isCritical = computed(() => remainingPercent.value <= 0.1)

const cardBorderClass = computed(() => 
  isCritical.value ? 'border-red-500' :
  isWarning.value ? 'border-yellow-500' : 'border-gray-200'
)

const barClass = computed(() =>
  isCritical.value ? 'bg-red-500' :
  isWarning.value ? 'bg-yellow-500' : 'bg-blue-500'
)

const badgeClass = computed(() =>
  isCritical.value ? 'bg-red-100 text-red-900' :
  isWarning.value ? 'bg-yellow-100 text-yellow-900' : 'bg-green-100 text-green-900'
)

const statusLabel = computed(() =>
  isCritical.value ? '严重' :
  isWarning.value ? '警告' : '正常'
)

const providerLabel = computed(() => 
  props.provider === 'ark' ? '火山方舟 Agent Plan' : 'Minimax Plus'
)

const resetAtLabel = computed(() => {
  if (!props.resetAt) return ''
  return dayjs(props.resetAt).format('MM-DD')
})
</script>
```

### 4.3 PricingTimeline.vue (自写 SVG)

```vue
<template>
  <div class="pricing-timeline">
    <h3 class="text-sm font-semibold mb-2">{{ vendor }} 价格时间线</h3>
    <svg :width="width" :height="height" class="bg-gray-50 rounded">
      <!-- y 轴:价格 -->
      <line x1="40" :y1="20" x2="40" :y2="height - 20" stroke="gray" />
      <!-- x 轴:时间 -->
      <line x1="40" :y1="height - 20" :x2="width - 10" :y2="height - 20" stroke="gray" />
      
      <!-- 数据点 + 折线 -->
      <polyline :points="linePoints" fill="none" stroke="blue" stroke-width="2" />
      <circle 
        v-for="(p, i) in history" 
        :key="i"
        :cx="40 + (i / (history.length - 1)) * (width - 50)"
        :cy="20 + (1 - p.outputPrice! / maxPrice) * (height - 40)"
        r="3" 
        fill="blue"
      >
        <title>{{ p.model }}: ¥{{ p.outputPrice }} ({{ p.changedAt }})</title>
      </circle>
    </svg>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PricingRecord } from '@/types/source'

const props = defineProps<{ vendor: PricingRecord['vendor']; history: PricingRecord[] }>()

const width = 400
const height = 150
const maxPrice = computed(() => Math.max(...props.history.map(h => h.outputPrice ?? 0), 1))

const linePoints = computed(() =>
  props.history
    .map((p, i) => {
      const x = 40 + (i / (props.history.length - 1)) * (width - 50)
      const y = 20 + (1 - (p.outputPrice ?? 0) / maxPrice.value) * (height - 40)
      return `${x},${y}`
    })
    .join(' ')
)
</script>
```

### 4.4 useInfra.ts (调用 arkcli / mmx quota)

```typescript
import { ref, computed } from 'vue'
import { fetchArkPricing, fetchMinimaxPricing } from '@/lib/sources-pricing'
import { savePricingRecord, getLatestPricingForModel } from '@/lib/storage-cache'
import { createLogger } from '@/lib/debug-logger'

const log = createLogger('M7')

export function useInfra() {
  const arkPricing = ref<PricingRecord[]>([])
  const minimaxPricing = ref<PricingRecord[]>([])
  const arkQuota = ref({ used: 0, total: 20000, resetAt: undefined as string | undefined })
  const minimaxQuota = ref({ used: 0, total: 100 })
  const loading = ref(false)
  
  const refresh = async () => {
    loading.value = true
    try {
      // 抓取
      const [ark, minimax] = await Promise.all([
        fetchArkPricing(),
        fetchMinimaxPricing()
      ])
      
      // 入库 + 检测变化
      for (const r of [...ark, ...minimax]) {
        const previous = await getLatestPricingForModel(r.vendor, r.model)
        await savePricingRecord(r)
        if (previous && hasPriceChanged(previous, r)) {
          log.info('price changed', { model: r.model, vendor: r.vendor })
        }
      }
      
      // 加载所有
      arkPricing.value = ark
      minimaxPricing.value = minimax
      
      // 拉配额
      await refreshQuotas()
    } finally {
      loading.value = false
    }
  }
  
  const refreshQuotas = async () => {
    // v1: 通过 settings 调试按钮手动拉 (arkcli / mmx 命令是后端)
    // v2: 走 HTTP API 直连
  }
  
  return {
    arkPricing,
    minimaxPricing,
    arkQuota,
    minimaxQuota,
    refresh,
    loading
  }
}

function hasPriceChanged(a: PricingRecord, b: PricingRecord): boolean {
  return a.inputPrice !== b.inputPrice || a.outputPrice !== b.outputPrice
}
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `PricingCard.test.ts` | 渲染 / delta 计算 (涨/跌/无变化) / 显示原价 |
| `QuotaCard.test.ts` | 正常/警告/严重 三种状态样式 |
| `PricingTimeline.test.ts` | 单点/多点/单点也能渲染 (边界) |
| `useInfra.test.ts` | mock M2c → refresh / 价格变化检测 |

**覆盖目标**: 组件 ≥ 70%,composable ≥ 85%

---

## 6. 已知坑

- **arkcli 配额需后端调用** v1 在 Settings 调试面板手动触发,不能自动定时
- **价格变化 banner** v1 实现简单版本,只在 console 打印
- **时区** changedAt 用本地时间,可能跨时区显示不一致
- **空历史** Timeline 不能除零,要 fallback
- **多 vendor 对比** 同模型不同 vendor,需对齐模型名 (v1 简化)

---

## 7. 自检清单

```
□ 6 个组件 + 1 个 composable 按 §3 布局
□ QuotaCard 3 状态 (正常/警告/严重) 样式正确
□ PricingCard delta 计算 3 种 case 正确
□ 单测覆盖
□ docs/handoff/M7-ui-infra.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/components/infra/*.vue` (6 个) + `composables/useInfra.ts` |
| 测试 | `tests/unit/components/infra/*.test.ts` |
| Handoff | `docs/handoff/M7-ui-infra.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.4 Infra Watch 展示、§8.3 L2 pricing
>
> **下一步**: M5 + M6 + M7 都完成后,才能开 M9 (views)