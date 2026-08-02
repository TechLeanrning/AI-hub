// src/lib/sources-github-weekly.ts
// v1.1.39 (2026-08-02, per 用户需求 "周报单独增加一列 github 相关"): GitHub 周报板块数据层
//
// 设计要点:
// - 周报生成时额外调 GitHub search API (与 Daily 抓取互不干扰, Daily 每 topic 只 2 条不够统计)
// - 主查询: created:>weekStart (本周新增) × 4 AI topic, sort=stars, 各 per_page=50 → 合并去重
//   (GitHub search API 不支持跨 topic OR — 422, 与 sources-github.ts 同款拆分策略)
// - 聚合: primary language 占比 (纯统计, 不调 LLM 不烧配额)
// - 万星 Top3: stargazers_count > 10000 降序取 3; 无万星 → 本周活跃 (pushed) Top1 兜底
// - 单 topic 失败 allSettled 吞掉 (与其他源一致); 全部失败 → null (parser 层 safeCall 再兜一层)
// - 请求量: 主查询 4 次 + 兜底最多 4 次 = 8 req/h (无 token 60/h 限制内, 周报生成频率低)
//
// 不引入新依赖; 类型复用 types/intel.ts (GitHubWeeklyStat)

import type { GitHubWeeklyStat, GitHubTopRepo, GitHubTypeSlice } from '@/types/intel'
import { createLogger } from './debug-logger'

const log = createLogger('M2a-github-weekly')

const GH_API = 'https://api.github.com/search/repositories'
const AI_TOPICS = ['ai', 'llm', 'agent', 'mcp'] as const

/** GitHub 返回的 repo 字段 (只用到的) */
interface GHRepo {
  full_name: string
  html_url: string
  stargazers_count: number
  language: string | null
  description: string | null
  pushed_at: string
}

interface SearchResponse {
  total_count: number
  items: GHRepo[]
}

/** 单次 topic 查询; 失败抛错 (调用方 allSettled 处理) */
async function searchTopic(
  topic: string,
  since: string,
  filter: 'stars' | 'pushed' | 'created',
  perPage: number
): Promise<SearchResponse> {
  const token = import.meta.env.VITE_GITHUB_TOKEN as string | undefined
  const headers: Record<string, string> = {
    'Accept': 'application/vnd.github.v3+json',
    'User-Agent': 'ai-hub/0.1'
  }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(
    `${GH_API}?q=topic:${topic}+${filter}:>${since}&sort=stars&order=desc&per_page=${perPage}`,
    { headers }
  )
  if (!res.ok) throw new Error(`GitHub API ${res.status} (topic:${topic}, filter:${filter})`)
  return (await res.json()) as SearchResponse
}

/** 4 topic 并发查询 → 合并去重 (按 full_name) + 汇总 total_count + 成功数 (全失败判定用) */
async function searchAI(
  since: string,
  filter: 'stars' | 'pushed' | 'created',
  perPage: number
): Promise<{ repos: GHRepo[]; total: number; succeeded: number }> {
  const settled = await Promise.allSettled(AI_TOPICS.map((topic) => searchTopic(topic, since, filter, perPage)))

  const seen = new Set<string>()
  const repos: GHRepo[] = []
  let total = 0
  let succeeded = 0
  for (let i = 0; i < settled.length; i++) {
    const r = settled[i]!
    if (r.status === 'fulfilled') {
      succeeded++
      total += r.value.total_count
      for (const repo of r.value.items) {
        if (!seen.has(repo.full_name)) {
          seen.add(repo.full_name)
          repos.push(repo)
        }
      }
    } else {
      log.warn('github weekly topic failed', {
        fn: 'searchAI',
        meta: { topic: AI_TOPICS[i], filter, error: r.reason instanceof Error ? r.reason.message : String(r.reason) }
      })
    }
  }
  return { repos, total, succeeded }
}

