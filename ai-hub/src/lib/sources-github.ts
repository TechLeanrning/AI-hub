// src/lib/sources-github.ts
// M2a-sources-direct: GitHub Trending (repositories search) 数据源
// PRD v1.4 §4.1 §8.1; module-specs/M2a §4.2
//
// 设计要点:
// - 60/h vs 5000/h 限流 — 没 token 时拉得保守, 带 token 后放开
// - 用 search/repositories + topic/keyword + created: 组合, 替代真 trending (无公开 API)
// - topic:ai / llm / agent / mcp 覆盖主要 AI 方向
// - ?mock=sources 走 tests/mocks/sources/github-mock.json

import type { RawItem } from '@/types/intel'
import type { Source, SourceConfig } from '@/types/source'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'

const log = createLogger('M2a-github')

// === GitHub 返回的仓库结构 (只用到的字段) ===

interface GHRepo {
  id: number
  full_name: string
  name: string
  description: string | null
  html_url: string
  stargazers_count: number
  language: string | null
  pushed_at: string
  updated_at: string
  topics?: string[]
  owner?: { login: string; avatar_url: string }
}

// === 对外配置 ===

export const githubSourceConfig: SourceConfig = {
  id: 'github',
  interval: { hours: 6 }, // 60 req/h 没 token 也能撑 6h 一拉
  enabled: () => true,
  maxItems: 30,
  mockPath: '/tests/mocks/sources/github-mock.json'
}

// === 纯 fetch 函数 ===

const GH_API = 'https://api.github.com/search/repositories'

/**
 * 拉 GitHub repos search, 返回 RawItem 数组
 * @param since - 限定 created_at > since 的 repo
 * @param maxItems - 单次上限 (默认走 githubSourceConfig.maxItems)
 */
export async function fetchGitHubTrending(since: Date, maxItems = githubSourceConfig.maxItems): Promise<RawItem[]> {
  const sinceISO = since.toISOString().split('T')[0]! // YYYY-MM-DD
  const url = new URL(GH_API)
  url.searchParams.set('q', `topic:ai OR topic:llm OR topic:agent OR topic:mcp created:>${sinceISO}`)
  url.searchParams.set('sort', 'updated')
  url.searchParams.set('order', 'desc')
  url.searchParams.set('per_page', String(maxItems))

  const token = import.meta.env.VITE_GITHUB_TOKEN as string | undefined
  const headers: Record<string, string> = {
    'Accept': 'application/vnd.github.v3+json',
    'User-Agent': 'ai-hub/0.1'
  }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(url.toString(), { headers })
  if (!res.ok) {
    // GitHub 限流时返回 403 + X-RateLimit-Remaining=0, 但 spec 没要求区分, 先按 status 抛
    throw new Error(`GitHub API ${res.status}`)
  }

  const data = (await res.json()) as { items: GHRepo[] }
  return data.items.map(toRawItem)
}

/**
 * GH repo → RawItem
 * - description null 时省略 snippet, 不存空字符串
 * - external_id 用 full_name (唯一稳定), id 数字不暴露给上层
 */
export function toRawItem(r: GHRepo): RawItem {
  return {
    source: 'github',
    external_id: r.full_name,
    title: r.full_name,
    url: r.html_url,
    snippet: r.description ?? undefined,
    published_at: r.pushed_at ?? r.updated_at,
    meta: {
      stars: r.stargazers_count,
      language: r.language,
      topics: r.topics,
      owner: r.owner?.login
    }
  }
}

// === Mock loader ===

async function loadMockData(): Promise<RawItem[]> {
  const res = await fetch(githubSourceConfig.mockPath!)
  if (!res.ok) throw new Error(`GitHub mock fetch ${res.status}`)
  const data = (await res.json()) as { items: GHRepo[] }
  return data.items.map(toRawItem)
}

// === Source 实例 ===

export const githubTrendingSource: Source = {
  id: 'github',
  async fetch(since: Date): Promise<RawItem[]> {
    log.info('github fetch start', { fn: 'fetch', meta: { since: since.toISOString() } })
    if (getDebugFlags().mocks.sources) {
      log.info('github mock mode', { fn: 'fetch' })
      return safeCall('M2a-github', 'fetchGitHubTrending-mock', () => loadMockData(), [])
    }
    return safeCall('M2a-github', 'fetchGitHubTrending', () => fetchGitHubTrending(since), [])
  }
}
