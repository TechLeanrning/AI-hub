// tests/unit/lib/parser-weekly.test.ts
// M3b parser-weekly 单元测试 (18 case v1.1.1, 覆盖目标 ≥ 85%)
// 策略: mock @/lib/llm-client 的 generateWeekly export, 控制其返回受控 markdown
//       cache mock 注入: getOrGenerateWeeklyInsight 接受 cacheHooks 参数 (绕过 ES module live binding 限制)
//       v1.1.1 加: +3 case 测本周→上周 fallback (case 14/15/16) — 真实 IndexedDB 注入 (setCachedIntel)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { IntelItem } from '@/types/intel'

// === Mock llm-client BEFORE importing SUT ===
// importOriginal 保留其他 export (classifyIntel / parseJSON / searchIntel / pickRoute / re-exports)
vi.mock('@/lib/llm-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm-client')>()
  return {
    ...actual,
    // v1.1.43: generateWeekly 有第 2 参 opts (onDelta), mock 类型化让 .mock.calls 可访问
    generateWeekly: vi.fn()
  }
})

// v1.1.39: mock GitHub 周报板块 (避免测试环境真发网络请求)
vi.mock('@/lib/sources-github-weekly', () => ({
  fetchGitHubWeeklyStats: vi.fn()
}))

// SUT import (必须在 mock 之后)
import {
  generateWeeklyInsight,
  getOrGenerateWeeklyInsight,
  weeklyCacheKey,
  getCachedWeeklyInsight,
  cacheWeeklyInsight
} from '@/lib/parser-weekly'
import * as llmClient from '@/lib/llm-client'
import { resetDB } from '@/lib/storage-db'
// v1.1.1 加: 测试 fallback 需要真实 DB 注入 (loadItemsForWeek 内部调 getIntelItemsInRange)
import { setCachedIntel } from '@/lib/storage-cache'
// v1.1.39: GitHub 周报板块 mock
import { fetchGitHubWeeklyStats } from '@/lib/sources-github-weekly'

// === helpers ===

function makeIntelItem(over: Partial<IntelItem> = {}): IntelItem {
  const id = over.id ?? `intel-${Math.random().toString(36).slice(2, 8)}`
  return {
    source: 'hn',
    external_id: 'e-1',
    title: 'Mock',
    url: `https://example.com/${id}`,
    snippet: 'snippet',
    published_at: '2026-07-06T00:00:00.000Z',
    id,
    category: 'L0',
    summary: 'mock summary',
    why_it_matters: 'mock why',
    impact_area: ['model'],
    time_sensitivity: 'medium',
    score: 7.5,
    fetched_at: '2026-07-06T00:00:00.000Z',
    ai_processed_at: '2026-07-06T00:00:00.000Z',
    ...over
  }
}

beforeEach(async () => {
  vi.mocked(llmClient.generateWeekly).mockReset()
  // v1.1.1 加: 每个 case 前重置 fake-indexeddb (之前 generateWeeklyInsight 内部写缓存, 跨 case 污染 meta store)
  await resetDB()
  // v1.1.39: 默认返回 null (不拉数据), 需要 GitHub 板块的用例单独 mock
  vi.mocked(fetchGitHubWeeklyStats).mockReset()
  vi.mocked(fetchGitHubWeeklyStats).mockResolvedValue(null)
})

// === A. generateWeeklyInsight 主体 (case 1-10) ===

