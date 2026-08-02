<script setup lang="ts">
// src/components/infra/RankingList.vue
// v1.1.3 重做 (proposal 2026-07-14-infra-ranking-v3 §2.3): 二维表格
// - rows = 10 唯一 model (LLM 动态决定的 vendor+model 组合)
// - cols = 8 维度 (coding/agent/reasoning/math/multimodal/general/speed/tool)
// - cells = 该 model 在该 dim 的 score (1-10), 缺位 "—"
// - tooltip 显示 reason (≤40 字)
// - 必显式标注 "AI 推测, 仅供参考"
//
// 数据形态: ModelRanking[] = 10 model × 8 dim = 80 entries (期望)
//
// v1.1.4 加 (per 用户 2026-07-14 需求): 综合排名 section
// - 按 8 维平均 score 降序排序
// - 显示 rank 1-N + 厂商 chip + model 名 + 优势维度 (score ≥8)
//
// v1.1.5 (per 用户 2026-07-14 决策):
// - 字段名 position → score
// - score 1-10, **10=最强, 1=最弱** (v1.1.3 1=最强 翻转)
// - 8 维 cost → tool (工具调用)
// - 比例 6:4 → 7:3 (国内:海外)
// - 综合排名 avg score 降序, **与下面表格完全一致** (同一份数据, score 高的排前)

import { computed } from 'vue'
import type { ModelRanking, RankingDimension, Vendor } from '@/types/source'
import { DIMENSION_LABELS, VALID_DIMENSIONS } from '@/types/source'
import { getVendorColor } from '@/lib/utils/vendorColor'
import { computeWeightedScore } from '@/lib/sources-ranking-llm'
import { useAuthStore } from '@/stores/auth.store'

export interface RankingListProps {
  items: ModelRanking[]
  loading?: boolean
}

const props = withDefaults(defineProps<RankingListProps>(), { loading: false })

const emit = defineEmits<{ (e: 'refresh'): void }>()

// v1.1.41: 仅管理员登录后显示刷新按钮
const auth = useAuthStore()

/** 唯一 model 行: 用 vendor+model 拼接作 key */
interface ModelRow {
  key: string
  vendor: Vendor
  model: string
  displayName: string  // 优先 model, fallback vendor
}

