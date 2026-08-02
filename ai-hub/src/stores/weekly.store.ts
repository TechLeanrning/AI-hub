// src/stores/weekly.store.ts
// M8: 周报 store (PRD v1.4 §4.4 + module-specs/M8-stores.md §4.2)
// 包装 M3b: generateWeeklyInsight + getOrGenerateWeeklyInsight
// 内存不缓存: 每次 loadAll 查 IndexedDB (M3b cache stub 已实装, 走 meta store)

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { WeeklyInsight } from '@/types/intel'
import { createLogger } from '@/lib/debug-logger'
import { getMeta } from '@/lib/storage-queue'
import { generateWeeklyInsight, getOrGenerateWeeklyInsight } from '@/lib/parser-weekly'
import { useConfigStore } from './config.store'

const log = createLogger('M8-weekly')

/** v1.1.43: store.generate 流式选项 — onDelta 每收一段增量 markdown 回调 (UI 实时渲染) */
export interface WeeklyGenerateOptions {
  onDelta?: (text: string) => void
}

/**
 * Weekly store: 内存不缓存, 全部走 M3b / IndexedDB
 * - loadAll: 读最近 10 篇周报 (meta store 按时间排序)
 * - generate: 主动生成 (用户点按钮)
 * - getById: 加载详情 (M9 InsightDetailView 用)
 */
export const useWeeklyStore = defineStore('weekly', () => {
  const insights = ref<WeeklyInsight[]>([])
  const current = computed(() => insights.value[0] ?? null)
  const loading = ref(false)
  // v1.1.39: 周报 GitHub 板块开关 (Settings 配置)
  const config = useConfigStore()

  /**
   * 加载最近 10 篇周报 (从 IndexedDB meta store 读)
   * 存储约定: 每次 generateWeeklyInsight 成功后, M3b cacheWeeklyInsight 写到 meta 'weekly:KEY'
   * 列表 = 扫描 meta store 所有 'weekly:*' key, 按 generated_at 倒序
   *
   * v1.1.1.2 修 (per bug 2026-07-13):
   *   探本周 (weekOffset=0) 同时 probe `weekly:${thisMonday}__${today}` (Monday-to-today)
   *   — M3b pickWeekRangeWithFallback 本周 path 写周一到今天 (动态 end), 不是周一到周日
   *   — 不修这个 probe, 用户周一生成本周周报后, 重新进入 WeeklyView 看不到
   *   — 用 Set<id> dedupe, 避免 Monday-Sunday + Monday-today 同 key 命中两次
   */
  async function loadAll(): Promise<void> {
    loading.value = true
    try {
      // v1 简化: M4 暂未提供 listMeta 接口, 先逐 key 试探 (最近 12 周 = 12 个 key)
      const candidates: WeeklyInsight[] = []
      const seenIds = new Set<string>() // v1.1.1.2: dedupe 同 insight (Monday-Sunday vs Monday-today 同一份)
      const now = new Date()
      for (let weekOffset = 0; weekOffset < 12; weekOffset++) {
        const ref = new Date(now.getTime() - weekOffset * 7 * 24 * 60 * 60 * 1000)
        // 周一为一周开始 (与 M3b getLastWeekRange 一致)
        const dayOfWeek = ref.getDay() // 0=Sun, 1=Mon
        const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
        const monday = new Date(ref.getTime() + mondayOffset * 24 * 60 * 60 * 1000)
        const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000)
        const ws = monday.toISOString().slice(0, 10)
        const we = sunday.toISOString().slice(0, 10)
        const meta = await getMeta(`weekly:${ws}__${we}`)
        if (meta && typeof meta === 'object' && 'id' in meta && !seenIds.has((meta as WeeklyInsight).id)) {
          candidates.push(meta as WeeklyInsight)
          seenIds.add((meta as WeeklyInsight).id)
        }
        // v1.1.1.2: 本周 (weekOffset=0) 同时探 Monday-today key (M3b fallback 本周 path)
        if (weekOffset === 0) {
          const todayStr = now.toISOString().slice(0, 10)
          if (todayStr !== we) {
            const todayMeta = await getMeta(`weekly:${ws}__${todayStr}`)
            if (todayMeta && typeof todayMeta === 'object' && 'id' in todayMeta && !seenIds.has((todayMeta as WeeklyInsight).id)) {
              candidates.push(todayMeta as WeeklyInsight)
              seenIds.add((todayMeta as WeeklyInsight).id)
            }
          }
        }
      }
      // 按 generated_at 倒序
      candidates.sort((a, b) => b.generated_at.localeCompare(a.generated_at))
      insights.value = candidates.slice(0, 10)
      log.info('loadAll done', { meta: { count: insights.value.length } })
    } finally {
      loading.value = false
    }
  }

  /**
   * 主动生成周报 (用户点按钮)
   * 默认上周 (M3b 默认)
   *
   * v1.1.7 提醒: generate() 只读 IndexedDB 已存的 llm-search item, 不主动联网。
   * 用户想看本周最新内容应先在 BriefView 点抓取 (触发 llmSearchSource.fetch
   * 跑 DAILY + WEEKLY 模板, 写入 IndexedDB), 然后再回 Weekly 点生成。
   * v1.1.7 起源头 WEEKLY query 已注入本周一~今天日期范围, 搜来的就是本周内容。
   */
  async function generate(opts?: WeeklyGenerateOptions): Promise<WeeklyInsight> {
    loading.value = true
    try {
      // v1.1.39: 透传 Settings 开关 (关闭 → parser 不拉 GitHub)
      // v1.1.43: 透传 onDelta → M3b/M1d 流式路径, 边生成边通知增量
      const fresh = await generateWeeklyInsight({
        enableGithubStats: config.weeklyGithubEnabled,
        onDelta: opts?.onDelta
      })
      // 头插, 避免等待 loadAll
      insights.value = [fresh, ...insights.value.filter((i) => i.id !== fresh.id)].slice(0, 10)
      return fresh
    } finally {
      loading.value = false
    }
  }

  /**
   * 按 id 查 (从当前内存列表找; miss 返 null)
   * v1 简化: 不从 IndexedDB 重查 (M9 InsightDetailView 调用频次低)
   */
  function getById(id: string): WeeklyInsight | null {
    return insights.value.find((i) => i.id === id) ?? null
  }

  /**
   * 按 weekStart/weekEnd 取或生成 (包装 M3b getOrGenerateWeeklyInsight)
   * 主要给 M9 WeeklyDetailView 详情页用
   */
  async function getOrGenerate(weekStart: string, weekEnd: string): Promise<WeeklyInsight> {
    loading.value = true
    try {
      // v1.1.39: 透传 Settings 开关
      const insight = await getOrGenerateWeeklyInsight(weekStart, weekEnd, { enableGithubStats: config.weeklyGithubEnabled })
      // 头插
      insights.value = [insight, ...insights.value.filter((i) => i.id !== insight.id)].slice(0, 10)
      return insight
    } finally {
      loading.value = false
    }
  }

  return { insights, current, loading, loadAll, generate, getById, getOrGenerate }
})
