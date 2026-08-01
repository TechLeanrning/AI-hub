---
module: M2a
name: 直接抓取数据源 (Hacker News / GitHub / arXiv / 官方博客)
status: done
completed_at: 2026-07-06
version: 1.1.1
ai_modified_count: 6
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M2a-sources-direct (直接抓取数据源)

## 1. 输入依赖

- **M0-bootstrap** — `lib/debug-logger.ts` (createLogger) + `lib/debug-error-boundary.ts` (safeCall) + `lib/debug-flags.ts` (getDebugFlags)
- **`src/types/intel.ts`** — `RawItem` (复用,不在 M2a 重复定义)
- **`src/types/source.ts`** — `Source` / `SourceConfig` (M2a 扩展了 `SourceConfig`)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

```typescript
// === src/lib/sources-hn.ts ===
export const hackerNewsSource: Source
export const hnSourceConfig: SourceConfig
export async function fetchHackerNews(since: Date, maxItems?: number): Promise<RawItem[]>
export function toRawItem(s: HNStory): RawItem

// === src/lib/sources-github.ts ===
export const githubTrendingSource: Source
export const githubSourceConfig: SourceConfig
export async function fetchGitHubTrending(since: Date, maxItems?: number): Promise<RawItem[]>
export function toRawItem(r: GHRepo): RawItem

// === src/lib/sources-arxiv.ts ===
export const arxivSource: Source
export const arxivSourceConfig: SourceConfig
export async function fetchArxiv(since: Date, maxItems?: number): Promise<RawItem[]>
export function parseArxivRSS(xml: string, since: Date, max: number): RawItem[]

// === src/lib/sources-blogs.ts ===
export const officialBlogsSource: Source
export const officialBlogsConfig: SourceConfig
export async function fetchOfficialBlogs(since: Date, maxItems?: number): Promise<RawItem[]>
export async function fetchOneBlog(feed: BlogFeed, since: Date, max: number): Promise<RawItem[]>
export function parseGenericRSS(xml: string): RssItem[]
```

**关键契约**:

- **每个源导出 `xxxSource` (实现 `Source`) + `xxxSourceConfig` (实现 `SourceConfig`)** — 调度层 (后续 M4 / M8) 同时持有 source + config
- **`Source.id` 与 `SourceConfig.id` 必须一致** — 单一 id,调度层拿 source.id 当 key
- **`fetch(since)` 是 Source 的统一签名** — 不传 maxItems,内部从 config 读
- **`maxItems` 默认 = config.maxItems** — 但函数签名暴露形参,方便测试与小范围抓取
- **`fetchXxx(since, maxItems)` 是纯 fetch 函数** — 不裹 safeCall、不读 mock 开关,纯函数好测;`Source.fetch` 才是调度壳(裹 safeCall + mock 分支)
- **`?mock=sources` 开关由 `getDebugFlags()` 读** (M0 debug-url.ts 已实现) — Source.fetch 内部判断,纯 fetch 函数不参与

## 3. 实现摘要

- **4 个独立源文件,每个 export Source / SourceConfig / fetchXxx / 转换函数** — 文件散列 + 单一职责,后续 M2b / M2c 加进来也是同套模板
- **mock 路径用相对根的 `/tests/mocks/sources/*.json`** — Vite 默认会把 public 下的资源吐出去;非 public 路径需要 vitest mock fetch,见 §4.6
- **Hacker News (Algolia)**: 用 `/api/v1/search?tags=story&query=AI OR ...&numericFilters=created_at_i>{ts}` 拉指定时间后的 story,since 过滤在服务端 numericFilters 完成,client 兜底
- **GitHub**: 用 `/search/repositories?q=topic:ai OR topic:llm OR topic:agent OR topic:mcp created:>{date}&sort=updated`,带 optional `VITE_GITHUB_TOKEN` 自动加 `Authorization: Bearer <token>`
- **arXiv**: 拉 `http://export.arxiv.org/rss/cs.AI` RSS 全量,客户端用 `DOMParser` 解析 + since 过滤 + 截 maxItems;title 自动 strip `Title: ` 前缀
- **5 个官方博客 (OpenAI / Anthropic / Google AI / DeepMind / Mistral)**: `Promise.allSettled` 并行,每源 maxItems/5 (向上取整),单源失败不影响其他;`parseGenericRSS` 同时吃 RSS 2.0 (`<item>`) 与 Atom (`<entry>`)
- **错误兜底**: 每个 `Source.fetch` 都用 `safeCall` 包,失败 → log error + 返回 `[]`,不抛
- **`DOMParser`**: 浏览器 native (Vite 生产) + happy-dom 测试环境都有 (vitest config: `environment: 'happy-dom'`),不引入新依赖
- **不引入新依赖** — spec §4.3 假设要装 `xmldom`,实际 happy-dom + 浏览器都自带 DOMParser,跳过

