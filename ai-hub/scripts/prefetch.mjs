/* global process */
// scripts/prefetch.mjs
// v1.1.17 (2026-08-01): 服务端预抓取脚本 — 宝塔"计划任务"每天 03:00 执行
// v1.1.43 (2026-08-02): 扩展到周报 — 复用 events 生成 weekly.json (省浏览器端周报 LLM 配额)
//
// 设计 (用户拍板: 不新建服务, 基于当前 web 项目 + 宝塔计划任务):
// - 42807 服务 (静态托管 dist) 完全不动; 本脚本独立跑, 输出 events.json + weekly.json 到 dist 静态目录
// - 前端打开页面 fetch /prefetch/events.json → upsertEventsBySignature 合并进 IndexedDB
// - 前端打开 /weekly fetch /prefetch/weekly.json → 写 meta store (省浏览器端周报 LLM 配额)
// - 无浏览器依赖: 定时由宝塔计划任务 (cron) 保证
//
// 流水线 (与前端 v2 事件流同语义, prompt 同步源见下):
//   采集 (github/博查/blogs RSS/tavily, 单源失败不阻塞; v1.1.25 删除豆包搜索腿)
//   → entity_extract (deepseek-v4-flash, 同步 src/lib/event-cluster.ts ENTITY_EXTRACT_PROMPT)
//   → signature 聚类 (canonicalizeTitle + computeSignature, 复刻 event-cluster.ts; 无 embedding 兜底)
//   → event_rank (deepseek-v4-flash, 同步 src/lib/event-ranker.ts EVENT_RANK_PROMPT + sanitize)
//   → final_score (impact*0.7 + 源权重*0.3) → 写 { generated_at, events } 到 OUTPUT_DIR
//   → 周报 (v1.1.43): 本周 Top 5 events → deepseek 生成 800-1500 字 markdown → weekly.json (无 events 跳过)
//
// 运行: node scripts/prefetch.mjs   (需 DEEPSEEK_API_KEY 等, 自动读项目根 .env; v1.1.25: 火山方舟 → DeepSeek)
// 输出: dist/prefetch/events.json + dist/prefetch/weekly.json   (OUTPUT_DIR 可 env 覆盖)

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// === env 读取 (读项目根 .env, 支持 VITE_ 前缀) ===

function loadEnv() {
  const env = { ...process.env }
  try {
    const raw = readFileSync(join(ROOT, '.env'), 'utf8')
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)
      if (!m) continue
      const key = m[1]
      const value = m[2].replace(/^["']|["']$/g, '')
      if (env[key] === undefined) env[key] = value
    }
  } catch {
    // .env 不存在 → 只用进程 env
  }
  return env
}

// === 常量 (与前端同步) ===

// v1.1.25 (2026-08-01, proposal 2026-08-01-deepseek-migration.md): 火山方舟 → DeepSeek
// - chat 走 DeepSeek Chat Completions (服务端无 CORS 问题, json_object 与批量 JSON prompt 兼容;
//   服务端预抓取是纯批量 JSON 流水线, 不需要 Responses API 的 web_search/agentic 能力)
// - 搜索: 删除豆包搜索腿, llm-search 采集源由博查 (bochaSearch) 承担
// - key: .env 的 DEEPSEEK_API_KEY (或 VITE_DEEPSEEK_API_KEY)
// v1.1.47 (2026-08-09): baseUrl/model 支持 env 覆盖, 默认切中转站 + 0731 模型
//   - baseUrl: DEEPSEEK_BASE_URL || VITE_DEEPSEEK_BASE_URL || https://tokenrhythm.studio/v1
//     (与前端 DEEPSEEK_DEFAULTS 同步; 之前写死官方 api.deepseek.com → 用户换中转站 key 后每天凌晨 401)
//   - model: DEEPSEEK_MODEL || VITE_DEEPSEEK_MODEL || deepseek-v4-flash-0731
const DEEPSEEK_DEFAULT_BASE_URL = 'https://tokenrhythm.studio/v1'
const DEEPSEEK_DEFAULT_MODEL = 'deepseek-v4-flash-0731'

