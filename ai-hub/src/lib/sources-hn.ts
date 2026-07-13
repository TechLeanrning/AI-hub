// src/lib/sources-hn.ts
// M2a-sources-direct: Hacker News (Algolia) 数据源
// PRD v1.4 §4.1 §8.1; module-specs/M2a §4.1
//
// 设计要点:
// - 默认 query 覆盖主流 AI 关键词, 太窄会漏, 太宽会拿到无关, 见 §4 已知坑
// - failed 走 safeCall 兜底 — 单源失败不影响其他源
// - ?mock=sources 时不调真 API, 从 tests/mocks/sources/hn-mock.json 读
// - 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { Source, SourceConfig } from '@/types/source'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'

const log = createLogger('M2a-hn')

// === HN Algolia 返回的原始 story 结构 (只用到几个字段) ===

interface HNStory {
  objectID: string
  title?: string
  url?: string
  story_text?: string
  created_at_i: number
  points?: number
  num_comments?: number
  author?: string
}

// === 对外配置 ===

/**
 * 抓取频率与上限 — spec §4.5
 * 6h 间隔配合 LLM 后端处理, 避免触发 HN 隐式限流
 */
export const hnSourceConfig: SourceConfig = {
  id: 'hn',
  interval: { hours: 6 },
  // v1 默认全开; 待 M8 接 config store 后改成 () => useConfigStore().sources.hn
  enabled: () => true,
  maxItems: 8, // v1.1 改: 30 → 8 (圣经 §B.4 Daily Pick: 4 源平分 8 条/源, 跟 M8 consumeBatch(32) 对齐)
  mockPath: '/tests/mocks/sources/hn-mock.json'
}

// === 纯 fetch 函数 (供测试和上层直接调用) ===

// v1.5: query 移除 `diffusion` (太宽会拿到非 AI diffusion), 加 `RAG` / `MCP` / `LLM agent`
//       (HN 真实高频词); numericFilters 只留 `created_at_i>X` 时间窗
//       (实测 HN Algolia 索引仅开 created_at_i, points/num_comments 触发 400)
const HN_QUERY = 'AI OR LLM OR "AI agent" OR "LLM agent" OR GPT OR Claude OR Gemini OR RAG OR MCP OR transformer'
const HN_API = 'https://hn.algolia.com/api/v1/search'

/**
 * 拉 HN Algolia, 返回 RawItem 数组
 * @param since - 只取 created_at_i > since 的 (inclusive 之后)
 * @param maxItems - 单次上限 (默认走 hnSourceConfig.maxItems)
 */
export async function fetchHackerNews(since: Date, maxItems = hnSourceConfig.maxItems): Promise<RawItem[]> {
  const url = new URL(HN_API)
  url.searchParams.set('tags', 'story')
  url.searchParams.set('query', HN_QUERY)
  // 只留 created_at_i 时间窗过滤, points/num_comments 字段未索引 (实测触发 400)
  url.searchParams.set('numericFilters', `created_at_i>${Math.floor(since.getTime() / 1000)}`)
  url.searchParams.set('hitsPerPage', String(maxItems))

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'ai-hub/0.1' }
  })
  if (!res.ok) throw new Error(`HN API ${res.status}`)

  const data = (await res.json()) as { hits: HNStory[] }
  return data.hits.map(toRawItem)
}

/**
 * 把 HN story 转 RawItem (单独 export 给测试)
 * Ask HN 之类没 url 字段的 → fallback 到 HN discussion 链接
 */
export function toRawItem(s: HNStory): RawItem {
  return {
    source: 'hn',
    external_id: s.objectID,
    title: s.title ?? '(no title)',
    url: s.url ?? `https://news.ycombinator.com/item?id=${s.objectID}`,
    snippet: s.story_text?.slice(0, 500),
    published_at: new Date(s.created_at_i * 1000).toISOString(),
    meta: {
      points: s.points,
      num_comments: s.num_comments,
      author: s.author
    }
  }
}

// === Mock loader (?mock=sources 开启时) ===

async function loadMockData(): Promise<RawItem[]> {
  const res = await fetch(hnSourceConfig.mockPath!)
  if (!res.ok) throw new Error(`HN mock fetch ${res.status}`)
  const data = (await res.json()) as { hits: HNStory[] }
  return data.hits.map(toRawItem)
}

// === Source 实例 (single instance, 复用 fetch 函数) ===

export const hackerNewsSource: Source = {
  id: 'hn',
  async fetch(since: Date): Promise<RawItem[]> {
    log.info('hn fetch start', { fn: 'fetch', meta: { since: since.toISOString() } })
    if (getDebugFlags().mocks.sources) {
      log.info('hn mock mode', { fn: 'fetch' })
      return safeCall('M2a-hn', 'fetchHackerNews-mock', () => loadMockData(), [])
    }
    return safeCall('M2a-hn', 'fetchHackerNews', () => fetchHackerNews(since), [])
  }
}
