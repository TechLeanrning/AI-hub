# 模块规格: M2a-sources-direct (直接抓取数据源)

> **模块**: M2a-sources-direct
> **依赖**: M0 (脚手架)
> **预估工期**: 0.5 天
> **关联**: PRD v1.4 §4.1 §8.1

---

## 1. 输入依赖

- **M0-bootstrap** — `createLogger`, `safeCall`
- **types/source.ts** — `Source` 接口 / `RawItem` 类型

---

## 2. 对外接口 (本模块的"宪法")

```typescript
// === src/lib/sources-hn.ts ===
export const hackerNewsSource: Source
export const hnSourceConfig: SourceConfig

// === src/lib/sources-github.ts ===
export const githubTrendingSource: Source
export const githubSourceConfig: SourceConfig

// === src/lib/sources-arxiv.ts ===
export const arxivSource: Source
export const arxivSourceConfig: SourceConfig

// === src/lib/sources-blogs.ts ===
export const officialBlogsSource: Source
export const officialBlogsConfig: SourceConfig

// === types/source.ts (M0 已建) ===
export interface Source {
  readonly id: 'hn' | 'github' | 'arxiv' | 'blog'
  fetch(since: Date): Promise<RawItem[]>
}

export interface SourceConfig {
  id: Source['id']
  interval: { hours: number }             // 抓取频率
  enabled: () => boolean                  // 从 config store 读
  maxItems: number                        // 单次最多抓多少
  mockPath?: string                       // ?mock=sources 时读取的本地 JSON 路径
}
```

---

## 3. 文件结构

```
src/lib/
├── sources-hn.ts
├── sources-github.ts
├── sources-arxiv.ts
└── sources-blogs.ts

每个文件:
- export Source 实例
- export SourceConfig
- export 单个 fetch 函数 (供测试和 mock 复用)
- 默认 1 文件,不分子目录
```

---

## 4. 关键实现细节 (各源分别)

### 4.1 sources-hn.ts (Hacker News)

**API**: `https://hn.algolia.com/api/v1/search?tags=story&query=AI&numericFilters=created_at_i>{since_ts}&hitsPerPage={max}`

```typescript
export async function fetchHackerNews(since: Date, maxItems = 30): Promise<RawItem[]> {
  const url = new URL('https://hn.algolia.com/api/v1/search')
  url.searchParams.set('tags', 'story')
  url.searchParams.set('query', 'AI OR LLM OR "AI agent" OR GPT OR Claude OR Gemini OR diffusion')
  url.searchParams.set('numericFilters', `created_at_i>${Math.floor(since.getTime() / 1000)}`)
  url.searchParams.set('hitsPerPage', String(maxItems))
  
  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'ai-hub/0.1' }
  })
  if (!res.ok) throw new Error(`HN API ${res.status}`)
  
  const data = await res.json() as { hits: HNStory[] }
  return data.hits.map(toRawItem)
}

function toRawItem(s: HNStory): RawItem {
  return {
    source: 'hn',
    external_id: s.objectID,
    title: s.title ?? '(no title)',
    url: s.url ?? `https://news.ycombinator.com/item?id=${s.objectID}`,
    snippet: s.story_text?.slice(0, 500),
    published_at: new Date(s.created_at_i * 1000).toISOString(),
    meta: { points: s.points, num_comments: s.num_comments, author: s.author }
  }
}
```

**已知坑**:
- HN 有 rate limit (实测无明确限制,但建议 1 req/3s)
- 搜索 query 太宽会拿到无关结果,太窄会漏
- 有些 story 没 `url` 字段(Ask HN),要 fallback

### 4.2 sources-github.ts (GitHub Trending)

**API**: `https://api.github.com/search/repositories?q=topic:ai+OR+topic:llm+OR+topic:agent&sort=updated&order=desc&per_page={max}`

**注意**: GitHub API 限流 60 req/h (未认证) / 5000 req/h (token),需要 `VITE_GITHUB_TOKEN` 环境变量。

```typescript
export async function fetchGitHubTrending(since: Date, maxItems = 30): Promise<RawItem[]> {
  const url = new URL('https://api.github.com/search/repositories')
  const sinceISO = since.toISOString().split('T')[0]
  url.searchParams.set('q', `topic:ai OR topic:llm OR topic:agent OR topic:mcp created:>${sinceISO}`)
  url.searchParams.set('sort', 'updated')
  url.searchParams.set('order', 'desc')
  url.searchParams.set('per_page', String(maxItems))
  
  const res = await fetch(url.toString(), {
    headers: {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'ai-hub/0.1',
      ...(import.meta.env.VITE_GITHUB_TOKEN && {
        'Authorization': `Bearer ${import.meta.env.VITE_GITHUB_TOKEN}`
      })
    }
  })
  if (!res.ok) throw new Error(`GitHub API ${res.status}`)
  
  const data = await res.json() as { items: GHRepo[] }
  return data.items.map(toRawItem)
}
```

**已知坑**:
- 60 req/h 限流 — 配置 6h 抓取 + 1h 缓存够用
- 不带 token 也能用,但限制更严
- 返回的 `description` 经常是 null,要处理

### 4.3 sources-arxiv.ts (arXiv AI 分类)

**API**: `http://export.arxiv.org/rss/cs.AI` (XML 格式,需用 DOMParser)