/** 解析 DeepSeek base URL (去尾斜杠, 支持 env 覆盖) */
function deepseekBaseUrl(env) {
  return (env.DEEPSEEK_BASE_URL || env.VITE_DEEPSEEK_BASE_URL || DEEPSEEK_DEFAULT_BASE_URL).replace(/\/+$/, '')
}

/** 解析 DeepSeek 模型 (支持 env 覆盖) */
function deepseekModel(env) {
  return env.DEEPSEEK_MODEL || env.VITE_DEEPSEEK_MODEL || DEEPSEEK_DEFAULT_MODEL
}

// 同步源: src/lib/event-cluster.ts ENTITY_EXTRACT_PROMPT
const ENTITY_EXTRACT_PROMPT = `你是 AI 行业情报实体抽取器。从给定的 AI 新闻中抽取关键实体 + 生成精炼事件标题。

返回 JSON 数组, 每条对应输入的一条新闻, 格式:
[
  {
    "id": "输入的 id",
    "title": "精炼事件标题 (≤20字, 去掉厂商前缀, e.g. 'GPT-5 发布' 而非 'OpenAI 发布 GPT-5')",
    "entities": {
      "model": "模型名 (e.g. 'GPT-5', 'Claude Opus 5') | null",
      "vendor": "厂商 (e.g. 'openai', 'anthropic', 'deepseek') | null",
      "action": "release | announce | update | price_drop | price_raise | paper | funding | hire | other",
      "date": "ISO 8601 事件日期 | null",
      "version": "版本号 (e.g. '5.0') | null",
      "benchmark": ["基准结果 (e.g. 'SWE-bench 78%')"]
    }
  }
]

规则:
- id 必须与输入一一对应, 不可省略
- title 去掉厂商名 (用 entities.vendor 标识厂商, 不在 title 重复)
- 无法抽取的字段填 null
- 只返回 JSON, 不要 markdown 包裹`

// 同步源: src/lib/event-ranker.ts EVENT_RANK_PROMPT
const EVENT_RANK_PROMPT = `你是 AI 行业情报评估器。评估事件的影响力 + 推荐动作。

返回 JSON 数组, 每条对应输入的一个事件, 格式:
[
  {
    "id": "输入的 id",
    "category": "L0 | L1 | L2 | L3 | L4",
    "impact": { "model": 1-10, "tool": 1-10, "cost": 1-10, "ecosystem": 1-10 },
    "why_it_matters": "100-200 字中文, 为什么重要",
    "recommendation": "act_now | monitor | ignore | wait_for_more_info",
    "impact_level": 1-5,
    "action_items": ["3-5 条具体行动建议"],
    "risks": ["1-3 条主要风险"],
    "timeframe": "today | this_week | this_month | watch"
  }
]

category 定义: L0 行业里程碑 / L1 重要更新 / L2 常规动态 / L3 周边信息 / L4 噪音
impact 维度 (1-10, 10=最强): model 模型能力 / tool 工具Agent生态 / cost 成本 / ecosystem 生态
recommendation: act_now 立即行动 / monitor 持续关注 / ignore 可忽略 / wait_for_more_info 待更多信息
action_items 规则 (圣经 §E.5): 具体可执行, 禁止"保持关注"空话, 至少 1 条今天/本周可做, 无法给出时省略
risks: 1-3 条主要风险, 无法给出时省略
impact_level: 1-5 (5=时代级 4=战略级 3=重要 2=一般 1=边缘)

规则:
- id 必须与输入一一对应, 不可省略
- why_it_matters 100-200 字, 基于事件 summary + entities, 不要编造
- impact_level / action_items / risks 都是可选字段, 无法判断时省略
- 只返回 JSON, 不要 markdown 包裹`

// 同步源: src/lib/event-cluster.ts VENDOR_NAMES + canonicalizeTitle + computeSignature
const VENDOR_NAMES = [
  'openai', 'anthropic', 'deepmind', 'deepseek', 'google', 'meta', 'mistral',
  'qwen', 'alibaba', 'baidu', 'tencent', 'huawei', 'iflytek', 'minimax',
  'moonshot', 'kimi', 'zhipu', 'bytedance', 'doubao'
]

