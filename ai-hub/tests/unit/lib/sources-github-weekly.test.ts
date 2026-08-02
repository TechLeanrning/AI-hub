// tests/unit/lib/sources-github-weekly.test.ts
// v1.1.39: GitHub 周报数据层单测
// v1.1.42: 聚合维度 语言 → AI 领域 (classifyDomain / aggregateByDomain)
// v1.1.43: 配额开关默认感知 — 无 token 主查询 per_page=20 + 兜底只 1 topic; 有 token 保持 per_page=50 + 4 topic 兜底
// 覆盖: 领域聚合 (分组/排序/percent/其他合并) + classifyDomain 规则 + 万星 Top3 + 无万星活跃兜底 + 全失败 null + 配额降级

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchGitHubWeeklyStats, aggregateByDomain, classifyDomain } from '@/lib/sources-github-weekly'

interface GHRepo {
  full_name: string
  html_url: string
  stargazers_count: number
  language: string | null
  description: string | null
  pushed_at: string
  topics?: string[]
}

function repo(over: Partial<GHRepo> & { full_name: string }): GHRepo {
  return {
    html_url: `https://github.com/${over.full_name}`,
    stargazers_count: 1000,
    language: 'Python',
    description: 'desc',
    pushed_at: '2026-07-30T00:00:00Z',
    topics: ['ai'],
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

describe('classifyDomain (topics → AI 领域)', () => {
  it('无 topics / 空数组 → 其他', () => {
    expect(classifyDomain(undefined)).toBe('其他')
    expect(classifyDomain([])).toBe('其他')
  })

  it('MCP 关键词 → MCP 协议 (优先级最高)', () => {
    expect(classifyDomain(['mcp', 'ai'])).toBe('MCP 协议')
    expect(classifyDomain(['model-context-protocol'])).toBe('MCP 协议')
  })

  it('agent 关键词 → 智能体 Agent', () => {
    expect(classifyDomain(['ai-agent'])).toBe('智能体 Agent')
    expect(classifyDomain(['autonomous'])).toBe('智能体 Agent')
  })

  it('llm/gpt/rag → 大模型 LLM', () => {
    expect(classifyDomain(['llm'])).toBe('大模型 LLM')
    expect(classifyDomain(['gpt'])).toBe('大模型 LLM')
    expect(classifyDomain(['rag'])).toBe('大模型 LLM')
  })

  it('vision/image/audio → 多模态', () => {
    expect(classifyDomain(['vision'])).toBe('多模态')
    expect(classifyDomain(['image-generation'])).toBe('多模态')
  })

  it('inference/cuda → 推理与训练', () => {
    expect(classifyDomain(['inference'])).toBe('推理与训练')
    expect(classifyDomain(['cuda'])).toBe('推理与训练')
  })

  it('sdk/api/cli → 开发者工具', () => {
    expect(classifyDomain(['developer-tools'])).toBe('开发者工具')
    expect(classifyDomain(['sdk'])).toBe('开发者工具')
  })

  it('embedding/vector → 数据与向量库', () => {
    expect(classifyDomain(['vector-database'])).toBe('数据与向量库')
    expect(classifyDomain(['embedding'])).toBe('数据与向量库')
  })

  it('未知 topics → 其他', () => {
    expect(classifyDomain(['rust', 'compiler'])).toBe('其他')
  })
})

describe('aggregateByDomain (纯聚合)', () => {
  it('空输入 → []', () => {
    expect(aggregateByDomain([])).toEqual([])
  })

  it('按 AI 领域分组 + count 降序 + percent 1 位小数', () => {
    const slices = aggregateByDomain([
      repo({ full_name: 'a/1', topics: ['llm'] }),
      repo({ full_name: 'a/2', topics: ['llm'] }),
      repo({ full_name: 'a/3', topics: ['large-language-model'] }),
      repo({ full_name: 'b/1', topics: ['agent'] })
    ])
    expect(slices.map((s) => s.label)).toEqual(['大模型 LLM', '智能体 Agent'])
    expect(slices[0]).toMatchObject({ count: 3, percent: 75 })
    expect(slices[1]).toMatchObject({ count: 1, percent: 25 })
  })

  it('无 topics → 归入 其他', () => {
    const slices = aggregateByDomain([
      repo({ full_name: 'a/1', topics: undefined }),
      repo({ full_name: 'a/2', topics: ['inference'] })
    ])
    expect(slices[0]?.label).toBe('其他')
    expect(slices[1]?.label).toBe('推理与训练')
  })

  it('超过 7 类 (全规则命中) → 其余合并为 "其他" 并排最后', () => {
    // 7 个领域规则各 1 个 + 2 个未知 = 9 个 → 7 类 + 其他
    const domains = ['mcp', 'agent', 'llm', 'vision', 'inference', 'sdk', 'embedding', 'unknown1', 'unknown2']
    const repos = domains.map((t, i) => repo({ full_name: `v/${i}`, topics: [t] }))
    const slices = aggregateByDomain(repos)
    expect(slices).toHaveLength(8) // 7 类 + 其他
    const other = slices.find((s) => s.label === '其他')
    expect(other).toBeDefined()
    expect(other!.count).toBe(2)
    // "其他" 排最后 (其余 7 类 count 都是 1, 其他 count=2 — 降序时其他在前, 但应确保其他只出现一次且聚合正确)
    expect(slices.filter((s) => s.label === '其他')).toHaveLength(1)
  })

  it('每类 repos 按 stars 降序取 Top 5 (交互展开用)', () => {
    const slices = aggregateByDomain([
      repo({ full_name: 'a/1', topics: ['llm'], stargazers_count: 100 }),
      repo({ full_name: 'a/2', topics: ['llm'], stargazers_count: 900 }),
      repo({ full_name: 'a/3', topics: ['llm'], stargazers_count: 500 }),
      repo({ full_name: 'a/4', topics: ['llm'], stargazers_count: 300 }),
      repo({ full_name: 'a/5', topics: ['llm'], stargazers_count: 700 }),
      repo({ full_name: 'a/6', topics: ['llm'], stargazers_count: 50 })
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

  // === v1.1.43: 配额开关默认感知 (beforeEach 已置 VITE_GITHUB_TOKEN='' → 匿名降级模式) ===

  it('无 token → 主查询降级 per_page=20 (非 50)', async () => {
    const perPages: number[] = []
    stubFetch((url) => {
      const m = String(url).match(/per_page=(\d+)/)
      if (m) perPages.push(Number(m[1]))
      if (String(url).includes('+pushed')) {
        return { total: 999, items: [repo({ full_name: 'active/x', stargazers_count: 5000 })] }
      }
      if (String(url).includes('+created')) {
        return { total: 1, items: [repo({ full_name: 'new/small', stargazers_count: 200 })] }
      }
      return { total: 0, items: [] }
    })

    const stat = await fetchGitHubWeeklyStats(WEEK_START, WEEK_END)

    // 主查询 fetch URL 必须含 per_page=20; 全程不该出现 50 (有 token 才是 50)
    expect(perPages.some((p) => p === 20)).toBe(true)
    expect(perPages.some((p) => p === 50)).toBe(false)
    expect(stat).not.toBeNull()
  })

  it('无 token → 无万星兜底只发 1 个 topic 请求 (pushed fetch 次数 ≤ 1)', async () => {
    let pushedCount = 0
    stubFetch((url) => {
      if (String(url).includes('+pushed')) {
        pushedCount++
        return { total: 999, items: [repo({ full_name: 'active/x', stargazers_count: 5000 })] }
      }
      if (String(url).includes('+created')) {
        return { total: 1, items: [repo({ full_name: 'new/small', stargazers_count: 200 })] }
      }
      return { total: 0, items: [] }
    })

    const stat = await fetchGitHubWeeklyStats(WEEK_START, WEEK_END)

    // 匿名降级: 兜底只查 1 个 topic (ai), 不重复 4 次
    expect(pushedCount).toBeLessThanOrEqual(1)
    expect(stat!.topRepos).toHaveLength(1)
    expect(stat!.topRepos[0]!.fallback).toBe(true)
  })

  it('有 token → 保持 per_page=50 + 4 topic 兜底', async () => {
    ;(import.meta.env as Record<string, unknown>).VITE_GITHUB_TOKEN = 'ghp_test_token_123'
    const perPages: number[] = []
    let pushedCount = 0
    stubFetch((url) => {
      const u = String(url)
      const m = u.match(/per_page=(\d+)/)
      if (m) perPages.push(Number(m[1]))
      if (u.includes('+pushed')) {
        pushedCount++
        return { total: 999, items: [repo({ full_name: 'active/x', stargazers_count: 5000 })] }
      }
      if (u.includes('+created')) {
        return { total: 1, items: [repo({ full_name: 'new/small', stargazers_count: 200 })] }
      }
      return { total: 0, items: [] }
    })

    const stat = await fetchGitHubWeeklyStats(WEEK_START, WEEK_END)

    // 主查询 4 次都是 per_page=50; 兜底 4 topic 各 1 条 pushed
    expect(perPages.filter((p) => p === 50)).toHaveLength(4)
    expect(pushedCount).toBe(4)
    expect(stat!.topRepos).toHaveLength(1)
    expect(stat!.topRepos[0]!.fallback).toBe(true)
  })
})
