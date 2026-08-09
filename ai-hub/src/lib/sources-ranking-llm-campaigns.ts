// src/lib/sources-ranking-llm-campaigns.ts
// v1.1.44 (2026-08-09): 从 sources-ranking-llm.ts 拆分 — Campaigns 源 (LLM 联网抓活动, type 自由 + group 分桶)
// 对外: getLlmCampaigns() / llmCampaignsSource; 测试辅助: isValidGroup
import type { VendorCampaign, CampaignGroup, Source } from '@/types/source'
import type { RawItem } from '@/types/intel'
import type { SearchResult } from '@/types/llm'
import { VALID_GROUPS } from '@/types/source'
import { parseJSON } from './llm-client'
import { safeCall } from './debug-error-boundary'
import { newTraceId, withTrace } from './debug-trace'
import { deepseekWebSearch } from './llm-deepseek'
import {
  searchAll, currentMonthLabels, LLM_VENDOR_NORMALIZE, chatJSONWithLenientRetry,
  readCacheStale, writeCache, canCallLLM, log, type LlmCampaignsResult
} from './infra-llm-shared'

/**
 * v1.1.49: 过期活动过滤 (fetch raw 输出 + stale cache 共用)
 * - 有 deadline 且已过期 → 丢弃
 * - 无 deadline → 保留 (无法判断, UI 已有低置信/兜底标注)
 * - 泛型约束: 只要求 deadline 字段, LlmCampaignsResult (raw) 和 VendorCampaign (cache) 都兼容
 */
function filterExpiredCampaigns<T extends { deadline?: string | null }>(campaigns: T[], todayMs: number): T[] {
  return campaigns.filter((c) => {
    if (!c.deadline) return true
    const d = new Date(c.deadline).getTime()
    if (!Number.isNaN(d) && d < todayMs) {
      log.warn('campaigns: filter expired', { fn: 'filterExpiredCampaigns', meta: { deadline: c.deadline } })
      return false
    }
    return true
  })
}

// v1.1.39: CAMPAIGNS DS 联网搜索指令 (搜索+活动抽取一步出 JSON)
// v1.1.46: 加强时效 — 明确"只输出今天仍有效" + deadline 必须可验证晚于今天
const CAMPAIGNS_DS_PROMPT = `你是 AI 行业活动情报分析师。使用联网搜索查找当前真实有效的 AI 厂商活动。
要求:
1. 真实性优先: 活动必须来自搜索结果且真实存在, 搜索不到就不输出; 已结束活动不要输出
2. 时效性: 只输出 ${new Date().getFullYear()}年${new Date().getMonth() + 1}月当前仍有效的活动; 有截止日期的必须写 deadline 且晚于今天 (${new Date().toISOString().slice(0, 10)}), 无法确认是否过期的不要输出
3. 优先: API 免费额度 / 开发者计划 / Coding Plan / Token Plan / Hackathon / 技术活动 / 社区活动 / 教育资源
4. 输出 JSON 数组, 每条: {"vendor": "英文小写厂商名", "title": "活动名", "summary": "≤80字中文", "audience": "developer"或"user", "type": "credits/discount/coding_plan/token_plan/free_tier/hackathon/tutorial 等", "group": "plan/pricing/event/education/community/other", "deadline": "YYYY-MM-DD (长期有效省略)", "link": "真实 https URL (来自搜索结果)", "reason": "1句中文为什么真实"}
只输出 JSON, 不要任何其他文字。`
// === 2. Campaigns Source (LLM 联网抓活动, type 自由 + group 分桶) ===