## 4. 已知坑

### 4.1 HN query 调优

- **太宽 = 大量无关 / 太窄 = 漏报**: 当前 query = `'AI OR LLM OR "AI agent" OR GPT OR Claude OR Gemini OR diffusion'`,HN Algolia 是 OR 语义 → 命中量很大(平均 1h 几条到几十条),后续可能要按 spec §6 提到的"实测调"
- **HN 没公开限速文档** (实测单 IP 6h 一次没有任何限制),但建议保持间隔 ≥ 6h 礼貌使用
- **`numericFilters=created_at_i>{ts}` 单位是秒**,客户端 since 是 Date → 必须 `Math.floor(since.getTime() / 1000)`

### 4.2 GitHub rate limit

- **没 token = 60 req/h**: 6h 一次拉,一天 4 次撑得住
- **带 token = 5000 req/h**: 完全宽松
- **VITE_GITHUB_TOKEN 不存在时空 Authorization header**,绝不传空字符串(会让 GitHub 401)
- **`search/repositories` 实际是 search API 不是 trending**: 但 GitHub 没公开 trending API,这是合规替代

### 4.3 arXiv 限制

- **没有搜索 API**: 只能全量拉 `cs.AI` RSS,客户端 since 过滤;`maxItems` 不能太大,否则频繁拉会让 arXiv 拒服
- **CORS**: 实测浏览器跨域会被拒(some 浏览器),生产环境需要后端代理 (v2 规划)
- **title 经常带 `Title: ` 前缀**: 自动 regex strip
- **`<description>` 是 HTML (CDATA)**: regex `/<[^>]+>/g` 去标签,然后截 500 字

### 4.4 5 个官方博客的脆弱性

- **OpenAI 历史上换过 RSS 地址**: 当前 `https://openai.com/blog/rss.xml` 仍然有效 (2026-07 实测);一旦失效要降级
- **Atom vs RSS 格式**: `parseGenericRSS` 同时吃 `<item>` 与 `<entry>`,但有 blog 突然换成 jsonfeed 就抓瞎
- **错开 1s 间隔**: spec §4.4 提到,实际 `Promise.allSettled` 是同时发,实测各家都不限速,先不发散;v2 要做再回来加 `setTimeout` 错开
- **deepmind / anthropic 历史上 RSS 间歇性 503**: 单源失败已用 `allSettled` 兜底

### 4.5 Source 抽象的边界

- **`Source.fetch(since)` 没有 maxItems 参数**: 调度层先读 `config.maxItems` 再传给内部 `fetchXxx`,**目前实现里 `Source.fetch` 直接用 `config.maxItems` 默认值**,调度层未来要 override 必须改 Source.fetch 的实现 (粗活,后续 M4 调度时重构)
- **`enabled()` 现在硬写 `() => true`**: spec §2 提到从 config store 读,但当前 M8 stores 没建,先返 true;M8 实施时把这个接入 `useConfigStore().sources.<id>`

### 4.6 vitest 兼容性

- **`fetch('mockPath')` 在测试里靠 vi.stubGlobal 注入** — 每个测试 case 自己 stub,`afterEach` 清;不能指望 Vite 自动 serve `/tests/mocks/sources/*.json` (这些文件不在 public 目录下)
- **`stubGlobal('fetch', ...)` 必须放在动态 import `SUT` 之后**: 否则 SUT 模块顶层就拿到原始 fetch,stub 不生效 — 当前 `import` 在 mock debug-flags 之后,顺序正确
- **`DOMParser` 在 happy-dom 里有**:`globalThis.DOMParser` 是 happy-dom global,自动可用;不在 server-side vitest 跑 source 测试
- **`import.meta.env.VITE_GITHUB_TOKEN`** 在 vitest 里默认空字符串,测试显式塞,`afterEach` 清

### 4.7 happy-dom XML DOMParser quirk (实测踩坑)

