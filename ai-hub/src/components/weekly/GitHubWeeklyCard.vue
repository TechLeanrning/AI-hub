<script setup lang="ts">
// src/components/weekly/GitHubWeeklyCard.vue
// v1.1.39 (per 用户需求): 周报 GitHub 板块 — 本周新增 AI 项目领域占比饼图 + 万星 Top3 链接
// v1.1.42: 饼图维度从"语言"改为"AI 领域" (LLM/Agent/MCP/多模态等, 用户需求 "分类了解 ai 的趋势占比")
//
// 设计要点:
// - 零依赖 SVG 饼图 (项目 M0 锁包, 不引 ECharts); hover 扇区高亮 + legend 联动
// - 点击 legend 行展开该类 Top5 repo 列表 (交互增值项)
// - 万星 Top3 卡片: 可点击外链 + star 数 + 项目简介 (GitHub 原生描述, v1.1.42 无描述时显示语言/星数兜底); fallback=true 时显示 "本周活跃" 徽标
// - stat 由 parser-weekly 写入 WeeklyInsight.meta.github (旧周报无该字段 → 父组件 v-if 不渲染)
// - 空态: 本周无新增 AI 项目时显示提示

import { computed, ref } from 'vue'
import type { GitHubWeeklyStat, GitHubTypeSlice } from '@/types/intel'

export interface GitHubWeeklyCardProps {
  stat: GitHubWeeklyStat
}

const props = defineProps<GitHubWeeklyCardProps>()

// === 色板 (固定 10 色, 按 index 循环取) ===
const COLORS = [
  '#8b5cf6', // purple-500
  '#3b82f6', // blue-500
  '#10b981', // emerald-500
  '#f59e0b', // amber-500
  '#ef4444', // red-500
  '#06b6d4', // cyan-500
  '#ec4899', // pink-500
  '#84cc16', // lime-500
  '#6366f1', // indigo-500
  '#a8a29e'  // stone-400 (其他/Unknown)
]
const colorOf = (i: number): string => COLORS[i % COLORS.length]!

/** 饼图几何: 从 12 点方向顺时针画扇区 path */
const CX = 100
const CY = 100
const R = 80
function arcPath(startAngle: number, endAngle: number): string {
  const start = ((startAngle - 90) * Math.PI) / 180
  const end = ((endAngle - 90) * Math.PI) / 180
  const x0 = CX + R * Math.cos(start)
  const y0 = CY + R * Math.sin(start)
  const x1 = CX + R * Math.cos(end)
  const y1 = CY + R * Math.sin(end)
  const largeArc = endAngle - startAngle > 180 ? 1 : 0
  return `M ${CX} ${CY} L ${x0} ${y0} A ${R} ${R} 0 ${largeArc} 1 ${x1} ${y1} Z`
}

interface SliceWithAngles extends GitHubTypeSlice {
  color: string
  start: number
  end: number
}

const slices = computed<SliceWithAngles[]>(() => {
  let cursor = 0
  return props.stat.typeDistribution.map((s, i) => {
    const start = cursor
    cursor += s.percent * 3.6
    return { ...s, color: colorOf(i), start, end: cursor }
  })
})

const totalPercent = computed(() => slices.value.reduce((sum, s) => sum + s.percent, 0))

// === 交互状态 ===
const activeIdx = ref<number | null>(null) // hover 扇区 (饼图 + legend 联动高亮)
const expandedIdx = ref<number | null>(null) // 点击 legend 展开该类 repo 列表

function toggleExpand(i: number): void {
  expandedIdx.value = expandedIdx.value === i ? null : i
}