function canonicalizeTitle(title) {
  let s = String(title).toLowerCase()
  for (const v of VENDOR_NAMES) s = s.replace(new RegExp(`\\b${v}\\b`, 'g'), '')
  s = s.replace(/[^\p{L}\p{N}\s]/gu, ' ')
  return s.replace(/\s+/g, ' ').trim()
}

function computeSignature(canonicalTitle, entities, publishedAt) {
  const month = (publishedAt || '').slice(0, 7)
  const model = (entities?.model ?? '').toLowerCase().replace(/\s+/g, '')
  const vendor = (entities?.vendor ?? '').toLowerCase()
  const action = entities?.action ?? ''
  const titleKey = canonicalTitle ? canonicalTitle.replace(/\s+/g, '').slice(0, 24) : ''
  return `evt:${model}|${vendor}|${action}|${month}|${titleKey}`
}

// === HTTP helpers (Node 22 内置 fetch) ===

async function fetchWithTimeout(url, opts = {}, timeoutMs = 90000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...opts, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function parseJSONStrict(raw, fallback) {
  if (!raw) return fallback
  try { return JSON.parse(raw) } catch { /* fallthrough */ }
  const stripped = String(raw).replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim()
  try { return JSON.parse(stripped) } catch { return fallback }
}

// === DeepSeek LLM 调用 (v1.1.25: 替代 ark chat, json_object 批量输出) ===

async function deepseekChat(env, system, userContent, opts = {}) {
  const body = {
    model: opts.model || deepseekModel(env),
    messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
    max_tokens: opts.maxTokens ?? 60000,  // v1.1.26: 4000→60000 (保留 thinking, 上限加一个量级)
    temperature: opts.temperature ?? 0.3
  }
  // v1.1.43: 周报是 markdown 长文本, 不强制 json_object (jsonMode: false); JSON 任务保持默认
  // 保留 thinking: 不传 reasoning / 不关 thinking (与前端 generateWeekly 语义一致)
  if (opts.jsonMode !== false) body.response_format = { type: 'json_object' }
  const res = await fetchWithTimeout(`${deepseekBaseUrl(env)}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.DEEPSEEK_API_KEY || env.VITE_DEEPSEEK_API_KEY}`
    },
    body: JSON.stringify(body)
  }, opts.timeoutMs ?? 90000)
  if (!res.ok) throw new Error(`deepseek chat ${res.status}`)
  const data = await res.json()
  const content = data?.choices?.[0]?.message?.content ?? ''
  return content
}

// v1.1.19: 博查直连 (国内 AI 搜索, 服务端无 CORS 问题) — 返回真实 URL + summary 长文
async function bochaSearch(env, query, count = 8) {
  const key = env.BOCHA_API_KEY || env.VITE_BOCHA_API_KEY
  if (!key) throw new Error('bocha key missing')
  const res = await fetchWithTimeout('https://api.bochaai.com/v1/web-search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`
    },
    body: JSON.stringify({ query, count, summary: true })
  }, 60000)
  if (!res.ok) throw new Error(`bocha ${res.status}`)
  const body = await res.json()
  // 实测响应: { code: 200, data: { webPages: { value: [...] } } } — 注意 data 包层
  return (body?.data?.webPages?.value ?? [])
    .map((r) => ({
      title: r.name ?? '',
      url: r.url ?? '',
      snippet: r.summary ?? r.snippet ?? ''
    }))
    .filter((r) => r.title && r.url)
}

// === 采集 (单源失败不阻塞) ===

// 每源最大条数 (与前端 SourceConfig.maxItems 对齐: v2 5 源 ≈ 32 条/轮, 控制 LLM 配额)
const LIMIT_PER_SOURCE = 8

