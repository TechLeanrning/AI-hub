// src/lib/sources-blogs.ts
// M2a-sources-direct: 4 个 AI 资讯 RSS 聚合数据源
// PRD v1.4 §4.1 §8.1; module-specs/M2a §4.4
//
// v1.1.6 (2026-07-20): 国内可达性重构 - 移除 openai/google-ai/mistral (GFW 屏蔽或可达性差),
//                       换成 leiphone/oschina/36kr (实测国内可达), deepmind 保留 (GFW 屏蔽, 待接 HK 中转)
//
// 设计要点:
// - 5 个源用 Promise.allSettled 并行, 单源失败不影响其他
// - 每个 RSS 限制 maxItems/blogs.length, 防止某源 (DeepMind) 撑爆配额
// - 通用 RSS 解析复用 DOMParser (与 arxiv 同), 容忍格式微差
// - ?mock=sources 走 tests/mocks/sources/blogs-mock.json

import type { RawItem } from '@/types/intel'
import type { Source, SourceConfig } from '@/types/source'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'

const log = createLogger('M2a-blogs')

// === 4 个源配置 (固定常量; spec §4.4 表; v1.5 移除 anthropic 因其 RSS 已下线) ===

interface BlogFeed {
  id: 'leiphone' | 'oschina' | '36kr' | 'deepmind'
  // v1.4: 走相对路径 /api/blogs/{id} — dev 由 vite proxy 接, prod 由 nginx 反代接
  // (见 docs/proposals/2026-07-17-prod-cors-relative-url.md)
  url: string
}

// 4 个源统一走相对路径 /api/blogs/{id}
// dev: vite.config.ts server.proxy /api/blogs/{id} -> 各厂商 RSS
// prod: nginx location = /api/blogs/{id} -> 各厂商 RSS (rewrite 必须与 vite 对齐)
const proxyUrl = (id: string): string => `/api/blogs/${id}`

const BLOG_FEEDS: readonly BlogFeed[] = [
  { id: 'leiphone',  url: proxyUrl('leiphone') },   // 雷锋网 - 国内 AI 资讯
  { id: 'oschina',   url: proxyUrl('oschina') },    // 开源中国 - 开源 + AI 项目
  { id: '36kr',      url: proxyUrl('36kr') },       // 36氪 - 国内科技 (AI 是子集, LLM 过滤)
  { id: 'deepmind',  url: proxyUrl('deepmind') }    // DeepMind Blog - GFW 屏蔽, 待 HK 中转
] as const

// === 对外配置 ===

export const officialBlogsConfig: SourceConfig = {
  id: 'blog',
  interval: { hours: 12 },
  enabled: () => true,
  maxItems: 8, // v1.1 改: 30 → 8 (圣经 §B.4 Daily Pick: 4 源平分, perSource = ceil(8/4) = 2)
  mockPath: '/tests/mocks/sources/blogs-mock.json'
}

// === 通用 RSS 解析 ===

interface RssItem {
  title: string
  link: string
  pubDate: string
  description: string
}

/**
 * 通用 RSS XML 解析 — 兼容 atom/feed (有 entry) 与 rss/channel (有 item)
 * 部分博客是 atom 格式, 这里两种都吃
 * @returns 数组, 每条 { title, link, pubDate, description }
 *
 * 实现细节 (happy-dom quirk): XML 模式下,happy-dom 把 RSS 的 `<link>` /
 * `<source>` 等与 HTML 同名元素视为 XHTML void element,文本被提升为该元素的
 * nextSibling #text 节点(且 el.textContent === '')。改用 parent.childNodes
 * 线性遍历,直接读 element + nextSibling 的 TEXT/CDATA,绕过此问题。
 * 真实浏览器 DOMParser 没有此 bug,这个 workaround 对它只是稍慢。
 */
export function parseGenericRSS(xml: string): RssItem[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const out: RssItem[] = []

  /** 从 parent 的 childNodes 里找 tag 元素后的文本 — 兼容 happy-dom quirk */
  const textOf = (parent: Element | null, tag: string): string => {
    if (!parent) return ''
    const lower = tag.toLowerCase()
    for (let i = 0; i < parent.childNodes.length; i++) {
      const n = parent.childNodes[i]!
      if (n.nodeType !== 1) continue
      const nm = (n.nodeName || '').toLowerCase()
      if (nm !== lower) continue
      // 真实浏览器直接 textContent;happy-dom 走 nextSibling fallback
      if (n.textContent && n.textContent.trim()) return n.textContent.trim()
      const next = n.nextSibling
      if (next && (next.nodeType === 3 || next.nodeType === 4)) {
        return (next.nodeValue ?? '').trim()
      }
    }
    return ''
  }

  // RSS 2.0: <rss><channel><item>
  const rssItems = Array.from(doc.querySelectorAll('item'))
  for (const it of rssItems) {
    const linkEl = it.querySelector('link')
    const linkFromAttr = linkEl?.getAttribute('href') ?? ''
    out.push({
      title: textOf(it, 'title'),
      link: textOf(it, 'link') || linkFromAttr,
      pubDate: textOf(it, 'pubDate') || textOf(it, 'date'),
      description: textOf(it, 'description')
    })
  }

  // Atom: <feed><entry>
  const atomEntries = Array.from(doc.querySelectorAll('entry'))
  for (const en of atomEntries) {
    // atom 用 <link href="..."/>; 也兼容 <link>http://...</link>
    const linkEl = en.querySelector('link')
    const linkFromAttr = linkEl?.getAttribute('href') ?? ''
    out.push({
      title: textOf(en, 'title'),
      link: textOf(en, 'link') || linkFromAttr,
      pubDate: textOf(en, 'published') || textOf(en, 'updated'),
      description: textOf(en, 'content') || textOf(en, 'summary')
    })
  }

  return out
}

