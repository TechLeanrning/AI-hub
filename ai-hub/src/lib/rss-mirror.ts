// src/lib/rss-mirror.ts
// v2 (2026-07-21) - 自维护 RSS 镜像源 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.2.4)
//
// 设计要点:
// - 区别于 sources-blogs.ts (媒体聚合): rss-mirror 聚焦"官方一手"
//   sources-blogs = leiphone/oschina/36kr/deepmind (媒体二次加工)
//   rss-mirror = openai/deepmind/arxiv/huggingface (官方原始 RSS)
// - 走相对路径 /api/rss/{id} (dev vite proxy, prod nginx 反代, 见 proposal §3.3)
// - weight 字段直接进 source_weight, 不再一视同仁 (解决坑 #3)
// - 复用 sources-blogs.ts parseGenericRSS (atom/rss 格式兼容已处理)
// - 单源失败不影响其他 (Promise.allSettled)
// - ?mock=sources 走 tests/mocks/sources/rss-mirror-mock.json
//
// 注意: Anthropic RSS 已下线 (v1.5 移除), 改用 Tavily 抓 anthropic 官方动态
//
// 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { Source, SourceConfig } from '@/types/source'
import type { SourceType } from './source-weights'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'
import { parseGenericRSS } from './sources-blogs'

const log = createLogger('M2a-mirror')

// === RSS 镜像源配置 (proposal §2.2.4) ===

export interface RssMirrorFeed {
  id: string
  /** 相对路径 /api/rss/{id}, dev vite proxy / prod nginx 反代 (见 proposal §3.3) */
  url: string
  /** 厂商名 (进 meta.vendor, 用于 entity_extract 锚点) */
  vendor: string
  /** 源类型 (进 meta.source_type, 用于 source-weights.computeSourceWeight) */
  sourceType: SourceType
  /** 1-10, 静态权重 (直接进 meta.source_weight) */
  weight: number
  /** nginx 反代上游 (用户配 nginx 时用, 代码不直接访问) */
  proxyUpstream: string
  /** 描述 (DebugPanel 显示) */
  description: string
}

/**
 * 4 个官方 RSS 镜像源 (proposal §2.2.4 列 5 个, 但 anthropic RSS 已下线)
 *
 | id           | vendor      | sourceType | weight | upstream                              |
 | openai       | openai      | official   | 10     | https://openai.com/blog/rss.xml       |
 | deepmind     | deepmind    | official   | 10     | https://deepmind.google/blog/rss.xml  |
 | arxiv-cs.AI  | arxiv       | paper      | 9      | http://export.arxiv.org/rss/cs.AI     |
 | hf-trending  | huggingface | repo       | 8      | https://huggingface.co/blog/feed.xml  |
 *
 * Anthropic 官方动态改用 Tavily 抓 (sources-tavily.ts)
 */
export const RSS_MIRROR_FEEDS: readonly RssMirrorFeed[] = [
  {
    id: 'openai',
    url: '/api/rss/openai',
    vendor: 'openai',
    sourceType: 'official',
    weight: 10,
    proxyUpstream: 'https://openai.com/blog/rss.xml',
    description: 'OpenAI 官方博客 (GFW 屏蔽, 走 nginx 反代)'
  },
  {
    id: 'deepmind',
    url: '/api/rss/deepmind',
    vendor: 'deepmind',
    sourceType: 'official',
    weight: 10,
    proxyUpstream: 'https://deepmind.google/blog/rss.xml',
    description: 'DeepMind 官方博客 (GFW 屏蔽, dev vite proxy 已配)'
  },
  {
    id: 'arxiv-cs.AI',
    url: '/api/rss/arxiv-cs.AI',
    vendor: 'arxiv',
    sourceType: 'paper',
    weight: 9,
    proxyUpstream: 'http://export.arxiv.org/rss/cs.AI',
    description: 'arXiv cs.AI 最新论文 (国内可达)'
  },
  {
    id: 'hf-trending',
    url: '/api/rss/hf-trending',
    vendor: 'huggingface',
    sourceType: 'repo',
    weight: 8,
    proxyUpstream: 'https://huggingface.co/blog/feed.xml',
    description: 'HuggingFace 官方博客 (国内可达, 有镜像)'
  }
] as const