async function fetchGithub(env) {
  const res = await fetchWithTimeout(
    'https://api.github.com/search/repositories?q=topic:ai&sort=updated&order=desc&per_page=10',
    { headers: env.GITHUB_TOKEN || env.VITE_GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN || env.VITE_GITHUB_TOKEN}` } : {} },
    30000
  )
  if (!res.ok) throw new Error(`github ${res.status}`)
  const data = await res.json()
  const now = new Date().toISOString()
  return (data.items ?? []).slice(0, LIMIT_PER_SOURCE).map((r) => ({
    source: 'github',
    external_id: `github:${r.id}`,
    title: r.full_name,
    url: r.html_url,
    snippet: `${r.description ?? ''} (${r.stargazers_count} stars)`,
    published_at: r.updated_at ?? now,
    meta: { source_type: 'repo', vendor: (r.owner?.login ?? '').toLowerCase() }
  }))
}

function parseRSS(xml, source) {
  const now = new Date().toISOString()
  const items = []
  // <item>...</item> (RSS 2.0) 或 <entry>...</entry> (Atom)
  for (const tag of ['item', 'entry']) {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'g')
    let m
    while ((m = re.exec(xml)) !== null) {
      const block = m[1]
      const pick = (t) => {
        const mm = block.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)<\\/${t}>`))
        return mm ? mm[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').trim() : ''
      }
      const title = pick('title')
      const link = (block.match(/<link[^>]*href="([^"]+)"/) || [])[1] ?? pick('link')
      const pub = pick('pubDate') || pick('published') || pick('updated')
      if (!title || !link) continue
      items.push({
        source,
        external_id: `${source}:${encodeURIComponent(link).slice(0, 64)}`,
        title,
        url: link,
        snippet: pick('description') || pick('summary'),
        published_at: pub ? new Date(pub).toISOString() : now,
        meta: { source_type: source === 'arxiv' ? 'paper' : source === 'rss-mirror' ? 'official' : 'media' }
      })
    }
  }
  return items
}

const BLOG_FEEDS = [
  { id: 'leiphone', url: 'https://www.leiphone.com/feed/', type: 'media' },
  { id: 'oschina', url: 'https://www.oschina.net/news/rss', type: 'media' },
  { id: '36kr', url: 'https://36kr.com/feed', type: 'media' }
]

// v1.1.17 修订 (用户 2026-08-01): arxiv/hf 服务端访问不稳定, 从预抓取源剔除
// 保留稳定源: github / 豆包搜索 / 国内 blogs / tavily (openai/deepmind GFW 屏蔽本就不可达)

async function fetchRSS(url) {
  const res = await fetchWithTimeout(url, {}, 30000)
  if (!res.ok) throw new Error(`rss ${res.status}`)
  return await res.text()
}

async function fetchTavily(env) {
  const key = env.TAVILY_API_KEY || env.VITE_TAVILY_API_KEY
  if (!key) throw new Error('tavily key missing')
  const res = await fetchWithTimeout('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: key, query: 'AI 行业最新动态 大模型 发布 融资', max_results: 5 })
  }, 60000)
  if (!res.ok) throw new Error(`tavily ${res.status}`)
  const data = await res.json()
  const now = new Date().toISOString()
  return (data.results ?? []).map((r) => ({
    source: 'tavily',
    external_id: `tavily:${encodeURIComponent(r.url).slice(0, 64)}`,
    title: r.title ?? '',
    url: r.url ?? '',
    snippet: r.content ?? '',
    published_at: now,
    meta: { source_type: 'media', dynamic_score: r.score }
  })).filter((r) => r.title && r.url)
}

async function collect(env) {
  const tasks = {
    github: () => fetchGithub(env),
    // v1.1.25: 删除豆包搜索腿 (火山全量迁移), llm-search 采集由 bocha 承担
    // v1.1.19: 博查源 (国内 AI 搜索, 真实 URL + summary) — 服务端直连, 失败降级
    bocha: async () => {
      const rows = await bochaSearch(env, '2026年 AI 大模型 最新发布 融资 政策 动态')
      const now = new Date().toISOString()
      return rows.slice(0, LIMIT_PER_SOURCE).map((r) => ({
        source: 'bocha',
        external_id: `bocha:${encodeURIComponent(r.url).slice(0, 64)}`,
        title: r.title,
        url: r.url,
        snippet: r.snippet,
        published_at: now,
        meta: { source_type: 'media' }
      }))
    },
    blogs: async () => {
      const out = []
      for (const feed of BLOG_FEEDS) {
        try { out.push(...parseRSS(await fetchRSS(feed.url), 'blog').slice(0, LIMIT_PER_SOURCE)) } catch (e) { console.warn(`[prefetch] blogs ${feed.id} failed: ${e.message}`) }
      }
      return out
    },
    tavily: () => fetchTavily(env)
  }

  const all = []
  const stats = {}
  for (const [name, fn] of Object.entries(tasks)) {
    try {
      const rows = await fn()
      all.push(...rows)
      stats[name] = rows.length
    } catch (e) {
      stats[name] = 0
      console.warn(`[prefetch] source ${name} failed: ${e.message}`)
    }
  }
  return { all, stats }
}