// v1.1.5 (per user 2026-07-14 反馈): 改为"行业活动情报分析师" + 真实性优先
// 旧版 prompt 强制 link 真实 + deadline 未来 -> M3 经常返空 (活动真实性反而差)
// 新版: 真实性 > 数量, 没活动就少输出, 严禁编造
// v1.1.8: "只能输出 markdown 表格" -> "只能输出 JSON 数组"
const CAMPAIGNS_SYSTEM = `你是一名 AI 行业活动情报分析师。

任务：
从联网搜索结果中提取真实存在的：
- API 免费额度
- 开发者计划
- Coding Plan
- Token Plan
- Hackathon
- 技术活动
- 社区活动
- 教育资源

====================
真实性优先
====================

禁止：
- 编造活动
- 编造优惠金额
- 编造不存在注册链接
- 编造截止日期

如果没有找到真实活动：
可以输出较少数据。
真实性 > 数量。

====================
时间要求
====================

系统会在对话中注入今天日期 (用于判断活动是否过期)。

优先：仍有效活动 (deadline 晚于今天 或 长期有效)。
已结束活动不要输出。
无法确认是否仍在进行的活动不要输出 (真实性 > 数量)。

====================
输出格式
====================

只能输出 JSON 数组。
不要输出解释。
不要输出 markdown 代码块包裹。`

// v1.1.8: user 模板 - JSON schema (替代 markdown 表格), 真实性优先
// 不再强制 "必须 ≥N 行" (LLM 找不到就少输出, 真实性 > 数量)
// v1.1.20: 加 allowedUrls 参数 — link 必须从搜索结果真实 URL 中选择 (根治"链接找不到"编造问题)
// v1.1.23: 柔和化 — 搜索结果 URL 仅作优先参考, 不再硬性禁止列表外 (白名单过严会把真实活动滤光 → 兜底)
const CAMPAIGNS_USER_TEMPLATE = (context: string, today: string, allowedUrls: string[]) => `联网搜索结果:
${context}

今天的日期: ${today}

【搜索结果真实 URL 参考】 (link 优先从这里选, 这些 URL 已被搜索证实真实存在):
${allowedUrls.map((u) => `- ${u}`).join('\n') || '(搜索结果为空, 没有可用 URL)'}

请只输出 1 个 JSON 数组, 不要任何其他文字/markdown 包裹:

[
  {
    "vendor": "deepseek",
    "title": "新用户送 credits",
    "summary": "注册即送 API 额度",
    "audience": "developer",
    "type": "credits",
    "group": "pricing",
    "deadline": "2026-12-31",
    "link": "https://platform.deepseek.com",
    "reason": "官方公开"
  },
  {
    "vendor": "openai",
    "title": "OpenAI API 免费 tier",
    "summary": "新用户 $5 credits",
    "audience": "developer",
    "type": "free_tier",
    "group": "pricing",
    "link": "https://platform.openai.com",
    "reason": "官方公开"
  }
]

约束:
- vendor 用英文小写
- audience: "developer" 或 "user"
- type: 自由分类 (credits / discount / coding_plan / token_plan / free_tier / hackathon / tutorial 等)
- group (6 选 1): "plan" / "pricing" / "event" / "education" / "community" / "other"
- deadline: ISO 日期 (YYYY-MM-DD), 必须晚于 ${today}; 长期有效则省略 deadline 字段
- link: 必须 "https://" 开头且真实可访问, 优先用搜索结果里的 URL, 搜索结果没有官方页时用厂商官网
- reason: 1 句中文, 说明为什么这个活动真实

**真实性 > 数量**: 找不到真实活动就少输出, 严禁编造.`

// v1.1.3: VALID_GROUPS 已 import 自 types/source (UI 共享)

export function isValidGroup(s: string): s is CampaignGroup {
  return (VALID_GROUPS as readonly string[]).includes(s)
}

/**
 * v1.1.23: URL 规范化 (去 query/hash/trailing slash, 小写 host) — 用于活动链接置信分级,
 * 容忍 LLM 输出与搜索结果 URL 的格式差异 (大小写/trailing slash/跟踪参数)
 */
function normalizeUrlForMatch(raw: string): string | undefined {
  try {
    const u = new URL(raw)
    const path = u.pathname.replace(/\/+$/, '') || '/'
    return `${u.hostname.toLowerCase()}${path}`
  } catch {
    return undefined
  }
}

