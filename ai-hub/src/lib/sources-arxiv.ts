// src/lib/sources-arxiv.ts
// M2a-sources-direct: arXiv (cs.AI RSS) 数据源
// PRD v1.4 §4.1 §8.1; module-specs/M2a §4.3
//
// 设计要点:
// - arXiv 没有搜索 API, 只有 RSS 全量拉 → 拉回来客户端 filter since
// - DOMParser 在浏览器 (native) 与 happy-dom 测试环境 (vitest env=happy-dom) 都可用
// - title 中 "Title: " 前缀去掉 (arXiv RSS 的特性)
// - CORS 可能在生产环境失败 (spec §6 已知坑), v2 走后端代理
// - ?mock=sources 走 tests/mocks/sources/arxiv-mock.json

import type { RawItem } from '@/types/intel'
import type { Source, SourceConfig } from '@/types/source'
import { createLogger } from './debug-logger'
import { safeCall } from './debug-error-boundary'
import { getDebugFlags } from './debug-flags'

const log = createLogger('M2a-arxiv')

// === 对外配置 ===

export const arxivSourceConfig: SourceConfig = {
  id: 'arxiv',
  interval: { hours: 12 }, // cs.AI 一天量多, 12h 一次够
  enabled: () => true,
  maxItems: 8, // v1.1 改: 30 → 8 (圣经 §B.4 Daily Pick: 4 源平分)
  mockPath: '/tests/mocks/sources/arxiv-mock.json'
}

// === 纯 fetch 函数 ===

// v1.4: 直连 export.arxiv.org 受浏览器 CORS 阻止, 改走相对路径 /api/arxiv
// dev 由 vite proxy 接, prod 由 nginx 反代接 (见 docs/proposals/2026-07-17-prod-cors-relative-url.md)
// 两处 rewrite 必须对齐: vite.config.ts /api/arxiv -> /rss ; nginx /api/arxiv/ -> /rss/
const ARXIV_RSS_URL = '/api/arxiv/cs.AI'

/**
 * 拉 arXiv RSS 全量, 返回 RawItem 数组 (按 since 过滤 + maxItems 截断)
 */
export async function fetchArxiv(since: Date, maxItems = arxivSourceConfig.maxItems): Promise<RawItem[]> {
  const res = await fetch(ARXIV_RSS_URL, {
    headers: { 'User-Agent': 'ai-hub/0.1' }
  })
  if (!res.ok) throw new Error(`arXiv RSS ${res.status}`)

  const xml = await res.text()
  return parseArxivRSS(xml, since, maxItems)
}

/**
 * 把 arXiv RSS XML 解析为 RawItem[]
 * - title 含 "Title: " 前缀时 strip
 * - description 含 HTML 标签, 用 regex 去
 * - pubDate 早于 since 的项直接跳过 (返回 null), 之后 filter 掉
 * - external_id 用 link (arXiv 的 abs/1234.56789 链接)
 *
 * 实现细节 (happy-dom quirk): 见 sources-blogs.ts parseGenericRSS 顶部注释
 */
export function parseArxivRSS(xml: string, since: Date, max: number): RawItem[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const items = Array.from(doc.querySelectorAll('item')).slice(0, max)

  const textOf = (parent: Element | null, tag: string): string => {
    if (!parent) return ''
    const lower = tag.toLowerCase()
    for (let i = 0; i < parent.childNodes.length; i++) {
      const n = parent.childNodes[i]!
      if (n.nodeType !== 1) continue
      const nm = (n.nodeName || '').toLowerCase()
      if (nm !== lower) continue
      if (n.textContent && n.textContent.trim()) return n.textContent.trim()
      const next = n.nextSibling
      if (next && (next.nodeType === 3 || next.nodeType === 4)) {
        return (next.nodeValue ?? '').trim()
      }
    }
    return ''
  }

  const out: RawItem[] = []
  for (const item of items) {
    const rawTitle = textOf(item, 'title')
    const title = rawTitle.replace(/^Title:\s*/i, '').trim()
    const link = textOf(item, 'link')
    const rawDesc = textOf(item, 'description')
    // 去 HTML 标签 + CDATA 边界 (happy-dom 有时会保留 `]]>` 残尾)
    const snippet = rawDesc
      .replace(/<!\[CDATA\[/g, '')
      .replace(/]]>/g, '')
      .replace(/<[^>]+>/g, '')
      .slice(0, 500)
    const pubDateText = textOf(item, 'pubDate')
    const pubDate = new Date(pubDateText)
    if (Number.isNaN(pubDate.getTime())) continue // 坏数据跳过, 不污染
    if (pubDate < since) continue
    if (!link) continue

    out.push({
      source: 'arxiv',
      external_id: link,
      title: title || '(no title)',
      url: link,
      snippet: snippet || undefined,
      published_at: pubDate.toISOString()
    })
  }
  return out
}

// === Mock loader ===

async function loadMockData(): Promise<RawItem[]> {
  const res = await fetch(arxivSourceConfig.mockPath!)
  if (!res.ok) throw new Error(`arXiv mock fetch ${res.status}`)
  const data = (await res.json()) as { since: string; items: RawItem[] }
  // mock 文件可以直接存 RawItem[], 不走 XML
  return data.items
}

// === Source 实例 ===

export const arxivSource: Source = {
  id: 'arxiv',
  async fetch(since: Date): Promise<RawItem[]> {
    log.info('arxiv fetch start', { fn: 'fetch', meta: { since: since.toISOString() } })
    if (getDebugFlags().mocks.sources) {
      log.info('arxiv mock mode', { fn: 'fetch' })
      return safeCall('M2a-arxiv', 'fetchArxiv-mock', () => loadMockData(), [])
    }
    return safeCall('M2a-arxiv', 'fetchArxiv', () => fetchArxiv(since), [])
  }
}