// === 聚类 (复刻 event-cluster.ts, 无 embedding 兜底) ===

function dedupeByUrl(rows) {
  const seen = new Set()
  return rows.filter((r) => {
    try {
      const u = new URL(r.url)
      const key = `${u.host}${u.pathname}`.toLowerCase().replace(/\/$/, '')
      if (seen.has(key)) return false
      seen.add(key)
      return true
    } catch {
      const key = r.url.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }
  })
}

async function entityExtract(env, rows) {
  const out = new Map()
  const BATCH = 10
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    const input = batch.map((r, j) => ({
      id: `r-${i + j}`,
      title: r.title,
      snippet: r.snippet ?? ''
    }))
    let results = []
    try {
      const raw = await deepseekChat(env, ENTITY_EXTRACT_PROMPT, JSON.stringify(input))
      results = parseJSONStrict(raw, [])
    } catch (e) {
      console.warn(`[prefetch] entity_extract batch ${i} failed: ${e.message}`)
    }
    for (const res of results) {
      if (res && typeof res.id === 'string') out.set(res.id, res)
    }
  }
  return out
}

async function cluster(env, rows) {
  const deduped = dedupeByUrl(rows)
  const extracted = await entityExtract(env, deduped)

  const withSig = deduped.map((raw, i) => {
    const ext = extracted.get(`r-${i}`)
    const entities = ext?.entities && typeof ext.entities === 'object' ? ext.entities : {}
    const canonicalTitle = canonicalizeTitle(ext?.title || raw.title)
    return {
      raw,
      entities,
      canonicalTitle,
      signature: computeSignature(canonicalTitle, entities, raw.published_at),
      index: i
    }
  })

  // signature 分组 → 多源晋升
  const groups = new Map()
  for (const w of withSig) {
    if (!groups.has(w.signature)) groups.set(w.signature, [])
    groups.get(w.signature).push(w)
  }

  const candidates = []
  for (const [signature, group] of groups) {
    // v1.1.22: 晋升门槛与前端 event-cluster 同步 — 纯 media/social/aggregator/repo ≥3 源,
    // 含官方/论文 (official/paper) ≥2 源 (营销号/通稿常 2 源互转, 2 源不足证伪)
    const types = new Set(group.map((w) => w.raw.meta?.source_type))
    const hasHighTrust = [...types].some((t) => t === 'official' || t === 'paper')
    if (hasHighTrust ? group.length < 2 : group.length < 3) continue // 单源 / 低信任 2 源不晋升
    const first = group[0]
    const sources = group.map((w) => ({
      raw: w.raw,
      weight: typeof w.raw.meta?.source_weight === 'number' ? w.raw.meta.source_weight : 5,
      snippet: w.raw.snippet ?? ''
    }))
    // 官方/论文源类型加权 (简化版 source-weights)
    const typeBonus = { official: 0.2, paper: 0.1, repo: 0, media: 0 }
    let confidence = Math.min(0.95, 0.5 + group.length * 0.15)
    if ([...types].some((t) => typeBonus[t])) confidence = Math.min(0.98, confidence + 0.1)

    candidates.push({
      id: `evt-${Date.now().toString(36)}-${candidates.length}`,
      signature,
      title: first.raw.title.slice(0, 60),
      summary: first.raw.snippet?.slice(0, 200) ?? first.raw.title,
      sources,
      entities: first.entities,
      embedding: [],
      first_seen: new Date().toISOString(),
      last_updated: new Date().toISOString(),
      source_count: group.length,
      source_types: [...types],
      confidence
    })
  }
  return candidates
}