/** 按 primary language 聚合 → 占比切片 (top 8 类 + 其余并 '其他') */
export function aggregateByLanguage(repos: GHRepo[]): GitHubTypeSlice[] {
  if (repos.length === 0) return []

  const groups = new Map<string, GHRepo[]>()
  for (const repo of repos) {
    const lang = repo.language ?? 'Unknown'
    const list = groups.get(lang)
    if (list) list.push(repo)
    else groups.set(lang, [repo])
  }

  const sorted = [...groups.entries()]
    .map(([label, list]) => ({
      label,
      count: list.length,
      // 该类按 stars 降序, 交互展开时展示 Top 5
      repos: list
        .slice()
        .sort((a, b) => b.stargazers_count - a.stargazers_count)
        .slice(0, 5)
        .map((r) => ({ fullName: r.full_name, url: r.html_url, stars: r.stargazers_count }))
    }))
    .sort((a, b) => b.count - a.count)

  const top = sorted.slice(0, 8)
  const rest = sorted.slice(8)
  const restCount = rest.reduce((sum, s) => sum + s.count, 0)

  // percent 先补 0 占位, 最后统一按 count 重算 (避免中间态类型不完整)
  const slices: GitHubTypeSlice[] = top.map((s) => ({ ...s, percent: 0 }))
  if (restCount > 0) {
    slices.push({
      label: '其他',
      count: restCount,
      repos: rest.flatMap((s) => s.repos).slice(0, 5),
      percent: 0 // 最后统一算
    })
  }

  // 统一算 percent (1 位小数, 四舍五入)
  return slices.map((s) => ({
    ...s,
    percent: Math.round((s.count / repos.length) * 1000) / 10
  }))
}

/**
 * 拉取并聚合本周 GitHub 数据 (周报 meta.github)
 * @param weekStart 周一 YYYY-MM-DD (created:> 边界)
 * @param weekEnd   周日 YYYY-MM-DD
 * @returns 结构化统计; 全部查询失败 → null (调用方 safeCall 兜底, 不阻塞周报)
 */
export async function fetchGitHubWeeklyStats(
  weekStart: string,
  weekEnd: string
): Promise<GitHubWeeklyStat | null> {
  try {
    // 1. 主查询: 本周新增 (created) + stars 排序
    const { repos, total, succeeded } = await searchAI(weekStart, 'created', 50)

    // 1b. 全部 topic 查询失败 → 整体失败 (null, 调用方降级); 部分成功 → 用成功的数据
    if (succeeded === 0) {
      log.warn('github weekly all queries failed', { fn: 'fetchGitHubWeeklyStats' })
      return null
    }

    // 2. 类型占比 (language)
    const typeDistribution = aggregateByLanguage(repos)

    // 3. 万星 Top3 (本周新增)
    let topRepos: GitHubTopRepo[] = repos
      .filter((r) => r.stargazers_count > 10000)
      .sort((a, b) => b.stargazers_count - a.stargazers_count)
      .slice(0, 3)
      .map((r) => toTopRepo(r, false))

    // 4. 无万星 → 本周活跃 (pushed) Top1 兜底 (4 topic 各拉 1 条, 取 stars 最高)
    if (topRepos.length === 0) {
      const active = await searchAI(weekStart, 'pushed', 1)
      const hottest = active.repos.sort((a, b) => b.stargazers_count - a.stargazers_count)[0]
      if (hottest) {
        topRepos = [toTopRepo(hottest, true)]
      }
    }

    const stat: GitHubWeeklyStat = {
      weekStart,
      weekEnd,
      total,
      typeDistribution,
      topRepos,
      generatedAt: new Date().toISOString()
    }
    log.info('github weekly stats done', {
      fn: 'fetchGitHubWeeklyStats',
      meta: { total, typeCount: typeDistribution.length, topCount: topRepos.length }
    })
    return stat
  } catch (err) {
    log.warn('github weekly stats failed', {
      fn: 'fetchGitHubWeeklyStats',
      meta: { error: err instanceof Error ? err.message : String(err) }
    })
    return null
  }
}

function toTopRepo(r: GHRepo, fallback: boolean): GitHubTopRepo {
  return {
    fullName: r.full_name,
    url: r.html_url,
    stars: r.stargazers_count,
    description: r.description ?? undefined,
    language: r.language,
    fallback
  }
}
