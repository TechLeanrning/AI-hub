<script setup lang="ts">
// src/components/infra/PricingBoard.vue
// v1.1.3 重做 (proposal 2026-07-14-infra-ranking-v3 §2.3): 只显示 LLM 抓取价格
// - 砍 legacyPricing prop (v1.1.2 旧 ark/minimax pricing 已删)
// - 数据源: useInfra().llmPricing (LLM 实时联网抓, vendor 动态)
// - 显示: 表格 (vendor / model / 输入价 / 输出价 / 来源)
//
// v1.1.5 改造 (per 用户 2026-07-14 反馈 "厂商活动与计划与 LLM 价格市场 (实时抓取) 没有同步刷新"):
// - 加 loading prop + refresh emit + 刷新按钮 (与 RankingList / CampaignList 一致)
// - 进页面默认读 IndexedDB 缓存, 用户手动点 3 个 section 按钮 / 页面"刷新全部"才拉新数据
// - 按钮 disabled = loading (避免重复点击)

import type { PricingRecord } from '@/types/source'
import { getVendorColor } from '@/lib/utils/vendorColor'
import { useAuthStore } from '@/stores/auth.store'

export interface PricingBoardProps {
  /** v1.1.3: 来自 llm-pricing source 的最新抓取 (vendor 动态, LLM 自由返回) */
  llmPricing: PricingRecord[]
  /** v1.1.5: 加载态 — 来自父 store.loading (与 RankingList / CampaignList 一致) */
  loading?: boolean
}

const props = withDefaults(defineProps<PricingBoardProps>(), { loading: false })

// v1.1.5: refresh emit — 父组件绑 refreshLlmPricing
const emit = defineEmits<{ (e: 'refresh'): void }>()

// v1.1.41: 仅管理员登录后显示刷新按钮
const auth = useAuthStore()

// v1.1.20: 统一单位"元/百万 tokens" (官方定价页标准)
// - 来源单位: official/openrouter 原生 /百万; LLM 抓取 (llm-fetched) prompt 要求 /千 → ×1000
// - USD 行: 显示 $X/百万 + 换算 ≈¥ (固定汇率 7.2, 标注仅供参考)
const USD_TO_CNY = 7.2

function perMillion(value: number | undefined, source: string): number | undefined {
  if (value === undefined || value === 0) return undefined
  const isLLMFetched = (source ?? '').startsWith('llm-fetched')
  return isLLMFetched ? value * 1000 : value
}

function formatPrice(value: number | undefined, currency: 'CNY' | 'USD' | undefined, source: string): { text: string; title: string } {
  const perM = perMillion(value, source)
  if (perM === undefined) return { text: '-', title: '' }
  if (currency === 'USD') {
    const cny = perM * USD_TO_CNY
    return {
      text: `$${perM}/百万`,
      title: `≈¥${cny.toFixed(2)}/百万 (汇率 ${USD_TO_CNY}, 仅供参考)`
    }
  }
  return { text: `¥${perM}/百万`, title: '' }
}

function formatContext(ctx?: number): string {
  if (ctx === undefined || ctx === 0) return '-'
  return ctx >= 1000 ? `${(ctx / 1000).toFixed(1)}K` : String(ctx)
}