// === 评估 (复刻 event-ranker.ts + sanitize) ===

function sanitizeImpactLevel(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  if (v < 1 || v > 5) return undefined
  return Math.round(v)
}
function sanitizeStringArray(v) {
  if (!Array.isArray(v)) return undefined
  const cleaned = v.filter((x) => typeof x === 'string').map((x) => x.trim()).filter((x) => x.length > 0)
  return cleaned.length > 0 ? cleaned : undefined
}
const VALID_RECOMMENDATIONS = ['act_now', 'monitor', 'ignore', 'wait_for_more_info']
const VALID_TIMEFRAMES = ['today', 'this_week', 'this_month', 'watch']

async function rank(env, candidates) {
  if (candidates.length === 0) return []
  const ranked = new Map()
  const BATCH = 10
  for (let i = 0; i < candidates.length; i += BATCH) {
    const batch = candidates.slice(i, i + BATCH)
    const input = batch.map((c, j) => ({
      id: `evt-${i + j}`,
      title: c.title,
      summary: c.summary,
      entities: c.entities,
      source_count: c.source_count,
      source_types: c.source_types,
      confidence: c.confidence
    }))
    let results = []
    try {
      const raw = await deepseekChat(env, EVENT_RANK_PROMPT, JSON.stringify(input))
      results = parseJSONStrict(raw, [])
    } catch (e) {
      console.warn(`[prefetch] event_rank batch ${i} failed: ${e.message}`)
    }
    for (const r of results) {
      if (r && typeof r.id === 'string') ranked.set(r.id, r)
    }
  }

  const now = new Date().toISOString()
  const events = []
  candidates.forEach((c, i) => {
    const rankInfo = ranked.get(`evt-${i}`)
    const impact = rankInfo?.impact && typeof rankInfo.impact === 'object'
      ? { model: Number(rankInfo.impact.model) || 5, tool: Number(rankInfo.impact.tool) || 5, cost: Number(rankInfo.impact.cost) || 5, ecosystem: Number(rankInfo.impact.ecosystem) || 5 }
      : { model: 5, tool: 5, cost: 5, ecosystem: 5 }
    const impactScore = 0.4 * impact.model + 0.3 * impact.tool + 0.2 * impact.cost + 0.1 * impact.ecosystem
    const sourceWeightAvg = c.sources.length
      ? c.sources.reduce((s, x) => s + x.weight, 0) / c.sources.length
      : 5

    const evt = {
      ...c,
      category: ['L0', 'L1', 'L2', 'L3', 'L4'].includes(rankInfo?.category) ? rankInfo.category : 'L3',
      impact,
      impact_score: impactScore,
      final_score: impactScore * 0.7 + sourceWeightAvg * 0.3,
      why_it_matters: rankInfo?.why_it_matters || c.summary.slice(0, 150),
      recommendation: VALID_RECOMMENDATIONS.includes(rankInfo?.recommendation) ? rankInfo.recommendation : 'wait_for_more_info',
      timeframe: VALID_TIMEFRAMES.includes(rankInfo?.timeframe) ? rankInfo.timeframe : 'watch',
      evaluated_at: now
    }
    const impactLevel = sanitizeImpactLevel(rankInfo?.impact_level)
    const actionItems = sanitizeStringArray(rankInfo?.action_items)
    const risks = sanitizeStringArray(rankInfo?.risks)
    if (impactLevel !== undefined) evt.impact_level = impactLevel
    if (actionItems !== undefined) evt.action_items = actionItems
    if (risks !== undefined) evt.risks = risks
    events.push(evt)
  })

  events.sort((a, b) => b.final_score - a.final_score)
  return events.slice(0, 10)
}

// === 周报生成 (v1.1.43, 复用已采集 events → weekly.json, 省浏览器端周报 LLM 配额) ===