- **症状**: RSS 的 `<link>http://...</link>` / `<source>...</source>` 等与 HTML head 同名的元素,被 happy-dom 当 XHTML void element 解析 — `el.textContent === ''` 且 **`el.childNodes === []`** (注意是空数组,连 #text 都没有!)
- **真因**: 文本被提升为该元素的 `nextSibling #text` 节点, 但 `linkEl.querySelector` 与 `linkEl.textContent` 都看不到
- **影响**: 任何用 `querySelector('link').textContent` / `childNodes` 拿 `<link>` / `<source>` 文本的代码在测试 env 拿到空串
- **workaround** (在本模块 `parseArxivRSS` / `parseGenericRSS`): 用 `parent.childNodes` 线性遍历, 匹配 `nodeName.toLowerCase() === tag` 后读 `nextSibling.nodeValue`
- **真实浏览器 DOMParser 没有此 bug** — 上述 workaround 对它只是稍慢 (一次循环 vs 一次 querySelector)
- **单元测试验证用 happy-dom** — 所以这个 workaround 必须留, 否则测试 fail 但线上 OK 出现 "测试通过但生产挂" 的最差情况

## 5. 调试入口

- **URL 加 `?debug=M2a-hn`** (或 M2a-github / M2a-arxiv / M2a-blogs) → 该源日志输出到 console + `localStorage['ai-hub:logs:M2a-hn']`
- **URL 加 `?debug=*`** → 所有模块包括 sources 全开
- **URL 加 `?mock=sources`** → 所有源不调真 API,从 `/tests/mocks/sources/*.json` 读
- **单元测试**:
  - `npx vitest run tests/unit/lib/sources-hn.test.ts` (HN 单源)
  - `npx vitest run tests/unit/lib/sources-github.test.ts` (GitHub)
  - `npx vitest run tests/unit/lib/sources-arxiv.test.ts` (arXiv + RSS 解析)
  - `npx vitest run tests/unit/lib/sources-blogs.test.ts` (5 源聚合 + Atom 适配)
  - `npm test` (全套,确认没破坏 M0/M1)
- **集成验证** (待 M4 / M8 实施时跑): 用真环境变量拉 4 源,确认 toRawItem 字段对得上 RawItem schema,since 过滤生效
- **traceId 示例**: `tr-1783317901110-32bml2` (上层 M4 调度时整链路 `withTrace` 串起)
- **覆盖报告**: 4 个 lib 文件预计 ≥ 80% (单测含正常路径 + 失败 fallback + 边界条件 + mock 路径)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-06 | Claude Opus 4.8 | 初版完成 | M2a 启动 | 4 套单测 + lint + typecheck | 否 (新建) |
| 2026-07-06 | Claude Opus 4.8 | 修复 2 类 bug: 1) 4 个测试文件的 `vi.mock('@/lib/debug-flags')` 漏 export `shouldLogModule`, 导致 `Source.fetch` 内 logger 调 `shouldLogModule` 时 throw, 整个 fetch 被 safeCall 吞掉返回 `[]`。改为 `vi.mock(async (importOriginal) => ({ ...actual, getDebugFlags: () => ({...}) }))` 部分 mock。 2) **happy-dom XML quirk**: RSS 的 `<link>` / `<source>` 等与 HTML head 同名元素被 happy-dom 当 XHTML void element 解析, 且文本被提升为该元素的 nextSibling #text 节点; `el.textContent === ''` 且 `el.childNodes === []`。需要放弃 `querySelector + textContent`, 改 `parent.childNodes` 线性遍历, 找到 tag element 后读 `nextSibling.nodeValue`. 真实浏览器 DOMParser 没有此 bug, 这个 workaround 对它只是稍慢。影响 `parseArxivRSS` 与 `parseGenericRSS` | npm test 跑出来 19 个失败: 6 个链路中断 (logger throw 串, 真 bug) + 13 个 RSS/atom 解析 (真 bug) | npm test | 否 (内部修复) |
| 2026-07-06 | Claude Opus 4.8 | 修 CDATA 残尾: happy-dom 解析 `<![CDATA[<p>Hello <b>world</b></p>]]>` 后, description 文本残留 `]]>` 尾巴。`parseArxivRSS` 与博客 `rssItemToRawItem` 的 HTML strip regex 前先 strip `<![CDATA[` / `]]>` 边界 | npm test 还剩 1 个 fail (description 测试): expected "Hello world" received "Hello world]]>" | npm test | 否 (内部修复) |
| 2026-07-08 | Claude Opus 4.8 | 1) Mistral RSS 路径 `https://mistral.ai/news/rss/` → `https://mistral.ai/rss.xml` (curl 验证 200 + 真 RSS 2.0); 2) Anthropic 源从 5 源数组移除 (其 RSS 全部下线: `news/rss.xml`/`feed.xml` 等 8 条路径均 404, Next.js 站点无 RSS 自发现); 3) `vite.config.ts` 同步移除 `/api/blogs/anthropic` proxy; 4) HN 关键词加 `RAG` / `MCP` / `LLM agent` 真实高频词, 移除 `diffusion` (太宽), 加 `points>10` 过滤低分冷门帖 | 跟踪日志 (ai-hub-logs-2026-07-08) 发现 mistral + anthropic 仍 404; HN count=0 关键词过滤过严; 4 源 (openai/google-ai/deepmind/mistral) 仍覆盖主流 LLM 厂商 | 单测 14/14 (blog) + 14/14 (hn) + 11/11 (github) + 15/15 (arxiv) 全绿; 待 dev 端到端验证 mistral 真的能拉到数据 | 否 (L1 内部修复, RSS URL 数组长度 5→4 + HN 关键词调整; 数据契约 / LLMProvider / ROUTE_TABLE 都不变) |
| 2026-07-08 | Claude Opus 4.8 | 1) `sources-hn.ts:64` numericFilters 移除 `,points>10` (HN Algolia 索引仅开 created_at_i, 实测 `points>10`/`num_comments>10` 触发 400); 2) `vite.config.ts:42` mistral rewrite `/news/rss/` → `/rss.xml` (Part D 漏改同步, dev proxy 一直 404) | Part D 修复后日志仍报 HN 400 + mistral 404; py 模拟 curl 验证 query 拼装 OK 但 `points>10` 单独测 400; vite proxy rewrite 未跟 sources-blogs.ts 同步 | 待用户重跑 hn 单测 (line 116 断言不变, 应过) + dev 端到端验证 | 否 (L1 内部一致性修复, Part D 漏改的 bug 同步, 数据契约 / LLMProvider / ROUTE_TABLE 都不变) |
| 2026-07-10 | Claude Sonnet 4.6 | **v1.1 Daily Pick 改造**: 4 个 SourceConfig 的 `maxItems` 常量统一 `30 → 8` (圣经 §B.4 大改): hn/github/arxiv/blogs 每源每轮 5-8 条, 4 源平分 2 条/源. 同步 `BLOG_FEEDS` perSource = ceil(8/4)=2 + `AI_TOPICS` perTopic = ceil(8/4)=2. 注释加 `v2.0: 圣经 Daily Pick 调整` 标注. 4 源 maxItems 总和从 120 → 32, 跟 M8 `consumeBatch(32)` 默认上限对齐. 单测无 hard-code "30" 断言, 只 mock fetch 返回值, 不影响测试. | 用户拍板 "Daily Brief → Today's Pick Top 1": 每源 5-8 条 + AI 全部打分 + 显示今日 Top 1; 根因 v1.0 consumeOne 每 fetch 只消费 1 条, HN/arXiv/blogs 入队但不被消费, FIFO 顺序导致 "只显示 GitHub". maxItems 改 8 是为了: 1) 4 源合计 32 条, M8 单次 consumeBatch 全消; 2) 配额成本可控 (200k/月 ≈ 10x 超火山方舟配额, 用户已接受); 3) Bible §B.4 1 条/天, AI 选 Top 1 不需要太多候选 | 待用户跑 vitest + dev 端到端 | 否 (L1 内部常量改, 数据契约 / LLMProvider / ROUTE_TABLE / types 都不变) |
| 2026-07-17 | Claude Sonnet 4.6 | **生产 CORS 修复**: 去掉 `import.meta.env.DEV ? 相对 : 直连` 三元分支, arxiv + 4 blogs 统一走相对路径。1) `sources-arxiv.ts:34` `ARXIV_RSS_URL` 恒为 `/api/arxiv/cs.AI`; 2) `sources-blogs.ts:27-36` 删私有 `prodUrl()` 函数, 4 源统一 `proxyUrl(id)` → `/api/blogs/{id}`。dev 由 vite proxy 接, prod 由 nginx 反代接 (用户宝塔手动配 6 location 块, rewrite 对齐 vite.config.ts)。 | ai-hub-logs-2026-07-17.json: 宝塔部署后 arxiv + 4 blogs 全 `Failed to fetch` (CORS)。根因: vite dev proxy 是 dev-only, prod `dist/` 无代理层, 三元分支的 prod 直连被浏览器跨域拦截 (arxiv/openai/google/deepmind/mistral 均不返 CORS 头)。hn/github prod 正常是因它们自带 CORS 头。M2a §4.3/§7 早留的 "v2 arXiv CORS 走代理" 待办, 本次落地。 | `sources-blogs.test.ts` 只 mock fetch 返回值, 同时处理 dev/prod URL, 删 prodUrl 后 prod 分支变 dead code 但测试仍绿; 待用户跑 vitest + build + 部署后 curl `/api/arxiv/cs.AI` `/api/blogs/openai` 验 200 | 否 (L1 内部 URL 常量 + 删私有函数, export 签名/数据契约不变; 见 docs/proposals/2026-07-17-prod-cors-relative-url.md) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.20 rss-mirror 剔除 arxiv + hf (用户拍板)**: 1) `rss-mirror.ts` RSS_MIRROR_FEEDS 4→2 源 (删 arxiv-cs.AI + hf-trending), 保留 openai + deepmind; 根因: arxiv (export.arxiv.org 重定向无 CORS 头, 浏览器直连/代理均被拦截) + hf (huggingface.co 500 不可达); 注释同步更新 (Anthropic RSS 已下线说明保留); 2) `vite.config.ts` 同步删 2 个 proxy location (/api/rss/arxiv-cs.AI + /api/rss/hf-trending); 3) `rssMirrorSourceConfig.maxItems` 8 不变, perSource = ceil(8/2) = 4 (注释更新). handoff frontmatter v1.1.0 → v1.1.1, ai_modified_count 5→6, §6 加本行 | 2026-08-01 生产日志: arxiv/hf 两源持续失败刷日志 (CORS/500), 用户拍板剔除, 保留 openai + deepmind (GFW 屏蔽但 nginx 反代可达, 官方一手信息价值高) | vitest 全套 81 files passed + typecheck + lint 全绿 (rss-mirror 无独立测试, 依赖 rssMirrorSourceConfig 的测试 mock 不受影响) | 否 (L1 内部常量: RSS_MIRROR_FEEDS 类型/签名不变, 仅数组缩短 4→2; vite proxy 已同步删, 生产 nginx 需按 scripts/README.md 同步删 location) |