/** v1.1.5: 5 个 query (vs 之前 4) - 加官方定价/订阅角度, 减少漏数据
 *  quota cost: 5 search + 1 chat = 6 quota
 *  v1.1.5: maxResults 10 -> 15 (Ark API 上限 50, 拉多一点覆盖率更高)
 *  v1.1.8: 扩 vendor (加 Llama/Mistral/Cohere/百川/零一万物/Meituan)
 */
async function fetchCampaignsInternal(traceId: string): Promise<VendorCampaign[]> {
  const m = currentMonthLabels()
  const queries = [
    `AI 厂商 开发者计划 ${m.compact} coding plan token plan 优惠 credits`,
    `OpenAI Anthropic DeepSeek Qwen GLM Llama Mistral ${m.compact} 最新活动 折扣 订阅`,
    `AI 创业公司 免费额度 开发者激励 ${m.year} 注册送 credits 百川 零一万物`,
    `AI hackathon ${m.year} coding contest challenge 报名`,
    `AI 厂商 官方 订阅计划 free tier ${m.year} 价格 API 美团 LongCat`,
    // v1.1.46: 加"正在进行/即将开始"时效 query — 用户反馈 "过期的活动也在"
    `${m.zh} AI 厂商 正在进行 最新活动 优惠 开发者计划`
  ]

  // v1.1.19: 三源搜索 (豆包 + 博查 + Tavily), searchAll 内部失败隔离 + URL 去重
  const searchResults: SearchResult[][] = await Promise.all(
    queries.map((q) => searchAll(q, 15, traceId))
  )
  // dedupe by URL (preserve order)
  const seen = new Set<string>()
  const allResults: SearchResult[] = []
  for (const r of searchResults.flat()) {
    if (!seen.has(r.url)) {
      seen.add(r.url)
      allResults.push(r)
    }
  }
  const top = allResults.slice(0, 50)
  const context = top.map((r) => `- [${r.title}](${r.url}) ${r.snippet}`).join('\n')
  const today = new Date().toISOString().slice(0, 10)
  log.info('campaigns: aggregated search results', { fn: 'fetchCampaignsInternal', meta: { queries: queries.length, dedupedCount: top.length } })
  // v1.1.20: 真实 URL 白名单注入 prompt (link 必须从搜索结果里选, 根治编造)
  // v1.1.23: 白名单仅作置信分级依据, 不再硬性丢弃 (白名单过严 → 真实活动全滤光 → 兜底)
  const allowedLinks = new Set(top.map((r) => r.url))
  // v1.1.23: 规范化 URL 集合 + host 集合 (分级: 精确 0.7 / 同域 0.6 / 仅 https 0.5)
  const allowedNorm = new Set<string>()
  const allowedHosts = new Set<string>()
  for (const r of top) {
    const norm = normalizeUrlForMatch(r.url)
    if (norm) {
      allowedNorm.add(norm)
      allowedHosts.add(norm.split('/')[0]!)
    }
  }

  // v1.1.39: DS 联网搜索通道 (搜索+活动抽取一步出 JSON) — 失败静默降级
  const dsCampaigns = await safeCall('M2c-llm-ranking', 'fetchCampaignsInternal.dsWebSearch', async () => {
    const raw = await deepseekWebSearch(
      CAMPAIGNS_DS_PROMPT,
      `查询 ${m.zh} AI 厂商当前有效的开发者活动与计划: ${queries.join('; ')}。今天的日期: ${new Date().toISOString().slice(0, 10)}`,
      traceId,
      { maxTokens: 8000, timeoutMs: 90000 }
    )
    return parseJSON<LlmCampaignsResult[]>(raw, [], 'ds-campaigns')
  }, [] as LlmCampaignsResult[])
  if (dsCampaigns.length > 0) {
    log.info('campaigns: ds web_search parsed', { fn: 'fetchCampaignsInternal', meta: { dsCount: dsCampaigns.length } })
  }

  // v1.1.24: 宽松重试 (第一次空输出 → 追加宽松指令重试, 避免直接兜底) + maxTokens 4000→6000 (防截断, v1.1.21 事件层教训)
  // v1.1.26: maxTokens 6000→60000 (保留 thinking, 上限加一个量级)
  const parsed = await chatJSONWithLenientRetry<LlmCampaignsResult>(
    'campaigns',
    CAMPAIGNS_SYSTEM,
    CAMPAIGNS_USER_TEMPLATE(context, today, [...allowedLinks]),
    '\n\n【宽松模式】如果上面的搜索结果不足以上述约束输出, 请改为: 基于你确定真实存在的公开厂商活动输出 2-5 条 (可以是搜索未覆盖但确实存在的官方长期活动, 如各家官网的 credits/订阅计划), 必须真实, 严禁编造不存在的厂商或活动。',
    traceId,
    { maxTokens: 60000, temperature: 0.2 }
  )
  log.info('campaigns: parsed JSON', { fn: 'fetchCampaignsInternal', meta: { rowCount: parsed.length, dsCount: dsCampaigns.length } })

  // v1.1.39: 合并 DS 结果 (搜索证实, 优先) + 现有 LLM 结果 (按 vendor+link 去重, DS 先占;
  //   link 不可规范化时退 title — DS/LLM 标题常略有差异, link 更可靠)
  const seenCamp = new Set<string>()
  const combined: LlmCampaignsResult[] = []
  for (const r of [...dsCampaigns, ...parsed]) {
    const vendor = String(r.vendor ?? '').toLowerCase().trim()
    if (!vendor) continue
    const linkNorm = normalizeUrlForMatch(String(r.link ?? ''))
    const key = `${vendor}|${linkNorm ?? String(r.title ?? '').trim().toLowerCase()}`
    if (!seenCamp.has(key)) {
      seenCamp.add(key)
      combined.push(r)
    }
  }

  // v1.1.5: 兜底默认活动 (LLM 完全没返 / 返了但都被过滤掉时, 给个最小可用集合)
  // 每个 vendor 一个常见活动, 用户至少能看到东西
  // v1.1.20: summary 加兜底标注 — 硬编码数据无 deadline, 可能已过期, 以官网为准 (UI 已有 ⚠️ 低置信度徽章)
  const FALLBACK_CAMPAIGNS: VendorCampaign[] = [
    // v1.1.49: 精简为长期稳定政策 (删掉 "新用户送 credits" 类营销 — 最易过期, 用户反馈 "过期的也在")
    //   仅保留 3 条确定长期有效的官方入口, 且全部带"可能已过期"标注
    { vendor: 'deepseek', title: 'DeepSeek 开放平台', summary: '官方 API 开放平台 (兜底数据, 活动以官网为准)', audience: 'developer', type: 'platform', group: 'plan', link: 'https://platform.deepseek.com', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'openai', title: 'OpenAI API 免费额度', summary: '新用户注册送 credits (兜底数据, 可能已过期, 以官网为准)', audience: 'developer', type: 'free_tier', group: 'pricing', link: 'https://platform.openai.com', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() },
    { vendor: 'anthropic', title: 'Claude Pro 订阅', summary: 'Claude Pro 月费 plan (兜底数据, 以官网为准)', audience: 'user', type: 'token_plan', group: 'plan', link: 'https://anthropic.com/pro', source: 'auto', confidence: 0.5, fetched_at: new Date().toISOString() }
  ]

  // v1.1.20: allowedLinks 已在 chatWithRetry 前声明 (注入 prompt 白名单)
  const now = new Date().toISOString()
  const todayMs = new Date(today).getTime()
  // v1.1.49: 先滤过期 (LLM 返回含已结束活动), 再走 map 规范化 + 其他校验
  const filtered = filterExpiredCampaigns(combined, todayMs)
    .map((r): VendorCampaign | null => {
      // v1.1.40: vendor 归一化 (moonshot→kimi 等, DS 输出别名) — 防止同厂商重复
      const vendorRaw = String(r.vendor ?? '').toLowerCase().trim()
      const vendor = LLM_VENDOR_NORMALIZE[vendorRaw] ?? vendorRaw
      if (!vendor) return null
      const title = String(r.title ?? '').trim()
      const summary = String(r.summary ?? '').trim()
      const audience: 'user' | 'developer' = String(r.audience ?? 'developer').trim() === 'user' ? 'user' : 'developer'
      const type = String(r.type ?? '').trim() || 'misc'
      const groupRaw = String(r.group ?? '').trim()
      const group = isValidGroup(groupRaw) ? groupRaw : 'other'
      const deadlineRaw = String(r.deadline ?? '').trim()
      const linkRaw = String(r.link ?? '').trim()
      // v1.1.23: 置信分级 (替代 v1.1.20 精确白名单硬校验 — 白名单过严会把真实活动滤光 → 兜底):
      // - https 合法是硬底线 (http/非 URL 丢弃)
      // - link 规范化后 ∈ 搜索结果 URL → confidence 0.7 (搜索证实)
      // - host ∈ 搜索结果 host 集合 → confidence 0.6 (同域可信)
      // - 其他合法 https → confidence 0.5 (LLM 自报, UI ⚠️ 低置信徽章展示)
      const linkNorm = normalizeUrlForMatch(linkRaw)
      if (!linkNorm || !linkRaw.startsWith('https://')) {
        log.warn('campaigns: drop invalid link', { fn: 'fetchCampaignsInternal', meta: { vendor, title, link: linkRaw } })
        return null
      }
      const linkHost = linkNorm.split('/')[0]!
      const confidence = allowedNorm.has(linkNorm) ? 0.7 : (allowedHosts.has(linkHost) ? 0.6 : 0.5)
      return {
        vendor,
        title,
        summary,
        audience,
        deadline: deadlineRaw || undefined,
        link: linkRaw,
        type,
        group,
        source: 'auto' as const,
        confidence,
        fetched_at: now
      }
    })
    .filter((c): c is VendorCampaign => {
      if (!c) return false
      if (!c.vendor || !c.title) return false      // deadline 是过去 -> 丢弃
      if (c.deadline) {
        const d = new Date(c.deadline).getTime()
        if (!Number.isNaN(d) && d < todayMs) {
          log.warn('campaigns: filter expired', { fn: 'fetchCampaignsInternal', meta: { vendor: c.vendor, title: c.title, deadline: c.deadline } })
          return false
        }
      }
      return true
    })

  // v1.1.5: 兜底 - LLM 完全没返有效行 -> 用 fallback 默认活动 (保证页面不空白)
  if (filtered.length === 0) {
    log.warn('campaigns: no valid rows after filter, using fallback defaults', { fn: 'fetchCampaignsInternal' })
    return FALLBACK_CAMPAIGNS
  }
  return filtered
}