// 同步源: src/lib/llm-client.ts WEEKLY_PROMPT (语义: 本周情报 → 800-1500 字 markdown)
// 服务端无联网搜索上下文 (预抓取不搜 web), 只基于本周 events; 保留 3 段落 + 长度约束
const WEEKLY_PROMPT = `你是 AI 行业周报编辑。基于本周情报, 严格生成 800-1500 字 markdown 周报 (下限 800 字, 不要短于 800 字)。
必须包含 3 个段落:
1. 本周要点 Top 5 (按重要性排序, 每条 1-2 句)
2. 趋势分析 (3-5 条, 每条 ≥ 80 字)
3. 值得关注的下周 (2-3 个方向, 每方向 ≥ 60 字)

直接输出 markdown, 不用 \`\`\` 包裹。不要过短, 不要省略段落。`

/** 本周一~今天 (与 src/lib/parser-weekly.ts getCurrentWeekRange 同语义: 周一=一周开始, weekEnd=今天) */
export function getCurrentWeekRange() {
  const now = new Date()
  const dayOfWeek = now.getDay() // 0=Sun, 1=Mon, ..., 6=Sat
  const offsetToThisMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1
  const thisMonday = new Date(now)
  thisMonday.setDate(now.getDate() - offsetToThisMonday)
  return {
    weekStart: thisMonday.toISOString().split('T')[0],
    weekEnd: now.toISOString().split('T')[0]
  }
}

/** L0-L4 分类计数 (与 parser-weekly countByCategory 同语义, 全 0 初始化) */
export function countByCategory(events) {
  const counts = { L0: 0, L1: 0, L2: 0, L3: 0, L4: 0 }
  for (const evt of events) if (Object.hasOwn(counts, evt?.category)) counts[evt.category]++
  return counts
}

/** Event → IntelItem 形状 (参考 parser-weekly eventsToIntelItems: 周报 LLM 输入 + meta.topItems 兼容 WeeklyInsight) */
export function eventsToIntelItems(events) {
  return events.map((evt) => {
    const primarySource = evt.sources?.[0]?.raw
    const impactArea = []
    if (evt.impact?.model >= 7) impactArea.push('model')
    if (evt.impact?.tool >= 7) impactArea.push('tool')
    if (evt.impact?.cost >= 7) impactArea.push('cost')
    if (evt.impact?.ecosystem >= 7) impactArea.push('ecosystem')
    const timeSensitivity =
      evt.timeframe === 'today' || evt.timeframe === 'this_week'
        ? 'short'
        : evt.timeframe === 'this_month'
          ? 'medium'
          : 'long'
    const evaluatedAt = evt.evaluated_at ?? new Date().toISOString()
    return {
      id: evt.id,
      source: primarySource?.source ?? 'llm-search',
      external_id: evt.id,
      title: evt.title,
      url: primarySource?.url ?? '',
      snippet: evt.summary ?? '',
      published_at: evt.first_seen ?? evaluatedAt,
      meta: { fromEvent: true, event_id: evt.id, source_count: evt.source_count },
      category: evt.category,
      summary: evt.summary ?? '',
      why_it_matters: evt.why_it_matters ?? '',
      impact_area: impactArea,
      time_sensitivity: timeSensitivity,
      score: typeof evt.final_score === 'number' ? evt.final_score : 5,
      fetched_at: evaluatedAt,
      ai_processed_at: evaluatedAt
    }
  })
}

/**
 * 生成周报 insight (v1.1.43)
 * - events 为空 → 跳过 (返 null, 不写 weekly.json, log 提示)
 * - 输入 = 本周 events 前 5 条 (rank 输出已按 final_score 降序) 转 IntelItem 形状
 * - 调 deepseekChat 生成 markdown (jsonMode: false — markdown 非 JSON; 保留 thinking: 不传 reasoning)
 * - 契约: { id, weekStart, weekEnd, markdown, meta: { itemCount, byCategory, topItems }, generated_at }
 *   (缺 traceId — 前端 fetchPrefetchWeekly 落 meta 时补默认值, 与 WeeklyInsight 兼容)
 *
 * @param chatFn 可注入 LLM 调用 (测试用), 默认 deepseekChat
 */