// === 对外配置 ===

export const rssMirrorSourceConfig: SourceConfig = {
  id: 'rss-mirror',
  interval: { hours: 6 }, // 与 tavily 同频, 6h 一次
  enabled: () => true, // RSS 镜像无 API key 依赖, 永远启用
  maxItems: 8, // 4 源 × 2 条/源
  mockPath: '/tests/mocks/sources/rss-mirror-mock.json'
}

// === RSS 解析 (复用 sources-blogs.ts parseGenericRSS) ===

/**
 * 拉单个 RSS 镜像, 解析成 RawItem 数组 (since + max 过滤)
 * - 复用 parseGenericRSS (atom/rss 格式兼容)
 * - RawItem.meta 注入 source_weight / source_type / vendor (区别于 sources-blogs)
 */
export async function fetchOneMirror(feed: RssMirrorFeed, since: Date, max: number): Promise<RawItem[]> {
  const res = await fetch(feed.url, { headers: { 'User-Agent': 'ai-hub/0.1' } })
  if (!res.ok) throw new Error(`RSS mirror ${feed.id} ${res.status}`)
  const xml = await res.text()
  const items = parseGenericRSS(xml)

  const out: RawItem[] = []
  for (const it of items) {
    if (out.length >= max) break
    const pubDate = new Date(it.pubDate)
    if (Number.isNaN(pubDate.getTime())) continue
    if (!it.link) continue
    if (pubDate < since) continue

    const snippet = it.description
      .replace(/<!\[CDATA\[/g, '')
      .replace(/]]>/g, '')
      .replace(/<[^>]+>/g, '')
      .slice(0, 500)

    out.push({
      source: 'rss-mirror',
      external_id: `mirror-${feed.id}:${it.link}`,
      title: it.title || '(no title)',
      url: it.link,
      snippet: snippet || undefined,
      published_at: pubDate.toISOString(),
      meta: {
        mirror_id: feed.id,
        vendor: feed.vendor,
        source_type: feed.sourceType,
        source_weight: feed.weight,
        source_template: 'rss-mirror'
      }
    })
  }
  return out
}

// === 多源并行抓取 (主入口) ===

/**
 * 拉全部 4 个 RSS 镜像, 合并为单一 RawItem 数组
 * - allSettled: 单源失败不影响其他
 * - 每源 max / 4 (向上取整), 防止某源完全压满
 */
export async function fetchAllMirrors(
  since: Date,
  maxItems = rssMirrorSourceConfig.maxItems
): Promise<RawItem[]> {
  const perSource = Math.max(1, Math.ceil(maxItems / RSS_MIRROR_FEEDS.length))
  const settled = await Promise.allSettled(
    RSS_MIRROR_FEEDS.map((feed) => fetchOneMirror(feed, since, perSource))
  )

  const out: RawItem[] = []
  for (let i = 0; i < settled.length; i++) {
    const r = settled[i]!
    if (r.status === 'fulfilled') {
      out.push(...r.value)
    } else {
      const feedId = RSS_MIRROR_FEEDS[i]!.id
      log.warn(`mirror ${feedId} fetch failed`, {
        fn: 'fetchAllMirrors',
        meta: { error: r.reason instanceof Error ? r.reason.message : String(r.reason) }
      })
    }
  }
  return out
}

// === Mock loader (?mock=sources) ===

async function loadMockData(): Promise<RawItem[]> {
  const res = await fetch(rssMirrorSourceConfig.mockPath!)
  if (!res.ok) throw new Error(`rss-mirror mock fetch ${res.status}`)
  const data = (await res.json()) as { items: RawItem[] }
  return data.items
}

// === Source 实例 ===

export const rssMirrorSource: Source = {
  id: 'rss-mirror',
  async fetch(since: Date): Promise<RawItem[]> {
    log.info('rss-mirror fetch start', { fn: 'fetch', meta: { since: since.toISOString() } })

    if (getDebugFlags().mocks.sources) {
      log.info('rss-mirror mock mode', { fn: 'fetch' })
      return safeCall('M2a-mirror', 'fetchAllMirrors-mock', () => loadMockData(), [])
    }

    return safeCall('M2a-mirror', 'fetchAllMirrors', () => fetchAllMirrors(since), [])
  }
}