// === 格式化 ===
const formatStars = (n: number): string => {
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

const hasTopRepos = computed(() => props.stat.topRepos.length > 0)
const topTitle = computed(() => {
  if (!hasTopRepos.value) return ''
  return props.stat.topRepos.every((r) => r.fallback)
    ? '⭐ 本周活跃热门项目'
    : '⭐ 万星热门项目'
})

const isEmpty = computed(() => slices.value.length === 0)
</script>

<template>
  <section
    class="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800"
    data-test="github-weekly-card"
  >
    <header class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 class="flex items-center gap-2 text-base font-bold text-gray-900 dark:text-gray-100">
        <span class="text-xl">🐙</span>
        <span>GitHub 本周 AI 趋势</span>
      </h2>
      <span class="text-xs text-gray-500 dark:text-gray-400">
        {{ stat.weekStart }} ~ {{ stat.weekEnd }} · 样本 {{ stat.total }} 个
      </span>
    </header>

    <!-- 空态: 本周无新增 AI 项目 -->
    <div
      v-if="isEmpty"
      class="py-6 text-center text-sm text-gray-500 dark:text-gray-400"
      data-test="github-empty"
    >
      本周暂无新增 AI 相关项目
    </div>

    <template v-else>
      <!-- ① AI 领域占比饼图 + legend -->
      <div class="grid gap-6 md:grid-cols-[auto_1fr]">
        <div class="relative mx-auto h-48 w-48">
          <svg
            viewBox="0 0 200 200"
            class="h-full w-full"
            role="img"
            aria-label="GitHub 新增 AI 项目领域占比饼图"
            data-test="github-pie"
          >
            <path
              v-for="(s, i) in slices"
              :key="s.label"
              :d="arcPath(s.start, s.end)"
              :fill="s.color"
              :class="[
                'cursor-pointer transition-all duration-150',
                activeIdx !== null && activeIdx !== i ? 'opacity-40' : 'opacity-100'
              ]"
              :data-test="`pie-slice-${i}`"
              @mouseenter="activeIdx = i"
              @mouseleave="activeIdx = null"
              @click="toggleExpand(i)"
            />
            <text
              x="100"
              y="96"
              text-anchor="middle"
              class="fill-gray-700 text-xs font-bold dark:fill-gray-200"
            >
              {{ slices.length }}
            </text>
            <text
              x="100"
              y="112"
              text-anchor="middle"
              class="fill-gray-400 text-[9px] dark:fill-gray-500"
            >
              类语言
            </text>
          </svg>
        </div>

        <ul class="space-y-1 self-center">
          <li
            v-for="(s, i) in slices"
            :key="s.label"
            class="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm transition hover:bg-gray-50 dark:hover:bg-gray-700/50"
            :class="activeIdx === i ? 'bg-gray-50 ring-1 ring-gray-200 dark:bg-gray-700/50 dark:ring-gray-600' : ''"
            :data-test="`legend-${i}`"
            @mouseenter="activeIdx = i"
            @mouseleave="activeIdx = null"
            @click="toggleExpand(i)"
          >
            <span
              class="h-2.5 w-2.5 shrink-0 rounded-sm"
              :style="{ backgroundColor: s.color }"
            />
            <span class="w-24 truncate font-medium text-gray-700 dark:text-gray-300">{{ s.label }}</span>
            <span class="font-mono text-xs text-gray-500 dark:text-gray-400">{{ s.count }}</span>
            <span class="ml-auto font-mono text-xs font-semibold text-gray-900 dark:text-gray-100">
              {{ s.percent }}%
            </span>
            <span class="text-xs text-gray-400 dark:text-gray-500">{{ expandedIdx === i ? '▾' : '▸' }}</span>
          </li>
          <li
            v-if="totalPercent < 99.5"
            class="px-2 pt-1 text-xs text-gray-400 dark:text-gray-500"
          >
            百分比四舍五入, 合计约 {{ Math.round(totalPercent) }}%
          </li>
        </ul>
      </div>

      <!-- ② 点击类型展开该类 Top5 repo 列表 (交互) -->
      <div
        v-if="expandedIdx !== null && slices[expandedIdx]"
        class="mt-4 rounded-lg border border-gray-100 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/60"
        :data-test="`expand-list-${expandedIdx}`"
      >
        <h3 class="mb-2 text-xs font-semibold text-gray-600 dark:text-gray-300">
          {{ slices[expandedIdx]!.label }} 类 Top {{ slices[expandedIdx]!.repos.length }}
        </h3>
        <ul class="space-y-1 text-sm">
          <li
            v-for="repo in slices[expandedIdx]!.repos"
            :key="repo.fullName"
          >
            <a
              :href="repo.url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex w-full items-center gap-2 text-gray-700 hover:text-purple-600 dark:text-gray-300 dark:hover:text-purple-400"
            >
              <span class="truncate font-mono text-xs">{{ repo.fullName }}</span>
              <span class="ml-auto shrink-0 text-xs text-gray-500 dark:text-gray-400">
                ⭐ {{ formatStars(repo.stars) }}
              </span>
            </a>
          </li>
        </ul>
      </div>

      <!-- ③ 万星 Top3 / 本周活跃 Top1 链接卡片 -->
      <div
        v-if="hasTopRepos"
        class="mt-5"
        data-test="github-top-repos"
      >
        <h3 class="mb-3 text-sm font-semibold text-gray-700 dark:text-gray-300">
          {{ topTitle }}
        </h3>
        <div class="grid gap-2 md:grid-cols-3">
          <a
            v-for="(repo, i) in stat.topRepos"
            :key="repo.fullName"
            :href="repo.url"
            target="_blank"
            rel="noopener noreferrer"
            class="group rounded-lg border border-gray-200 p-3 transition hover:-translate-y-0.5 hover:border-purple-300 hover:shadow-md dark:border-gray-700 dark:hover:border-purple-500"
            :data-test="`top-repo-${i}`"
          >
            <div class="flex items-center gap-2">
              <span class="truncate font-mono text-xs font-semibold text-gray-900 group-hover:text-purple-600 dark:text-gray-100 dark:group-hover:text-purple-400">
                {{ repo.fullName }}
              </span>
              <span
                v-if="repo.fallback"
                class="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-900/50 dark:text-amber-300"
              >本周活跃</span>
            </div>
            <div class="mt-1 flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
              <span>⭐ {{ formatStars(repo.stars) }}</span>
              <span v-if="repo.language">· {{ repo.language }}</span>
              <span v-else>· AI 开源项目</span>
            </div>
            <p
              v-if="repo.description"
              class="mt-1 line-clamp-2 text-xs text-gray-500 dark:text-gray-400"
            >
              {{ repo.description }}
            </p>
            <p
              v-else
              class="mt-1 line-clamp-2 text-xs text-gray-400 dark:text-gray-500"
              data-test="repo-no-desc"
            >
              {{ repo.fallback ? '本周社区活跃的 AI 开源项目' : '本周新增的高星 AI 开源项目' }}
            </p>
          </a>
        </div>
      </div>
    </template>
  </section>
</template>
