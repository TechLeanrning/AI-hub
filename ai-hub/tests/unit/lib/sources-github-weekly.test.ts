// tests/unit/lib/sources-github-weekly.test.ts
// v1.1.39: GitHub 周报数据层单测
// 覆盖: language 聚合 (分组/排序/percent/Unknown/其他合并) + 万星 Top3 + 无万星活跃兜底 + 全失败 null

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchGitHubWeeklyStats, aggregateByLanguage } from '@/lib/sources-github-weekly'

interface GHRepo {
  full_name: string
  html_url: string
  stargazers_count: number
  language: string | null
  description: string | null
  pushed_at: string
}

function repo(over: Partial<GHRepo> & { full_name: string }): GHRepo {
  return {
    html_url: `https://github.com/${over.full_name}`,
    stargazers_count: 1000,
    language: 'Python',
    description: 'desc',
    pushed_at: '2026-07-30T00:00:00Z',
    ...over
  }
}

/** 按 URL 分派 mock fetch: 解析 topic + sort 条件, 返回对应 items */
function stubFetch(router: (url: string) => { total: number; items: GHRepo[] }): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    const hit = router(u)
    if (!hit) throw new Error(`unexpected fetch: ${u}`)
    return { ok: true, json: async () => ({ total_count: hit.total, items: hit.items }) }
  }))
}

function expectFailedFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
}

beforeEach(() => {
  ;(import.meta.env as Record<string, unknown>).VITE_GITHUB_TOKEN = ''
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('aggregateByLanguage (纯聚合)', () => {
  it('空输入 → []', () => {
    expect(aggregateByLanguage([])).toEqual([])
  })

  it('按 language 分组 + count 降序 + percent 1 位小数', () => {
    const slices = aggregateByLanguage([
      repo({ full_name: 'a/1', language: 'Python' }),
      repo({ full_name: 'a/2', language: 'Python' }),
      repo({ full_name: 'a/3', language: 'Python' }),
      repo({ full_name: 'b/1', language: 'TypeScript' })
    ])
    expect(slices.map((s) => s.label)).toEqual(['Python', 'TypeScript'])
    expect(slices[0]).toMatchObject({ count: 3, percent: 75 })
    expect(slices[1]).toMatchObject({ count: 1, percent: 25 })
  })

  it('language null → 归入 Unknown', () => {
    const slices = aggregateByLanguage([
      repo({ full_name: 'a/1', language: null }),
      repo({ full_name: 'a/2', language: 'Go' })
    ])
    expect(slices[0]?.label).toBe('Unknown')
  })

  it('超过 8 类 → 其余合并为 "其他" 并排最后', () => {
    const repos = Array.from({ length: 10 }, (_, i) =>
      repo({ full_name: `v/${i}`, language: `Lang${i}` })
    )
    const slices = aggregateByLanguage(repos)
    expect(slices).toHaveLength(9) // 8 类 + 其他
    expect(slices[8]?.label).toBe('其他')
    expect(slices[8]?.count).toBe(2)
  })

  it('每类 repos 按 stars 降序取 Top 5 (交互展开用)', () => {
    const slices = aggregateByLanguage([
      repo({ full_name: 'a/1', language: 'Python', stargazers_count: 100 }),
      repo({ full_name: 'a/2', language: 'Python', stargazers_count: 900 }),
      repo({ full_name: 'a/3', language: 'Python', stargazers_count: 500 }),
      repo({ full_name: 'a/4', language: 'Python', stargazers_count: 300 }),
      repo({ full_name: 'a/5', language: 'Python', stargazers_count: 700 }),
      repo({ full_name: 'a/6', language: 'Python', stargazers_count: 50 })
    ])
    expect(slices[0]?.repos.map((r) => r.stars)).toEqual([900, 700, 500, 300, 100])
  })
})

describe('fetchGitHubWeeklyStats', () => {
  const WEEK_START = '2026-07-27'
  const WEEK_END = '2026-08-02'

  it('主路径: 合并去重 + total 汇总 + 万星 Top3 (fallback=false)', async () => {
    stubFetch((url) => {
      if (url.includes('topic:ai+created')) {
        return {
          total: 10,
          items: [
            repo({ full_name: 'ai/hot1', language: 'Python', stargazers_count: 30000 }),
            repo({ full_name: 'ai/hot2', language: 'TypeScript', stargazers_count: 15000 }),
            repo({ full_name: 'ai/mid', language: 'Python', stargazers_count: 5000 })
          ]
        }
      }
      if (url.includes('topic:llm+created')) {
        // 与 ai 查询重复 1 个 → 验证去重
        return {
          total: 8,
          items: [
            repo({ full_name: 'ai/hot1', language: 'Python', stargazers_count: 30000 }),
            repo({ full_name: 'llm/only', language: 'Rust', stargazers_count: 12000 })
          ]
        }
      }
      return { total: 0, items: [] }
    })

    const stat = await fetchGitHubWeeklyStats(WEEK_START, WEEK_END)

    expect(stat).not.toBeNull()
    expect(stat!.total).toBe(18)
    // 去重后 4 个 repo
    expect(stat!.typeDistribution.reduce((s, x) => s + x.count, 0)).toBe(4)
    // 万星 Top3: 3 个 >10000, 按 stars 降序
    expect(stat!.topRepos).toHaveLength(3)
    expect(stat!.topRepos.map((r) => r.fullName)).toEqual(['ai/hot1', 'ai/hot2', 'llm/only'])
    expect(stat!.topRepos.every((r) => r.fallback === false)).toBe(true)
    expect(stat!.weekStart).toBe(WEEK_START)
    expect(stat!.weekEnd).toBe(WEEK_END)
  })

  it('万星不足 3 个 → 只给实际数量', async () => {
    stubFetch((url) => {
      if (url.includes('+created')) {
        return {
          total: 5,
          items: [
            repo({ full_name: 'x/one', language: 'Python', stargazers_count: 20000 }),
            repo({ full_name: 'x/two', language: 'Go', stargazers_count: 500 })
          ]
        }
      }
      return { total: 0, items: [] }
    })

    const stat = await fetchGitHubWeeklyStats(WEEK_START, WEEK_END)
    expect(stat!.topRepos).toHaveLength(1)
    expect(stat!.topRepos[0]?.fullName).toBe('x/one')
    expect(stat!.topRepos[0]?.fallback).toBe(false)
  })

  it('无万星 → 走 pushed 兜底查询, 返本周活跃 Top1 (fallback=true)', async () => {
    const pushedCalls: string[] = []
    stubFetch((url) => {
      if (url.includes('+created')) {
        // 本周新增: 全部 < 1 万星
        return { total: 3, items: [repo({ full_name: 'new/small', language: 'Python', stargazers_count: 200 })] }
      }
      if (url.includes('+pushed')) {
        pushedCalls.push(url)
        return {
          total: 999,
          items: [
            repo({ full_name: 'active/star', language: 'TypeScript', stargazers_count: 89000 })
          ]
        }
      }
      return { total: 0, items: [] }
    })

    const stat = await fetchGitHubWeeklyStats(WEEK_START, WEEK_END)

    expect(pushedCalls.length).toBeGreaterThan(0) // 兜底查询发生
    expect(stat!.topRepos).toHaveLength(1)
    expect(stat!.topRepos[0]?.fullName).toBe('active/star')
    expect(stat!.topRepos[0]?.fallback).toBe(true)
  })

  it('全部查询失败 → null', async () => {
    expectFailedFetch()
    const stat = await fetchGitHubWeeklyStats(WEEK_START, WEEK_END)
    expect(stat).toBeNull()
  })
})