function sourceLabel(record: PricingRecord): { text: string; cls: string } {
  const src = (record.meta?.source as string | undefined) ?? 'unknown'
  if (src === 'openrouter') return { text: 'OpenRouter', cls: 'bg-emerald-200 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200' }
  if (src === 'llm-fetched-v1.1.8' || src === 'llm-fetched-v1.1.5' || src === 'llm-fetched-v1.1.3' || src === 'llm-fetched-v1.1.2') return { text: 'LLM 抓取', cls: 'bg-blue-200 text-blue-900 dark:bg-blue-900/40 dark:text-blue-200' }
  if (src === 'hardcoded-v1') return { text: '硬编码', cls: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300' }
  // v1.1.36: 官方实测 (官方页直连/内置实测) 与"参考值/兜底"分标签 — 旧版全显示"兜底"误导
  //   (deepseek ¥3/¥6 是官方实测, 却和 FALLBACK 估值一样显示"兜底" → 用户误判)
  if (src === 'official-deepseek' || src === 'official-embedded') return { text: '官方', cls: 'bg-green-200 text-green-900 dark:bg-green-900/40 dark:text-green-200' }
  // v1.1.32: 人工核对参考价 (OR 未覆盖时兜底) — 区别于官方实测与 FALLBACK
  if (src === 'official-ref') return { text: '参考', cls: 'bg-indigo-200 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-200' }
  if (src === 'fallback') return { text: '兜底', cls: 'bg-amber-200 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200' }
  return { text: src, cls: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300' }
}
</script>

<template>
  <section
    class="pricing-board rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    data-test="pricing-board"
  >
    <header class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">
          LLM 价格市场 (实时抓取)
        </h2>
        <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          共 {{ llmPricing.length }} 个模型 · LLM 联网抓取, 仅供参考, 实际以下单为准
        </p>
      </div>
      <!-- v1.1.5: refresh 按钮 (与 RankingList / CampaignList 一致) -->
      <button
        v-if="auth.isLoggedIn"
        type="button"
        class="rounded bg-blue-500 px-3 py-1 text-xs text-white hover:bg-blue-600 disabled:opacity-50"
        :disabled="props.loading"
        data-test="pricing-refresh-btn"
        @click="emit('refresh')"
      >
        {{ props.loading ? '刷新中...' : '刷新价格' }}
      </button>
    </header>

    <div
      v-if="llmPricing.length === 0"
      class="py-8 text-center text-sm text-gray-500 dark:text-gray-400"
    >
      暂无价格数据, 点击 "刷新价格" 加载
    </div>

    <div
      v-else
      class="overflow-x-auto"
    >
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b border-gray-200 dark:border-gray-700">
            <th class="px-2 py-2 text-left text-xs font-semibold text-gray-700 dark:text-gray-300">
              厂商
            </th>
            <th class="px-2 py-2 text-left text-xs font-semibold text-gray-700 dark:text-gray-300">
              模型
            </th>
            <th class="px-2 py-2 text-right text-xs font-semibold text-gray-700 dark:text-gray-300">
              输入 (元/百万)
            </th>
            <th class="px-2 py-2 text-right text-xs font-semibold text-gray-700 dark:text-gray-300">
              输出 (元/百万)
            </th>
            <th class="px-2 py-2 text-right text-xs font-semibold text-gray-700 dark:text-gray-300">
              上下文
            </th>
            <th class="px-2 py-2 text-left text-xs font-semibold text-gray-700 dark:text-gray-300">
              来源
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(row, idx) in llmPricing"
            :key="`${row.vendor}-${row.model}-${idx}`"
            class="border-b border-gray-100 dark:border-gray-700"
            :data-vendor="row.vendor"
          >
            <td class="px-2 py-2">
              <span
                :class="['rounded px-2 py-0.5 text-xs', getVendorColor(row.vendor).bg, getVendorColor(row.vendor).text]"
              >
                {{ getVendorColor(row.vendor).label }}
              </span>
            </td>
            <td class="px-2 py-2 font-mono text-gray-900 dark:text-gray-100">
              {{ row.model }}
            </td>
            <td class="px-2 py-2 text-right font-mono text-gray-900 dark:text-gray-100">
              <span
                :title="formatPrice(row.inputPrice, row.currency, String(row.meta?.source ?? '')).title"
              >{{ formatPrice(row.inputPrice, row.currency, String(row.meta?.source ?? '')).text }}</span>
            </td>
            <td class="px-2 py-2 text-right font-mono text-gray-900 dark:text-gray-100">
              <span
                :title="formatPrice(row.outputPrice, row.currency, String(row.meta?.source ?? '')).title"
              >{{ formatPrice(row.outputPrice, row.currency, String(row.meta?.source ?? '')).text }}</span>
            </td>
            <td class="px-2 py-2 text-right text-gray-700 dark:text-gray-300">
              {{ formatContext(row.contextWindow) }}
            </td>
            <td class="px-2 py-2">
              <span
                :class="['rounded px-2 py-0.5 text-xs', sourceLabel(row).cls]"
              >
                {{ sourceLabel(row).text }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>