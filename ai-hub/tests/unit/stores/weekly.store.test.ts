// tests/unit/stores/weekly.store.test.ts
// M8 weekly.store: 包装 M3b generateWeeklyInsight / getOrGenerateWeeklyInsight
// 加载走 IndexedDB meta store, mock getMeta 即可

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { WeeklyInsight } from '@/types/intel'

// === Mock 依赖 ===
const mockGenerate = vi.fn()
const mockGetOrGenerate = vi.fn()
const mockGetMeta = vi.fn()
vi.mock('@/lib/parser-weekly', () => ({
  generateWeeklyInsight: (...args: unknown[]) => mockGenerate(...args),
  getOrGenerateWeeklyInsight: (...args: unknown[]) => mockGetOrGenerate(...args)
}))

vi.mock('@/lib/storage-queue', () => ({
  getMeta: (...args: unknown[]) => mockGetMeta(...args)
}))

import { useWeeklyStore } from '@/stores/weekly.store'

// === 测试 ===
const sampleInsight: WeeklyInsight = {
  id: 'wi-1',
  weekStart: '2026-06-29',
  weekEnd: '2026-07-05',
  markdown: '# 周报\n\n内容',
  meta: {
    itemCount: 10,
    byCategory: { L0: 1, L1: 2, L2: 3, L3: 2, L4: 2 },
    topItems: []
  },
  generated_at: '2026-07-06T10:00:00.000Z',
  traceId: 'tr-1'
}