export async function generateWeeklyReport(env, events, chatFn = deepseekChat) {
  if (!Array.isArray(events) || events.length === 0) {
    console.log('[prefetch] weekly skipped: no events (无数据不调 LLM)')
    return null
  }
  const { weekStart, weekEnd } = getCurrentWeekRange()
  const topItems = eventsToIntelItems(events.slice(0, 5))
  const prompt = `本周 (${weekStart} ~ ${weekEnd}) 情报 ${events.length} 条, 以下为 Top 5:\n${topItems.map((i) => JSON.stringify(i)).join('\n')}`
  const markdown = await chatFn(env, WEEKLY_PROMPT, prompt, { jsonMode: false, temperature: 0.5 })
  return {
    id: crypto.randomUUID(),
    weekStart,
    weekEnd,
    markdown,
    meta: {
      itemCount: events.length,
      byCategory: countByCategory(events),
      topItems
    },
    generated_at: new Date().toISOString()
  }
}

// === 主入口 ===
// --dry-run: 只采集不调 LLM (快速验证源可达性, ~10s 出结果)

export async function runPrefetch(envOverrides = {}, opts = {}) {
  const env = { ...loadEnv(), ...envOverrides }
  const dryRun = opts.dryRun ?? false
  const startedAt = Date.now()

  const { all, stats } = await collect(env)
  console.log(`[prefetch] collected: ${JSON.stringify(stats)} total=${all.length}`)

  if (dryRun) {
    console.log(`[prefetch] dry-run: LLM 调用已跳过 (采集链路 OK)`)
    return { generated_at: new Date().toISOString(), duration_ms: Date.now() - startedAt, events: [], stats, dryRun: true }
  }

  const candidates = await cluster(env, all)
  console.log(`[prefetch] clustered: ${candidates.length} events (multi-source)`)

  const events = await rank(env, candidates)
  console.log(`[prefetch] ranked: ${events.length} events (top 10)`)

  const output = {
    generated_at: new Date().toISOString(),
    duration_ms: Date.now() - startedAt,
    events
  }

  const outputDir = env.OUTPUT_DIR ? resolve(ROOT, env.OUTPUT_DIR) : join(ROOT, 'dist', 'prefetch')
  mkdirSync(outputDir, { recursive: true })
  const file = join(outputDir, 'events.json')
  writeFileSync(file, JSON.stringify(output, null, 2), 'utf8')
  console.log(`[prefetch] written: ${file} (${events.length} events)`)

  // v1.1.43: 周报生成 — 复用已采集 events (Top 5 final_score 降序) 生成 weekly.json (省浏览器端周报 LLM 配额)
  // events 为空 → generateWeeklyReport 内部跳过 (返 null), weekly.json 不写, log 提示
  const weekly = await generateWeeklyReport(env, events)
  if (weekly) {
    const weeklyPayload = {
      generated_at: output.generated_at,
      weekStart: weekly.weekStart,
      weekEnd: weekly.weekEnd,
      insight: weekly
    }
    const weeklyFile = join(outputDir, 'weekly.json')
    writeFileSync(weeklyFile, JSON.stringify(weeklyPayload, null, 2), 'utf8')
    console.log(`[prefetch] written: ${weeklyFile} (week ${weekly.weekStart} ~ ${weekly.weekEnd}, ${weekly.meta.itemCount} events)`)
    output.weekly = { weekStart: weekly.weekStart, weekEnd: weekly.weekEnd, generated: true }
  } else {
    console.log('[prefetch] weekly skipped (no events), weekly.json not written')
    output.weekly = { generated: false, reason: 'no-events' }
  }

  return output
}

// 直接执行 (node scripts/prefetch.mjs [--dry-run]) — pathToFileURL 兼容 Windows 盘符路径
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dryRun = process.argv.includes('--dry-run')
  runPrefetch({}, { dryRun }).then((out) => {
    console.log(`[prefetch] done, generated_at=${out.generated_at}`)
  }).catch((err) => {
    console.error('[prefetch] failed:', err)
    process.exit(1)
  })
}