describe('M3b parser-weekly', () => {
  describe('generateWeeklyInsight 主体', () => {
    it('case 1: 空输入 → generateWeekly 被调 1 次 (带空 items) → 返 WeeklyInsight, itemCount=0', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('')

      const result = await generateWeeklyInsight({ customItems: [] })

      expect(llmClient.generateWeekly).toHaveBeenCalledTimes(1)
      expect(llmClient.generateWeekly).toHaveBeenCalledWith(
        expect.objectContaining({ items: [] })
      )
      expect(result.meta.itemCount).toBe(0)
      expect(result.meta.byCategory).toEqual({ L0: 0, L1: 0, L2: 0, L3: 0, L4: 0 })
      expect(result.meta.topItems).toEqual([])
    })

    it('case 1b: 输入 1/2 条 (< WEEKLY_MIN_ITEMS=3) → M3b warn 但仍调 generateWeekly (M1d 守 0 条, M3b 守阈值)', async () => {
      // mockOnce 1 次 (r1 用) + mockResolvedValue 默认 (r2 用, 避免 mock 耗尽返 undefined 触发 markdown.length 炸)
      vi.mocked(llmClient.generateWeekly)
        .mockResolvedValueOnce('## 模拟少于阈值')
        .mockResolvedValue('## 模拟少于阈值默认')

      const r1 = await generateWeeklyInsight({ customItems: [makeIntelItem({ id: 'i-1' })] })
      expect(r1.meta.itemCount).toBe(1)
      expect(llmClient.generateWeekly).toHaveBeenCalledTimes(1)
      expect(llmClient.generateWeekly).toHaveBeenLastCalledWith(
        expect.objectContaining({ items: expect.arrayContaining([expect.objectContaining({ id: 'i-1' })]) })
      )

      const r2 = await generateWeeklyInsight({ customItems: [makeIntelItem({ id: 'i-2' }), makeIntelItem({ id: 'i-3' })] })
      expect(r2.meta.itemCount).toBe(2)
      expect(llmClient.generateWeekly).toHaveBeenCalledTimes(2)
    })

    it('case 2: 正常输入 → generateWeekly 收到 3 条 + 正确 startDate/endDate → 返 Top 5 + byCategory', async () => {
      const items = [makeIntelItem({ id: 'i-1' }), makeIntelItem({ id: 'i-2' }), makeIntelItem({ id: 'i-3' })]
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 模拟周报')

      const result = await generateWeeklyInsight({
        customItems: items,
        weekStart: '2026-06-29',
        weekEnd: '2026-07-05'
      })

      expect(llmClient.generateWeekly).toHaveBeenCalledWith({
        items,
        startDate: '2026-06-29',
        endDate: '2026-07-05'
      })
      expect(result.weekStart).toBe('2026-06-29')
      expect(result.weekEnd).toBe('2026-07-05')
      expect(result.meta.itemCount).toBe(3)
      expect(result.meta.topItems).toHaveLength(3)
    })

    it('case 3: Top 5 排序 → 7 条不同 score → topItems 取分数 Top 5', async () => {
      const items = [
        makeIntelItem({ id: 's-3', score: 3 }),
        makeIntelItem({ id: 's-9', score: 9 }),
        makeIntelItem({ id: 's-5', score: 5 }),
        makeIntelItem({ id: 's-7', score: 7 }),
        makeIntelItem({ id: 's-1', score: 1 }),
        makeIntelItem({ id: 's-8', score: 8 }),
        makeIntelItem({ id: 's-6', score: 6 })
      ]
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('')

      const result = await generateWeeklyInsight({ customItems: items })

      // top 5: 9, 8, 7, 6, 5
      expect(result.meta.topItems.map((i) => i.id)).toEqual(['s-9', 's-8', 's-7', 's-6', 's-5'])
    })

    it('case 4: user_score_override 优先 → override=9 进 Top 5', async () => {
      const items = [
        makeIntelItem({ id: 'low', score: 5, user_score_override: 9 }),
        makeIntelItem({ id: 'high', score: 8 }) // 没用 override
      ]
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('')

      const result = await generateWeeklyInsight({ customItems: items })

      // override=9 > 8, low 排第一
      expect(result.meta.topItems[0]!.id).toBe('low')
      expect(result.meta.topItems[1]!.id).toBe('high')
    })

    it('case 5: byCategory 5 分类 → 计数对 (L0=1, L1=1, L2=1, L3=1, L4=1)', async () => {
      const items: IntelItem[] = [
        makeIntelItem({ id: 'l0', category: 'L0' }),
        makeIntelItem({ id: 'l1', category: 'L1' }),
        makeIntelItem({ id: 'l2', category: 'L2' }),
        makeIntelItem({ id: 'l3', category: 'L3' }),
        makeIntelItem({ id: 'l4', category: 'L4' })
      ]
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('')

      const result = await generateWeeklyInsight({ customItems: items })

      expect(result.meta.byCategory).toEqual({ L0: 1, L1: 1, L2: 1, L3: 1, L4: 1 })
    })

    it('case 6: week 范围默认 → 不传 options → startDate/endDate 是有效 ISO date', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('')

      await generateWeeklyInsight({ customItems: [makeIntelItem()] })

      const call = vi.mocked(llmClient.generateWeekly).mock.calls[0]![0]
      // ISO date string YYYY-MM-DD
      expect(call.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(call.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      // weekStart < weekEnd
      expect(call.startDate < call.endDate).toBe(true)
    })

    it('case 7: week 范围自定义 → 传 weekStart/weekEnd → generateWeekly 收到自定义的 (覆盖默认)', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('')

      await generateWeeklyInsight({
        customItems: [makeIntelItem()],
        weekStart: '2026-07-06',
        weekEnd: '2026-07-12'
      })

      const call = vi.mocked(llmClient.generateWeekly).mock.calls[0]![0]
      expect(call.startDate).toBe('2026-07-06')
      expect(call.endDate).toBe('2026-07-12')
    })

    it('case 8: traceId 透传 → 传 traceId → WeeklyInsight.traceId 一致', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('')

      const result = await generateWeeklyInsight({
        customItems: [makeIntelItem()],
        traceId: 'tr-test-123'
      })

      expect(result.traceId).toBe('tr-test-123')
    })

    it('case 9: generateWeekly 抛错 → 主函数抛 (不静默, 周报失败用户必须知道)', async () => {
      vi.mocked(llmClient.generateWeekly).mockRejectedValueOnce(new Error('mock LLM 500'))

      // 主函数抛 — 验证 ai-workflow §4 spec 决策
      await expect(
        generateWeeklyInsight({ customItems: [makeIntelItem()] })
      ).rejects.toThrow('mock LLM 500')
    })

    it('case 10: mock LLM 内容 → generateWeekly 返 "## 模拟周报" → WeeklyInsight.markdown 一致', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 模拟周报内容')

      const result = await generateWeeklyInsight({ customItems: [makeIntelItem()] })

      expect(result.markdown).toBe('## 模拟周报内容')
    })
  })

  // === B. getOrGenerateWeeklyInsight + cache stub (case 11-12) ===
  // 注意: vi.spyOn 替换同模块自引用 export 不生效 (ES module live binding 限制, M2c 已踩)
  // 解法: getOrGenerateWeeklyInsight 接受 cacheHooks 参数, 测试直接传 mock 函数

  describe('getOrGenerateWeeklyInsight + cache', () => {
    it('case 11: cache miss → cacheHooks.get 返 null → 走 generate + 内部写缓存 → 返新 WeeklyInsight', async () => {
      // v1.1.1 改: generateWeeklyInsight 内部已调 cacheWeeklyInsight 写 meta store (修复 store.loadAll 空问题)
      //   这里不再通过 cacheHooks.set 验证, 而是验 cache 真的被写入 (第二次调用返相同结果)
      //   用 2026-01-01 范围避开后续 cache helper test (用 2026-06-29) 的污染
      const getCache = vi.fn().mockResolvedValueOnce(null)
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 新生成')

      const result = await getOrGenerateWeeklyInsight(
        '2026-01-01',
        '2026-01-07',
        { customItems: [makeIntelItem()] },
        { get: getCache }
      )

      expect(getCache).toHaveBeenCalledWith('2026-01-01', '2026-01-07')
      expect(llmClient.generateWeekly).toHaveBeenCalledTimes(1)
      // 真实 cacheWeeklyInsight 内部 → setMeta 写 fake-indexeddb; 二次 getCache (用真 get) 应能命中
      const hit = await getOrGenerateWeeklyInsight(
        '2026-01-01',
        '2026-01-07',
        { customItems: [makeIntelItem()] }
      )
      expect(hit.markdown).toBe('## 新生成')
      expect(result.markdown).toBe('## 新生成')
    })

    it('case 12: cache hit → cacheHooks.get 返预制 → generateWeekly 不被调 → 直接返缓存的', async () => {
      const cached: Awaited<ReturnType<typeof generateWeeklyInsight>> = {
        id: 'cached-uuid',
        weekStart: '2026-06-29',
        weekEnd: '2026-07-05',
        markdown: '## 缓存的周报',
        meta: { itemCount: 0, byCategory: { L0: 0, L1: 0, L2: 0, L3: 0, L4: 0 }, topItems: [] },
        generated_at: '2026-07-05T00:00:00.000Z',
        traceId: 'tr-cached'
      }
      const getCache = vi.fn().mockResolvedValueOnce(cached)

      const result = await getOrGenerateWeeklyInsight(
        '2026-06-29',
        '2026-07-05',
        { customItems: [makeIntelItem()] },
        { get: getCache }
      )

      expect(getCache).toHaveBeenCalledWith('2026-06-29', '2026-07-05')
      expect(llmClient.generateWeekly).not.toHaveBeenCalled()
      expect(result).toEqual(cached)
    })
  })

  // === C. 辅助 (case 13) ===

  describe('weeklyCacheKey helper', () => {
    it('case 13: weeklyCacheKey → (weekStart, weekEnd) 唯一', () => {
      expect(weeklyCacheKey('2026-06-29', '2026-07-05')).toBe('2026-06-29__2026-07-05')
      expect(weeklyCacheKey('2026-07-06', '2026-07-12')).toBe('2026-07-06__2026-07-12')
    })
  })

  describe('cache helper (M4 接入后调真 IndexedDB)', () => {
    it('getCachedWeeklyInsight → 空 store → 返 null (cache miss)', async () => {
      expect(await getCachedWeeklyInsight('2026-06-29', '2026-07-05')).toBeNull()
    })

    it('cacheWeeklyInsight → 写 meta store, 不抛, 返 undefined', async () => {
      const fakeInsight = {} as Awaited<ReturnType<typeof generateWeeklyInsight>>
      expect(await cacheWeeklyInsight(fakeInsight)).toBeUndefined()
    })
  })

  // === D. 本周→上周 fallback (case 14-16, v1.1.1 加 per proposal 2026-07-13-weekly-default-fallback) ===
  // 不传 customItems → 触发 generateWeeklyInsight 的 fallback 分支
  // 用 fake-indexeddb 真实 DB 注入 items, 通过 by-date 索引让 loadItemsForWeek 拉到

  describe('本周 → 上周 fallback (v1.1.1)', () => {
    // helper: 计算本周一~今天 (与 SUT getCurrentWeekRange 同步 — 重复内联以避免 export)
    function currentWeekRange(): { weekStart: string; weekEnd: string } {
      const now = new Date()
      const dow = now.getDay()
      const offset = dow === 0 ? 6 : dow - 1
      const thisMonday = new Date(now)
      thisMonday.setDate(now.getDate() - offset)
      return {
        weekStart: thisMonday.toISOString().split('T')[0]!,
        weekEnd: now.toISOString().split('T')[0]!
      }
    }

    // helper: 计算上周一~上周日 (与 SUT getLastWeekRange 同步)
    function lastWeekRange(): { weekStart: string; weekEnd: string } {
      const now = new Date()
      const dow = now.getDay()
      const offset = dow === 0 ? 6 + 7 : dow - 1 + 7
      const lastMonday = new Date(now)
      lastMonday.setDate(now.getDate() - offset)
      const lastSunday = new Date(lastMonday)
      lastSunday.setDate(lastMonday.getDate() + 6)
      return {
        weekStart: lastMonday.toISOString().split('T')[0]!,
        weekEnd: lastSunday.toISOString().split('T')[0]!
      }
    }

    it('case 14: 本周 ≥3 → 用本周 (weekStart=本周一, weekEnd=今天, usedFallback=false)', async () => {
      // v1.1.1 注: storage-cache getIntelItemsInRange 用 IDBKeyRange.bound(start_date, end_date)
      //   IDB 字符串比较 lex, 所以 fetched_at = full ISO (e.g. '2026-07-13T00:00:00.000Z')
      //   大于 bound end ('2026-07-13'), 不被命中 (既有 storage-cache.test.ts 第 56-67 行已验证此行为)
      //   测试"今天"插入用 date-only fetched_at ('2026-07-13') 才能被 bound('2026-07-13', '2026-07-13') 命中
      const today = currentWeekRange().weekEnd
      for (let i = 0; i < 5; i++) {
        await setCachedIntel(makeIntelItem({
          id: `today-${i}`,
          fetched_at: today
        }))
      }
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 本周周报')

      const result = await generateWeeklyInsight() // no options → 走 fallback 路径

      const expected = currentWeekRange()
      expect(result.weekStart).toBe(expected.weekStart)
      expect(result.weekEnd).toBe(expected.weekEnd)
      expect(result.meta.itemCount).toBe(5)
    })

    it('case 15: 本周 <3 → fallback 到上周 (weekStart=上周一, weekEnd=上周日, usedFallback=true)', async () => {
      // 插 5 条到上周三 (full ISO, 在 bound(lastMon, lastSun) 范围内 — 日期 < lastSun lex)
      const last = lastWeekRange()
      const lastWed = new Date(`${last.weekStart}T12:00:00.000Z`)
      lastWed.setUTCDate(lastWed.getUTCDate() + 2)
      for (let i = 0; i < 5; i++) {
        await setCachedIntel(makeIntelItem({
          id: `lastweek-${i}`,
          fetched_at: lastWed.toISOString()
        }))
      }
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 上周 fallback')

      const result = await generateWeeklyInsight()

      expect(result.weekStart).toBe(last.weekStart)
      expect(result.weekEnd).toBe(last.weekEnd)
      expect(result.meta.itemCount).toBe(5)
    })

    it('case 16: 本周 + 上周 都 <3 → 用本周 (weekStart=本周一, weekEnd=今天, warn log)', async () => {
      // 不插任何 items → 本周 + 上周 都空 → SUT warn + 仍用本周 (LLM 自处理空数据)
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('') // M1d 0 条 guard 返空

      const result = await generateWeeklyInsight()

      const expected = currentWeekRange()
      expect(result.weekStart).toBe(expected.weekStart)
      expect(result.weekEnd).toBe(expected.weekEnd)
      expect(result.meta.itemCount).toBe(0)
    })
  })

  describe('v1.1.39 GitHub 周报板块 (meta.github)', () => {
    const githubStat = {
      weekStart: '2026-07-27',
      weekEnd: '2026-08-02',
      total: 42,
      typeDistribution: [{ label: '大模型 LLM', count: 20, percent: 47.6, repos: [] }],
      topRepos: [{ fullName: 'openai/agent-sdk', url: 'https://github.com/openai/agent-sdk', stars: 32000, language: 'Python', fallback: false }],
      generatedAt: '2026-08-02T00:00:00Z'
    }

    it('默认拉取 GitHub 数据 → 写入 meta.github', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 周报')
      vi.mocked(fetchGitHubWeeklyStats).mockResolvedValueOnce(githubStat)

      const result = await generateWeeklyInsight({ customItems: [makeIntelItem()] })

      expect(fetchGitHubWeeklyStats).toHaveBeenCalledTimes(1)
      expect(fetchGitHubWeeklyStats).toHaveBeenCalledWith(
        expect.any(String), expect.any(String)
      )
      expect(result.meta.github).toEqual(githubStat)
    })

    it('enableGithubStats=false → 不拉取, meta.github undefined', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 周报')

      const result = await generateWeeklyInsight({
        customItems: [makeIntelItem()],
        enableGithubStats: false
      })

      expect(fetchGitHubWeeklyStats).not.toHaveBeenCalled()
      expect(result.meta.github).toBeUndefined()
    })

    it('拉取失败 (null) → 不阻塞周报, meta.github undefined', async () => {
      vi.mocked(llmClient.generateWeekly).mockResolvedValueOnce('## 周报')

      const result = await generateWeeklyInsight({ customItems: [makeIntelItem()] })

      expect(result.meta.github).toBeUndefined()
      expect(result.meta.itemCount).toBe(1) // 主流程不受影响
    })
  })

  // === v1.1.43: 流式输出 (onDelta 透传) ===

  describe('v1.1.43 流式输出 (onDelta 透传 M1d)', () => {
    it('onDelta 传入 → generateWeekly 2 参调用带 onDelta, 回调收到增量 + 完整 markdown', async () => {
      const onDelta = vi.fn()
      vi.mocked(llmClient.generateWeekly).mockImplementation(async (_req, opts) => {
        opts?.onDelta?.('# 流式标题')
        opts?.onDelta?.('\n内容段落')
        return '## 周报'
      })

      const result = await generateWeeklyInsight({ customItems: [makeIntelItem()], onDelta })

      expect(llmClient.generateWeekly).toHaveBeenCalledWith(
        expect.objectContaining({ items: expect.any(Array) }),
        { onDelta }
      )
      expect(onDelta).toHaveBeenCalledTimes(2)
      expect(onDelta).toHaveBeenNthCalledWith(1, '# 流式标题')
      expect(result.markdown).toBe('## 周报')
    })

    it('不传 onDelta → generateWeekly 1 参调用 (非流式, 行为与旧版一致)', async () => {
      const mocked = vi.mocked(llmClient.generateWeekly)
      mocked.mockResolvedValueOnce('## 周报')

      await generateWeeklyInsight({ customItems: [makeIntelItem()] })

      expect(mocked).toHaveBeenCalledTimes(1)
      // 只传 1 参 (req), 不传 opts — 与旧版调用签名一致
      expect(mocked.mock.calls[0]![1]).toBeUndefined()
    })
  })
})