export async function getLlmCampaigns(): Promise<VendorCampaign[]> {
  const traceId = newTraceId()
  return withTrace(traceId, async () => {
    if (!(await canCallLLM())) {
      log.warn('quota exceeded, fallback to cache', { fn: 'getLlmCampaigns' })
      // v1.1.49: stale 缓存也可能含过期活动, 返回前先滤掉
      const cached = (await readCacheStale<VendorCampaign[]>('last-known-campaigns-v3')) ?? []
      return filterExpiredCampaigns(cached, Date.now())
    }
    return safeCall('M2c-llm-ranking', 'getLlmCampaigns', async () => {
      try {
        const fresh = await fetchCampaignsInternal(traceId)
        if (fresh.length > 0) await writeCache('last-known-campaigns-v3', fresh)
        return fresh
      } catch (err) {
        log.warn('fetch failed, fallback to cache', { fn: 'getLlmCampaigns', meta: { error: String(err) } })
        const cached = (await readCacheStale<VendorCampaign[]>('last-known-campaigns-v3')) ?? []
        return filterExpiredCampaigns(cached, Date.now())
      }
    }, [])
  })
}

export const llmCampaignsSource: Source = {
  id: 'llm-campaigns',
  async fetch(_since: Date): Promise<RawItem[]> {
    log.info('llm-campaigns source.fetch called (use getLlmCampaigns() instead)', { fn: 'fetch', meta: { since: _since.toISOString() } })
    return []
  }
}