```typescript
export async function fetchArxiv(since: Date, maxItems = 30): Promise<RawItem[]> {
  const res = await fetch('http://export.arxiv.org/rss/cs.AI', {
    headers: { 'User-Agent': 'ai-hub/0.1' }
  })
  if (!res.ok) throw new Error(`arXiv RSS ${res.status}`)
  
  const xml = await res.text()
  return parseArxivRSS(xml, since, maxItems)
}

function parseArxivRSS(xml: string, since: Date, max: number): RawItem[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const items = Array.from(doc.querySelectorAll('item')).slice(0, max)
  return items
    .map(item => {
      const pubDate = new Date(item.querySelector('pubDate')?.textContent ?? '')
      if (pubDate < since) return null
      return {
        source: 'arxiv' as const,
        external_id: item.querySelector('link')?.textContent ?? '',
        title: item.querySelector('title')?.textContent ?? '',
        url: item.querySelector('link')?.textContent ?? '',
        snippet: item.querySelector('description')?.textContent?.replace(/<[^>]+>/g, '').slice(0, 500),
        published_at: pubDate.toISOString()
      } as RawItem
    })
    .filter((x): x is RawItem => x !== null)
}
```

**已知坑**:
- arXiv 没有真搜索 API,只有 RSS 全量拉
- XML 解析需要 DOMParser (浏览器原生,Node 需装 `xmldom`)
- title 里常含 `Title: ` 前缀,要 strip
- CORS:arXiv 不一定支持,可能要走代理

### 4.4 sources-blogs.ts (官方博客聚合)

**源列表** (固定 5 个):

| 博客 | RSS URL |
|---|---|
| OpenAI | `https://openai.com/blog/rss.xml` |
| Anthropic | `https://www.anthropic.com/news/rss.xml` |
| Google AI | `http://blog.google/technology/ai/rss/` |
| DeepMind | `https://deepmind.google/blog/rss.xml` |
| Mistral | `https://mistral.ai/news/rss/` |

**实现**: 通用 RSS 解析 + 5 个源配置

```typescript
const BLOG_FEEDS = [
  { id: 'openai', url: 'https://openai.com/blog/rss.xml' },
  { id: 'anthropic', url: 'https://www.anthropic.com/news/rss.xml' },
  // ...
]

export async function fetchOfficialBlogs(since: Date, maxItems = 30): Promise<RawItem[]> {
  const results = await Promise.allSettled(
    BLOG_FEEDS.map(feed => fetchAndParse(feed, since, maxItems / BLOG_FEEDS.length))
  )
  return results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
}
```

**已知坑**:
- 各家博客 RSS 格式微差,需要适配
- 部分博客可能下线 RSS (如 OpenAI 历史上改过),要做错误降级
- 不要一次性全拉,各源间错开 1s 防限流

### 4.5 统一的 Source 接口实现

```typescript
// 每个 source 都要实现
export const hackerNewsSource: Source = {
  id: 'hn',
  async fetch(since: Date): Promise<RawItem[]> {
    const log = createLogger('M2a-hn')
    return safeCall('M2a-hn', 'fetchHackerNews', 
      () => fetchHackerNews(since, hnSourceConfig.maxItems),
      []
    )
  }
}
```

### 4.6 Mock 支持 (?mock=sources)

```typescript
// M0 debug-url.ts 提供 ?mock=sources
// 在 sources-hn.ts 等中:
async fetch(since: Date): Promise<RawItem[]> {
  if (isMockEnabled('sources')) {
    return await loadMockData('hn-mock.json', since)
  }
  return await fetchHackerNews(since, ...)
}
```

mock JSON 放在 `tests/mocks/sources/hn-mock.json`,是 LLM 生成的固定数据。

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `sources-hn.test.ts` | 正常 fetch / HN API 失败 fallback / 数据格式转换 / mock 路径 |
| `sources-github.test.ts` | 带/不带 token / rate limit 处理 / topic 查询 |
| `sources-arxiv.test.ts` | RSS 解析 / 各种 XML 异常 / mock 路径 |
| `sources-blogs.test.ts` | 5 个源并行 / 单源失败不影响其他 / mock 路径 |

**覆盖目标**: ≥ 80%

---

## 6. 已知坑

- **CORS 跨域** arXiv / 部分博客可能 CORS 失败,生产环境需要后端代理 (v2)
- **GitHub rate limit** 没 token 60/h,带 token 5000/h,务必带
- **HN search query 调优** 太宽=无关多,太窄=漏报,需实测调
- **arXiv RSS 没法搜索** 只能全量拉后 filter,要限制 maxItems
- **RSS 解析依赖 DOMParser** Node 环境需要 `xmldom` 兜底

---

## 7. 自检清单

```
□ 4 个源文件结构与 §3 一致
□ 4 个 Source 全部实现 Source 接口
□ 单元测试覆盖所有源 (mock 真实 API 响应)
□ ?mock=sources 时从本地 JSON 读
□ ?debug=M2a 时能看到各源抓取日志
□ docs/handoff/M2a-sources-direct.md 写完
```

---

## 8. 交付物

| 类型 | 路径 |
|---|---|
| 代码 | `src/lib/sources-{hn,github,arxiv,blogs}.ts` |
| 测试 | `tests/unit/lib/sources-*.test.ts` |
| Mock 数据 | `tests/mocks/sources/*.json` |
| Handoff | `docs/handoff/M2a-sources-direct.md` |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §4.1 情报采集、§8.1 路径 A
>
> **下一步**: M2a 完成后,才能开 M2b (LLM 联网搜索) 和 M3 (parser)