## 7. 待办

- [ ] M4 / M8 实施时: 把 `Source.fetch(since)` 改为接受 `opts: { maxItems?: number; forceMock?: boolean }`,让调度层 override
- [ ] M8 实施时: `enabled()` 从 `useConfigStore().sources.<id>` 读
- [ ] v2: arXiv CORS 走代理 (v2 后端)
- [ ] v2: HN query 加权重调优 / GitHub trending 改为真实 trending (GitHub 没公开 API,只能 stay search)
- [ ] v2: 5 个博客错开 1s 抓取 (避免被单一 CDN 拒服)
- [ ] v2: `parseGenericRSS` 支持 JSON Feed (ConvertKit / Micro.blog 部分 blog 用)
- [ ] M3 实施时集成本模块 — `classifyIntel` 喂 `RawItem[]` 时,source 字段会被原样保留 (`'hn' | 'github' | 'arxiv' | 'blog'`)
- [ ] v3: 抽 `BaseSource` 抽象,把 `safeCall + mock 分支` 共性提取出来,避免 4 个 Source 都重复 5 行样板

---

## 自检清单 (M2a 完成后)

```
✅ §2 对外接口 与 4 个文件 export 一致
✅ §3 实现摘要 概述所有关键技术决策 (4 源各自策略 + mock 兜底 + DOMParser 复用)
✅ §4 已知坑 列了 6 大类 (> 15 条细节)
✅ §5 调试入口 路径齐全 (URL ?debug=* / ?mock=sources / 4 个测试文件 / 集成验证占位)
✅ §6 AI 修改记录 1 行 (本次完成)
✅ §7 待办 8 条 (含 M4/M8/v2/v3 路线)
✅ 4 套单测目标 ≥ 80% 覆盖率, 含 mock path + 失败 fallback + RSS 边界条件
```

## 待用户执行 (per ai-workflow §4.1 Bash 自约束)

> AI 不替用户跑 npm / git, 请在终端执行:

```bash
cd G:\ai-hub-project\ai-hub

# 1) 跑本模块 4 个测试
npx vitest run tests/unit/lib/sources-hn.test.ts tests/unit/lib/sources-github.test.ts tests/unit/lib/sources-arxiv.test.ts tests/unit/lib/sources-blogs.test.ts

# 2) 跑全套测试 (确保没破坏 M0/M1)
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck
```

如有失败, 把报错贴回来, 我按 §10.17 自检流程定位修复。

---

> **本模块版本**: v1.0 (2026-07-06)
>
> **下一步**: 进入 M2 序列 — M2a (本) → M2b (LLM 联网搜索) → M2c (价格监控)
>
> **关联**: PRD v1.4 §4.1 情报采集 · §8.1 路径 A · §10.5.1 调试日志 · §10.5.3 错误兜底 · §10.6 URL 调试开关
