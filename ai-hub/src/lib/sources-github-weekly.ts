// src/lib/sources-github-weekly.ts
// v1.1.43 (2026-08-02): GitHub 配额开关默认感知 — 无 VITE_GITHUB_TOKEN 时自动降级请求量 (60/h 匿名限流)
// v1.1.39 (2026-08-02, per 用户需求 "周报单独增加一列 github 相关"): GitHub 周报板块数据层
//
// 设计要点:
// - 周报生成时额外调 GitHub search API (与 Daily 抓取互不干扰, Daily 每 topic 只 2 条不够统计)
// - 主查询: created:>weekStart (本周新增) × 4 AI topic, sort=stars, 各 per_page=50 (有 token) / 20 (无 token, v1.1.43) → 合并去重
//   (GitHub search API 不支持跨 topic OR — 422, 与 sources-github.ts 同款拆分策略)
// - 聚合: AI 领域占比 (v1.1.42: 按 topics 关键词归类 — LLM/Agent/MCP/多模态/推理/工具/数据, 非编程语言)
// - 万星 Top3: stargazers_count > 10000 降序取 3; 无万星 → 本周活跃 (pushed) Top1 兜底
// - 单 topic 失败 allSettled 吞掉 (与其他源一致); 全部失败 → null (parser 层 safeCall 再兜一层)
// - 请求量 (v1.1.43 按 token 有无):
//   - 有 token (5000/h): 主查询 4 次 (per_page=50) + 兜底 4 topic 各 1 条 = 最多 8 req/h
//   - 无 token (60/h 匿名): 主查询 4 次 (per_page=20) + 兜底只 1 个 topic (ai) pushed top5 = 最多 5 req/h
// - hasGitHubToken() 只判断 VITE_GITHUB_TOKEN 非空, 不引入新依赖
//
// 不引入新依赖; 类型复用 types/intel.ts (GitHubWeeklyStat)

import type { GitHubWeeklyStat, GitHubTopRepo, GitHubTypeSlice } from '@/types/intel'
import { createLogger } from './debug-logger'

const log = createLogger('M2a-github-weekly')

const GH_API = 'https://api.github.com/search/repositories'
const AI_TOPICS = ['ai', 'llm', 'agent', 'mcp'] as const

// === v1.1.43: GitHub 配额感知 ===
// 有 token → 认证配额 5000 req/h, 保持完整查询量; 无 token → 匿名 60 req/h, 自动降级 per_page/兜底
const RATE_LIMIT_PAGE = { authed: 50, anonymous: 20 } as const

/** 是否配置了 GitHub token (非空即算); 调用方据此决定请求量 */
export function hasGitHubToken(): boolean {
  const token = import.meta.env.VITE_GITHUB_TOKEN as string | undefined
  return typeof token === 'string' && token.trim().length > 0
}

/** GitHub 返回的 repo 字段 (只用到的) */
interface GHRepo {
  full_name: string
  html_url: string
  stargazers_count: number
  language: string | null
  description: string | null
  pushed_at: string
  /** v1.1.42: GitHub topics 数组 — 领域分类依据 */
  topics?: string[]
}

interface SearchResponse {
  total_count: number
  items: GHRepo[]
}

// === v1.1.42: AI 领域分类规则 (topics 关键词 → 领域, 按优先级匹配) ===
// 用户需求: "分类了解 ai 的趋势占比" — 不再按编程语言 (Python/TS) 聚合, 改按 AI 领域
// 规则顺序 = 优先级 (MCP 最具体放最前, 数据/工具最宽泛放最后); 无匹配 → '其他'