/**
 * 单条 RssItem → RawItem (带源 id 标识)
 * - description 含 HTML, regex 去标签
 * - pubDate 不合法 → 跳过 (返回 null, 调用方 filter)
 */
function rssItemToRawItem(it: RssItem, sourceId: BlogFeed['id']): RawItem | null {
  const pubDate = new Date(it.pubDate)
  if (Number.isNaN(pubDate.getTime())) return null
  if (!it.link) return null
  const snippet = it.description
    .replace(/<!\[CDATA\[/g, '')
    .replace(/]]>/g, '')
    .replace(/<[^>]+>/g, '')
    .slice(0, 500)
  return {
    source: 'blog',
    external_id: `${sourceId}:${it.link}`,
    title: it.title || '(no title)',
    url: it.link,
    snippet: snippet || undefined,
    published_at: pubDate.toISOString(),
    meta: { blog: sourceId }
  }
}

/**
 * 拉单个 RSS, 解析成 RawItem 数组 (since + max 过滤)
 */
export async function fetchOneBlog(feed: BlogFeed, since: Date, max: number): Promise<RawItem[]> {
  const res = await fetch(feed.url, { headers: { 'User-Agent': 'ai-hub/0.1' } })
  if (!res.ok) throw new Error(`Blog ${feed.id} RSS ${res.status}`)
  const xml = await res.text()
  const items = parseGenericRSS(xml)
  const out: RawItem[] = []
  for (const it of items) {
    if (out.length >= max) break
    const ri = rssItemToRawItem(it, feed.id)
    if (!ri) continue
    const pub = new Date(ri.published_at)
    if (pub < since) continue
    out.push(ri)
  }
  return out
}

// === 5 源并行抓取 (主入口) ===

/**
 * 拉全部 5 个官方博客, 合并为单一 RawItem 数组
 * - allSettled: 单源失败不影响其他
 * - 每源 max / 5 (向上取整 +1), 防止某源完全压满
 */
export async function fetchOfficialBlogs(since: Date, maxItems = officialBlogsConfig.maxItems): Promise<RawItem[]> {
  const perSource = Math.max(1, Math.ceil(maxItems / BLOG_FEEDS.length))
  const settled = await Promise.allSettled(
    BLOG_FEEDS.map((feed) => fetchOneBlog(feed, since, perSource))
  )
  const out: RawItem[] = []
  for (let i = 0; i < settled.length; i++) {
    const r = settled[i]!
    if (r.status === 'fulfilled') {
      out.push(...r.value)
    } else {
      const feedId = BLOG_FEEDS[i]!.id
      log.warn(`blog ${feedId} fetch failed`, {
        fn: 'fetchOfficialBlogs',
        meta: { error: r.reason instanceof Error ? r.reason.message : String(r.reason) }
      })
    }
  }
  return out
}

// === Mock loader (mock 文件就是 RawItem[] 的扁平数组, 5 源混在一起) ===

async function loadMockData(): Promise<RawItem[]> {
  const res = await fetch(officialBlogsConfig.mockPath!)
  if (!res.ok) throw new Error(`blogs mock fetch ${res.status}`)
  const data = (await res.json()) as { since?: string; items: RawItem[] }
  return data.items
}

// === Source 实例 ===

export const officialBlogsSource: Source = {
  id: 'blog',
  async fetch(since: Date): Promise<RawItem[]> {
    log.info('blogs fetch start', { fn: 'fetch', meta: { since: since.toISOString() } })
    if (getDebugFlags().mocks.sources) {
      log.info('blogs mock mode', { fn: 'fetch' })
      return safeCall('M2a-blogs', 'fetchOfficialBlogs-mock', () => loadMockData(), [])
    }
    return safeCall('M2a-blogs', 'fetchOfficialBlogs', () => fetchOfficialBlogs(since), [])
  }
}