describe('M8 weekly.store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    // 默认 meta 空
    mockGetMeta.mockResolvedValue(null)
  })

  describe('loadAll', () => {
    it('meta 全空 → insights 留空', async () => {
      const store = useWeeklyStore()
      await store.loadAll()

      expect(store.insights).toHaveLength(0)
      expect(store.current).toBeNull()
      expect(store.loading).toBe(false)
    })

    it('扫到 2 篇 → 按 generated_at 倒序插入', async () => {
      const old: WeeklyInsight = { ...sampleInsight, id: 'old', generated_at: '2026-06-30T00:00:00.000Z' }
      const recent: WeeklyInsight = { ...sampleInsight, id: 'recent', generated_at: '2026-07-06T00:00:00.000Z' }
      // 按 key 命中 (不依赖 callCount, 因为 mock 内部 getMeta 是 promise 异步, 顺序不一定)
      mockGetMeta.mockImplementation(async (key: string) => {
        if (key.includes('2026-06-22__2026-06-28')) return old
        if (key.includes('2026-06-29__2026-07-05')) return recent
        return null
      })

      const store = useWeeklyStore()
      await store.loadAll()

      expect(store.insights).toHaveLength(2)
      expect(store.insights[0]?.id).toBe('recent') // 倒序, 新的在前
      expect(store.current?.id).toBe('recent')
    })

    it('loading 状态正确翻转', async () => {
      let loadingDuringLoad = false
      mockGetMeta.mockImplementationOnce(async () => {
        loadingDuringLoad = useWeeklyStore().loading
        return null
      })

      const store = useWeeklyStore()
      await store.loadAll()

      expect(loadingDuringLoad).toBe(true)
      expect(store.loading).toBe(false)
    })

    // v1.1.1.2 修 (per bug 2026-07-13):
    //   周一首次生成本周周报后, 重新进入 WeeklyView 看不到
    //   根因: loadAll 只探 weekly:${monday}__${sunday}, 但 M3b fallback 本周 path 写 weekly:${monday}__${today}
    //   修法: weekOffset=0 同时探 Monday-today key
    it('本周 Monday-today key 命中 (v1.1.1.2 re-entry bug 修)', async () => {
      // 复现 store weekOffset=0 的 ws/we/todayStr 计算逻辑
      const now = new Date()
      const dayOfWeek = now.getDay()
      const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
      const mondayRef = new Date(now.getTime() + mondayOffset * 24 * 60 * 60 * 1000)
      const sundayRef = new Date(mondayRef.getTime() + 6 * 24 * 60 * 60 * 1000)
      const ws = mondayRef.toISOString().slice(0, 10)
      const we = sundayRef.toISOString().slice(0, 10)
      const todayStr = now.toISOString().slice(0, 10)

      // 模拟 M3b fallback 本周 path 写入 weekly:${ws}__${todayStr} (本周 Mon-Sat 动态 end)
      const mondayToTodayInsight: WeeklyInsight = {
        ...sampleInsight,
        id: 'current-week-fallback',
        weekStart: ws,
        weekEnd: todayStr,
        generated_at: '2026-07-13T08:06:06.000Z'
      }
      const probeCalls: string[] = []
      mockGetMeta.mockImplementation(async (key: string) => {
        probeCalls.push(key)
        // 只在 Monday-today key 命中 (模拟 M3b 没写 Monday-Sunday)
        if (key === `weekly:${ws}__${todayStr}`) return mondayToTodayInsight
        return null
      })

      const store = useWeeklyStore()
      await store.loadAll()

      // 本周必探 Monday-Sunday (旧逻辑)
      expect(probeCalls).toContain(`weekly:${ws}__${we}`)
      // 本周必探 Monday-today (v1.1.1.2 修; Sunday 时 todayStr === we, 两者 key 重合, 跳过)
      if (todayStr !== we) {
        expect(probeCalls).toContain(`weekly:${ws}__${todayStr}`)
      }
      // insight 入 store (旧逻辑会丢失, 新逻辑命中)
      expect(store.insights.some((i) => i.id === 'current-week-fallback')).toBe(true)
    })
  })

  describe('generate', () => {
    it('调 M3b, 头插结果', async () => {
      mockGenerate.mockResolvedValueOnce(sampleInsight)

      const store = useWeeklyStore()
      const result = await store.generate()

      // v1.1.39: 透传 Settings 开关
      expect(mockGenerate).toHaveBeenCalledWith({ enableGithubStats: true })
      expect(result).toEqual(sampleInsight)
      expect(store.insights).toHaveLength(1)
      expect(store.insights[0]?.id).toBe('wi-1')
    })

    it('重复 generate 同 id → 去重', async () => {
      mockGenerate.mockResolvedValue(sampleInsight)

      const store = useWeeklyStore()
      await store.generate()
      await store.generate()

      expect(store.insights).toHaveLength(1) // 不重复
    })

    it('v1.1.43: generate({ onDelta }) 透传流式回调到 M3b', async () => {
      mockGenerate.mockResolvedValueOnce(sampleInsight)
      const onDelta = vi.fn()

      const store = useWeeklyStore()
      await store.generate({ onDelta })

      expect(mockGenerate).toHaveBeenCalledWith({ enableGithubStats: true, onDelta })
    })

    it('v1.1.43: 不传 opts → 只透传 Settings 开关 (onDelta undefined, 行为与旧版一致)', async () => {
      mockGenerate.mockResolvedValueOnce(sampleInsight)

      const store = useWeeklyStore()
      await store.generate()

      expect(mockGenerate).toHaveBeenCalledWith({ enableGithubStats: true, onDelta: undefined })
    })
  })

  describe('getById', () => {
    it('命中 → 返对象', async () => {
      mockGenerate.mockResolvedValueOnce(sampleInsight)

      const store = useWeeklyStore()
      await store.generate()

      expect(store.getById('wi-1')).toEqual(sampleInsight)
    })

    it('miss → 返 null', async () => {
      const store = useWeeklyStore()
      expect(store.getById('non-existent')).toBeNull()
    })
  })

  describe('getOrGenerate', () => {
    it('调 M3b, 头插结果', async () => {
      mockGetOrGenerate.mockResolvedValueOnce(sampleInsight)

      const store = useWeeklyStore()
      const result = await store.getOrGenerate('2026-06-29', '2026-07-05')

      // v1.1.39: 透传 Settings 开关 (enableGithubStats)
      expect(mockGetOrGenerate).toHaveBeenCalledWith('2026-06-29', '2026-07-05', { enableGithubStats: true })
      expect(result).toEqual(sampleInsight)
      expect(store.insights[0]?.id).toBe('wi-1')
    })
  })
})