const DOMAIN_RULES: Array<{ label: string; keywords: string[] }> = [
  { label: 'MCP 协议', keywords: ['mcp', 'model-context-protocol'] },
  { label: '智能体 Agent', keywords: ['agent', 'ai-agent', 'multi-agent', 'autonomous', 'copilot'] },
  { label: '大模型 LLM', keywords: ['llm', 'large-language', 'gpt', 'openai', 'chatbot', 'rag', 'prompt', 'transformer', 'finetun', 'fine-tun'] },
  { label: '多模态', keywords: ['multimodal', 'vision', 'image', 'audio', 'speech', 'asr', 'tts', 'video'] },
  { label: '推理与训练', keywords: ['inference', 'training', 'serving', 'cuda', 'gpu', 'accelerat'] },
  { label: '开发者工具', keywords: ['tool', 'sdk', 'api', 'cli', 'framework', 'developer-tools', 'ide', 'plugin', 'library'] },
  { label: '数据与向量库', keywords: ['dataset', 'data', 'embedding', 'vector', 'database', 'retrieval'] }
]

/** 单个 repo → AI 领域 (topics 关键词匹配, 无 topics/无匹配 → '其他') */
export function classifyDomain(topics: string[] | undefined): string {
  if (!topics || topics.length === 0) return '其他'
  for (const rule of DOMAIN_RULES) {
    if (rule.keywords.some((k) => topics.some((t) => t.toLowerCase().includes(k)))) {
      return rule.label
    }
  }
  return '其他'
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

/** 按 AI 领域聚合 → 占比切片 (top 8 类 + 其余并 '其他') — v1.1.42: language → domain */
export function aggregateByDomain(repos: GHRepo[]): GitHubTypeSlice[] {
  if (repos.length === 0) return []

  const groups = new Map<string, GHRepo[]>()
  for (const repo of repos) {
    const domain = classifyDomain(repo.topics)
    const list = groups.get(domain)
    if (list) list.push(repo)
    else groups.set(domain, [repo])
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

/** 兼容旧名 (v1.1.39 按语言聚合, v1.1.42 已改领域 — 保留别名避免破旧调用) */
export const aggregateByLanguage = aggregateByDomain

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
    // v1.1.43: token 有无 → 请求量降级 (有 token 5000/h 保持完整, 无 token 60/h 自动省配额)
    const token = hasGitHubToken()
    const mainPerPage = token ? RATE_LIMIT_PAGE.authed : RATE_LIMIT_PAGE.anonymous
    if (!token) {
      log.warn('github weekly degraded (no token)', { fn: 'fetchGitHubWeeklyStats' })
    }

    // 1. 主查询: 本周新增 (created) + stars 排序 (无 token → per_page 20)
    const { repos, total, succeeded } = await searchAI(weekStart, 'created', mainPerPage)

    // 1b. 全部 topic 查询失败 → 整体失败 (null, 调用方降级); 部分成功 → 用成功的数据
    if (succeeded === 0) {
      log.warn('github weekly all queries failed', { fn: 'fetchGitHubWeeklyStats' })
      return null
    }

    // 2. 领域占比 (AI 领域, v1.1.42: 语言 → 领域)
    const typeDistribution = aggregateByDomain(repos)

    // 3. 万星 Top3 (本周新增)
    let topRepos: GitHubTopRepo[] = repos
      .filter((r) => r.stargazers_count > 10000)
      .sort((a, b) => b.stargazers_count - a.stargazers_count)
      .slice(0, 3)
      .map((r) => toTopRepo(r, false))

    // 4. 无万星 → 本周活跃 (pushed) Top1 兜底
    if (topRepos.length === 0) {
      if (token) {
        // 有 token: 4 topic 各拉 1 条, 取 stars 最高 (配额充足)
        const active = await searchAI(weekStart, 'pushed', 1)
        const hottest = active.repos.sort((a, b) => b.stargazers_count - a.stargazers_count)[0]
        if (hottest) {
          topRepos = [toTopRepo(hottest, true)]
        }
      } else {
        // 无 token: 只拉 1 个 topic (ai) pushed top5 取最高星 (最多 1 req, 而非 4 req)
        try {
          const active = await searchTopic('ai', weekStart, 'pushed', 5)
          const hottest = active.items.sort((a, b) => b.stargazers_count - a.stargazers_count)[0]
          if (hottest) {
            topRepos = [toTopRepo(hottest, true)]
          }
        } catch (err) {
          log.warn('github weekly degraded fallback failed', {
            fn: 'fetchGitHubWeeklyStats',
            meta: { error: err instanceof Error ? err.message : String(err) }
          })
        }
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