const modelRows = computed<ModelRow[]>(() => {
  const seen = new Map<string, ModelRow>()
  for (const item of props.items) {
    const k = `${item.vendor}::${item.model}`
    if (!seen.has(k)) {
      seen.set(k, {
        key: k,
        vendor: item.vendor,
        model: item.model,
        displayName: item.model || item.vendor
      })
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.displayName.localeCompare(b.displayName))
})

/** v1.1.5: 综合排名 — 8 维平均 score 降序, 优势维度 = score ≥8 */
interface OverallRow extends ModelRow {
  overallScore: number
  bestDims: RankingDimension[]
  hasAnyRank: boolean
}

const overallRanking = computed<OverallRow[]>(() => {
  return modelRows.value
    .map((row) => {
      const entries = props.items.filter((it) => it.vendor === row.vendor && it.model === row.model)
      if (entries.length === 0) {
        return { ...row, overallScore: -1, bestDims: [], hasAnyRank: false }
      }
      // v1.1.11: 加权平均 (与 lib enforceDomesticOverseasRatio 一致), coding/agent/reasoning 占 70%
      // 旧版简单平均让 speed/tool 稀释核心能力分, 导致 deepseek-v4 (各维均衡) 排在 kimi-k3 (coding/agent 强但 speed 低) 前面
      const scores: Record<string, number> = {}
      for (const e of entries) {
        scores[e.dimension] = e.score
      }
      const avg = computeWeightedScore(scores)
      const best = entries
        .filter((e) => e.score >= 8)
        .sort((a, b) => b.score - a.score)
        .map((e) => e.dimension)
      return {
        ...row,
        overallScore: Math.round(avg * 100) / 100,
        bestDims: best,
        hasAnyRank: true
      }
    })
    // 降序: 高分靠前
    .sort((a, b) => b.overallScore - a.overallScore)
})

/** 给定 (model row, dimension) 找对应 entry 的 score */
function rankFor(row: ModelRow, dim: RankingDimension): { score: number; reason: string } | null {
  const entry = props.items.find((it) => it.vendor === row.vendor && it.model === row.model && it.dimension === dim)
  return entry ? { score: entry.score, reason: entry.reason } : null
}

/** 表格 cols (固定 8 维, 来自 VALID_DIMENSIONS) */
const dimensions = VALID_DIMENSIONS

const hasItems = computed(() => modelRows.value.length > 0)
const hasOverall = computed(() => overallRanking.value.some((r) => r.hasAnyRank))

/** v1.1.5: score 1-10 上色 — 8-10 绿, 5-7 黄, 1-4 灰 (高分=强) */
function cellColor(score: number): string {
  if (score >= 8) return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100'
  if (score >= 5) return 'bg-yellow-100 text-yellow-900 dark:bg-yellow-900 dark:text-yellow-100'
  return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
}

/** v1.1.5: 综合排名 medal 颜色 — 金/银/铜 (rank 1/2/3) */
function medalColor(rank: number): string {
  if (rank === 1) return 'bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100'
  if (rank === 2) return 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100'
  if (rank === 3) return 'bg-orange-100 text-orange-900 dark:bg-orange-900 dark:text-orange-100'
  return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
}
</script>

<template>
  <section
    class="ranking-list rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    data-test="ranking-list"
  >
    <header class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">
          模型市场 Top {{ modelRows.length || 10 }} × {{ dimensions.length }} 维度
        </h2>
        <p class="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
          ⚠️ AI 推测, 仅供参考 — 排名基于 LLM 在线推断, 每维 1-10 分 · 参考比例 7 国内 : 3 海外
        </p>
      </div>
      <button
        v-if="auth.isLoggedIn"
        type="button"
        class="rounded bg-blue-500 px-3 py-1 text-xs text-white hover:bg-blue-600 disabled:opacity-50"
        :disabled="loading"
        data-test="ranking-refresh-btn"
        @click="emit('refresh')"
      >
        {{ loading ? '刷新中...' : '刷新排名' }}
      </button>
    </header>

    <div
      v-if="!hasItems && !loading"
      class="py-8 text-center text-sm text-gray-500 dark:text-gray-400"
    >
      暂无排名数据, 点击刷新按钮生成
    </div>

    <template v-else>
      <!-- v1.1.5: 综合排名 (按 8 维平均 score 降序, 与下面表格完全一致) -->
      <div
        v-if="hasOverall"
        class="mb-4"
        data-test="overall-ranking"
      >
        <h3 class="mb-2 text-sm font-semibold text-gray-800 dark:text-gray-200">
          🏆 综合排名 (按加权分降序, coding/agent/reasoning 占 70%)
        </h3>
        <ol class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
          <li
            v-for="(row, idx) in overallRanking"
            v-show="row.hasAnyRank"
            :key="row.key"
            class="flex items-center gap-2 rounded border border-gray-100 bg-gray-50 p-2 dark:border-gray-700 dark:bg-gray-900"
            :data-vendor="row.vendor"
            :data-model="row.model"
            :data-rank="idx + 1"
          >
            <span
              :class="['inline-flex h-7 w-7 items-center justify-center rounded-full font-mono text-sm font-bold', medalColor(idx + 1)]"
            >
              {{ idx + 1 }}
            </span>
            <div class="flex min-w-0 flex-1 flex-col">
              <div class="flex items-center gap-1">
                <span class="truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                  {{ row.displayName }}
                </span>
                <span
                  :class="['shrink-0 rounded px-1.5 py-0.5 text-[10px]', getVendorColor(row.vendor).bg, getVendorColor(row.vendor).text]"
                >
                  {{ getVendorColor(row.vendor).label }}
                </span>
              </div>
              <div
                v-if="row.bestDims.length > 0"
                class="mt-0.5 flex flex-wrap gap-1"
              >
                <span
                  v-for="dim in row.bestDims"
                  :key="dim"
                  class="rounded bg-emerald-100 px-1 py-0.5 text-[10px] text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                  :title="DIMENSION_LABELS[dim]"
                >
                  ✓{{ DIMENSION_LABELS[dim] }}
                </span>
              </div>
            </div>
            <span
              class="shrink-0 rounded bg-blue-100 px-2 py-0.5 font-mono text-xs text-blue-900 dark:bg-blue-900/40 dark:text-blue-200"
              :title="`加权 score (coding/agent/reasoning 70%): ${row.overallScore}`"
            >
              avg {{ row.overallScore.toFixed(1) }}
            </span>
          </li>
        </ol>
      </div>

      <!-- 8 维详细表格 (与综合排名同一份数据, score 高的同色块对应) -->
      <div class="overflow-x-auto">
        <table
          class="w-full border-collapse text-sm"
          data-test="ranking-table"
        >
          <thead>
            <tr class="border-b border-gray-200 dark:border-gray-700">
              <th
                class="sticky left-0 z-10 bg-white px-3 py-2 text-left font-medium text-gray-900 dark:bg-gray-800 dark:text-gray-100"
              >
                Model
              </th>
              <th
                v-for="dim in dimensions"
                :key="dim"
                class="px-3 py-2 text-center font-medium text-gray-700 dark:text-gray-300"
              >
                {{ DIMENSION_LABELS[dim] }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in modelRows"
              :key="row.key"
              class="border-b border-gray-100 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-900"
              :data-vendor="row.vendor"
              :data-model="row.model"
            >
              <td class="sticky left-0 z-10 bg-white px-3 py-2 dark:bg-gray-800">
                <div class="flex flex-col gap-0.5">
                  <span class="font-medium text-gray-900 dark:text-gray-100">
                    {{ row.displayName }}
                  </span>
                  <span
                    :class="['inline-block w-fit rounded px-1.5 py-0.5 text-[10px]', getVendorColor(row.vendor).bg, getVendorColor(row.vendor).text]"
                  >
                    {{ getVendorColor(row.vendor).label }}
                  </span>
                </div>
              </td>
              <td
                v-for="dim in dimensions"
                :key="dim"
                class="px-2 py-2 text-center"
                :data-dim="dim"
              >
                <span
                  v-if="rankFor(row, dim)"
                  :class="['inline-block min-w-[2rem] rounded px-2 py-1 font-mono text-xs font-bold', cellColor(rankFor(row, dim)!.score)]"
                  :title="rankFor(row, dim)!.reason"
                >
                  {{ rankFor(row, dim)!.score }}
                </span>
                <span
                  v-else
                  class="text-xs text-gray-400 dark:text-gray-600"
                >
                  —
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>