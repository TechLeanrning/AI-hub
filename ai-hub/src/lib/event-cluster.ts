// src/lib/event-cluster.ts
// v2 (2026-07-21) - 事件聚类主逻辑 (proposal 2026-07-21-intelligence-pipeline-v2.md §2.3.2 §2.3.4 §2.3.5)
//
// 设计要点:
// - 解决坑 #4 (无事件合并): 100 篇文章 = 5 个事件, 多源报道归到同一 EventCandidate
// - 算法 (用户决策 B): LLM 抽 entity + embedding 聚类 + signature 兜底
//   1. LLM entity_extract: 32 条 -> Minimax -> [{ id, title, entities }]
//   2. signature 分组 (主): hash(canonicalTitle + model + vendor + action + month)
//   3. embedding 聚类 (兜底): signature 漏的同事件靠 cosine > 0.85 合并
//   4. 过滤单源: source_count < 2 不晋升 (单源未验证, 保留待后续)
//   5. confidence: 多源验证 (3 源满分, 跨类型+0.2, 官方+0.1)
//
// 错误兜底:
// - LLM entity_extract 失败 -> 返空 entities, 靠 URL 去重 + title 相似度兜底
// - embedding 失败 -> 跳过 embedding 聚类, 只用 signature
// - 整体失败 -> 返 [] (上层 safeCall 兜底, 不阻塞 v1 classify 流程)
//
// 不引入新依赖 (M0 锁包)

import type { RawItem } from '@/types/intel'
import type { EventCandidate, Entity } from '@/types/event'
import type { SourceType } from './source-weights'
import { computeSourceWeight } from './source-weights'
import { embedTexts, findSimilarPairs } from './llm-embedding'
import { chatWithRetry, parseJSON } from './llm-client'
import { createLogger } from './debug-logger'
import { withTrace } from './debug-trace'
import { safeCall } from './debug-error-boundary'

const log = createLogger('M3-event')

// === entity_extract prompt ===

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

// === 内部类型 ===

interface EntityExtractResult {
  id: string
  title: string
  entities: Entity
}

interface RawWithEntity {
  raw: RawItem
  /** LLM 抽取的 entity (失败时为空对象) */
  entities: Entity
  /** LLM 生成的精炼标题 (失败时 fallback 到 raw.title) */
  canonicalTitle: string
  /** 聚类签名 */
  signature: string
  /** 在 raws 数组中的索引 (用于 embedding 聚类) */
  index: number
}

// === signature 算法 (proposal §2.3.4) ===

const VENDOR_NAMES = [
  'openai', 'anthropic', 'deepmind', 'deepseek', 'google', 'meta', 'mistral',
  'qwen', 'alibaba', 'baidu', 'tencent', 'huawei', 'iflytek', 'minimax',
  'moonshot', 'kimi', 'zhipu', 'bytedance', 'doubao'
]

/**
 * 标题规范化: 去标点 + 转小写 + 去 vendor 名
 * - "OpenAI 发布 GPT-5" -> "发布 gpt5"
 * - "Anthropic 推出 Claude Opus 5" -> "推出 claude opus 5"
 */
function canonicalizeTitle(title: string): string {
  let s = title.toLowerCase()
  // 去 vendor 名 (带空格 + 不带空格)
  for (const v of VENDOR_NAMES) {
    s = s.replace(new RegExp(`\\b${v}\\b`, 'g'), '')
  }
  // 去标点 (保留字母数字 + 中文 + 空格)
  s = s.replace(/[^\p{L}\p{N}\s]/gu, ' ')
  // 压缩空格
  s = s.replace(/\s+/g, ' ').trim()
  return s
}

/**
 * 生成 signature - 聚类 key
 * - 同 signature = 同事件 (model + vendor + action + 月份相同)
 * - canonicalTitle 兜底 (entity 缺失时靠 title 相似度)
 *
 * @param canonicalTitle 已规范化的标题 (canonicalizeTitle 输出)
 * @param entities       LLM 抽取的实体
 * @param publishedAt    ISO 8601, 取月份
 */
export function computeSignature(
  canonicalTitle: string,
  entities: Entity,
  publishedAt: string
): string {
  const month = publishedAt.slice(0, 7) // YYYY-MM
  const model = (entities.model ?? '').toLowerCase().replace(/\s+/g, '')
  const vendor = (entities.vendor ?? '').toLowerCase()
  const action = entities.action ?? 'other'
  // entity 完整时用 entity signature, 否则用 canonicalTitle 兜底
  if (model || vendor) {
    return `evt:${model}|${vendor}|${action}|${month}`
  }
  return `title:${canonicalTitle}|${action}|${month}`
}

// === confidence 计算 (proposal §2.3.5) ===

/**
 * 多源验证置信度
 * - baseConfidence = min(source_count / 3, 1)  // 3 源即满分
 * - typeBonus = source_types.size >= 2 ? 0.2 : 0  // 跨类型验证加分
 * - officialBonus = source_types.has('official') ? 0.1 : 0  // 官方源加分
 * - confidence = min(baseConfidence + typeBonus + officialBonus, 1)
 *
 * @example
 * // 3 个媒体源 -> 1.0 + 0 + 0 = 1.0 (但 typeBonus=0, 实际 1.0)
 * // 1 官方 + 2 媒体 -> 0.67 + 0.2 + 0.1 = 0.97 ✅ 高置信
 * // 1 官方 -> 0.33 + 0 + 0.1 = 0.43 (单官方, 仍待验证)
 */
export function computeConfidence(candidate: Pick<EventCandidate, 'source_count' | 'source_types'>): number {
  const baseConfidence = Math.min(candidate.source_count / 3, 1)
  const typeBonus = candidate.source_types.length >= 2 ? 0.2 : 0
  const officialBonus = candidate.source_types.includes('official') ? 0.1 : 0
  return Math.min(baseConfidence + typeBonus + officialBonus, 1)
}

// === 晋升门槛 (v1.1.22 营销号防晋升) ===

/** 高信任源类型: 官方一手 / 论文 — 有背书, 2 源即可晋升 */
const HIGH_TRUST_TYPES = new Set<SourceType>(['official', 'paper'])

/**
 * 多源晋升门槛 (v1.1.22, 用户反馈 "豆包搜索返回营销号被聚类晋升"):
 * - 含官方/论文源: ≥2 源晋升 (官方背书, 可信)
 * - 纯低信任源 (media/social/aggregator/repo): **≥3 源才晋升**
 *   (营销号/媒体通稿常见 2 源互转, 2 源不足证伪, 3 源才可信)
 * - 单源一律不晋升 (多源验证原则, 行为不变)
 */
export function isPromotable(
  group: ReadonlyArray<{ raw: Pick<RawItem, 'meta'> }>
): boolean {
  const hasHighTrust = group.some((g) => {
    const t = (g.raw.meta?.source_type as SourceType | undefined) ?? 'media'
    return HIGH_TRUST_TYPES.has(t)
  })
  return hasHighTrust ? group.length >= 2 : group.length >= 3
}

// === LLM entity_extract ===

/**
 * 调 LLM 抽取 entity + 生成精炼标题
 * - 走 task 'entity_extract' (Ark glm-5.2)
 * - batch 10 条/次, 顺序调用 (不并发, 避免配额打爆)
 * - timeoutMs=60s: glm-5.2 处理 batch=10 接近 30s 边缘, 默认 30s 经常超时 (实测 7/8 失败)
 * - maxTokens=3000: 10 条 entity JSON 输出约 2-3k tokens, 2000 边缘会截断
 * - 失败兜底: 返空 entities + raw.title, 不阻塞聚类
 */
async function extractEntities(
  raws: RawItem[],
  traceId: string
): Promise<EntityExtractResult[]> {
  return withTrace(traceId, async () => {
    // 输入: 给每条 raw 一个 id (用 index)
    const inputs = raws.map((r, i) => ({
      id: `raw-${i}`,
      title: r.title,
      snippet: r.snippet ?? '',
      url: r.url,
      source: r.source,
      published_at: r.published_at
    }))

    log.info('entity_extract start', {
      traceId,
      fn: 'extractEntities',
      meta: { count: inputs.length }
    })

  // v1.1.21: batch 10→5 + maxTokens 3000→4000 (日志实测: batch=10 输出被 maxTokens 截断,
  // 20/36 提取成功, JSON parse failed 16 条 → 聚类降级). 5 条/批输出空间翻倍, 截断率大幅下降
  const BATCH_SIZE = 5
    const results: EntityExtractResult[] = []

    for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
      const batch = inputs.slice(i, i + BATCH_SIZE)
      const batchResults = await safeCall(
        'M3-event',
        'extractEntities.batch',
        async () => {
          const res = await chatWithRetry('entity_extract', {
            system: ENTITY_EXTRACT_PROMPT,
            messages: [{ role: 'user', content: JSON.stringify(batch) }],
            jsonMode: true,
            maxTokens: 4000,
            timeoutMs: 60000
          }, traceId)
          const parsed = parseJSON<EntityExtractResult[]>(
            res.content,
            [],
            'entity_extract'
          )
          return parsed
        },
        [] as EntityExtractResult[]
      )
      results.push(...batchResults)
    }

    log.info('entity_extract done', {
      traceId,
      fn: 'extractEntities',
      meta: { inputCount: inputs.length, outputCount: results.length }
    })

    return results
  })
}

// === 主入口: clusterEvents ===

/**
 * 把 RawItem[] 聚类成 EventCandidate[]
 *
 * 步骤 (proposal §2.3.2):
 * 1. LLM 抽 entity (batch 10, Minimax)
 * 2. 生成 signature (canonicalTitle + model + vendor + action + month)
 * 3. signature 分组 (主聚类)
 * 4. embedding 聚类 (兜底, signature 漏的同事件靠 cosine > 0.85 合并)
 * 5. 过滤单源 (source_count < 2 不晋升)
 * 6. 计算 confidence
 *
 * @returns EventCandidate[] (已合并, 已过滤单源)
 */
export async function clusterEvents(
  raws: RawItem[],
  traceId: string
): Promise<EventCandidate[]> {
  return withTrace(traceId, async () => {
    if (raws.length === 0) {
      log.info('clusterEvents empty input', { traceId, fn: 'clusterEvents' })
      return []
    }

    log.info('clusterEvents start', {
      traceId,
      fn: 'clusterEvents',
      meta: { rawCount: raws.length }
    })

    // Step 1: LLM 抽 entity
    const extracted = await extractEntities(raws, traceId)

    // 构造 id -> EntityExtractResult 映射 (LLM 可能不返回所有 id)
    const extractMap = new Map<string, EntityExtractResult>()
    for (const e of extracted) {
      extractMap.set(e.id, e)
    }

    // Step 2: 构造 RawWithEntity[] (每条 raw + entity + signature)
    const items: RawWithEntity[] = raws.map((raw, index) => {
      const id = `raw-${index}`
      const ext = extractMap.get(id)
      const entities = ext?.entities ?? {}
      const canonicalTitle = canonicalizeTitle(ext?.title ?? raw.title)
      const signature = computeSignature(canonicalTitle, entities, raw.published_at)
      return { raw, entities, canonicalTitle, signature, index }
    })

    // Step 3: signature 分组 (主聚类)
    const sigGroups = new Map<string, RawWithEntity[]>()
    for (const item of items) {
      const group = sigGroups.get(item.signature) ?? []
      group.push(item)
      sigGroups.set(item.signature, group)
    }

    log.info('signature clustering', {
      traceId,
      fn: 'clusterEvents',
      meta: { groupsCount: sigGroups.size, itemsCount: items.length }
    })

    // Step 4: embedding 聚类 (兜底, signature 漏的)
    // 只对 source_count >= 1 的单源组尝试 embedding 合并 (多源组已合并)
    // 取每组的代表 (第一个 item) 做 embedding, 找相似组合并
    const embeddingMerged = await mergeByEmbedding(sigGroups, items, traceId)

    // Step 5: 晋升门槛过滤 + 构造 EventCandidate (v1.1.22: 纯 media ≥3, 含官方/论文 ≥2)
    const candidates: EventCandidate[] = []
    for (const group of embeddingMerged.values()) {
      if (!isPromotable(group)) continue // 单源 / 纯 media 2 源不晋升 (营销号防晋升)

      const candidate = buildCandidate(group, traceId)
      candidates.push(candidate)
    }

    log.info('clusterEvents done', {
      traceId,
      fn: 'clusterEvents',
      meta: {
        rawCount: raws.length,
        candidateCount: candidates.length,
        avgSources: candidates.length
          ? candidates.reduce((s, c) => s + c.source_count, 0) / candidates.length
          : 0
      }
    })

    return candidates
  })
}

// === embedding 聚类 (兜底) ===

/**
 * 用 embedding cosine 相似度合并 signature 漏的同事件
 * - 取每组的代表 (第一个 item) 做 embedding
 * - 找相似对 (cosine > 0.85), 合并组
 * - signature 已合并的不再拆分
 *
 * @param sigGroups  signature 分组结果
 * @param allItems   所有 items (用于 index -> item 映射)
 * @returns 合并后的分组 (key 是代表的 signature)
 */
async function mergeByEmbedding(
  sigGroups: Map<string, RawWithEntity[]>,
  allItems: RawWithEntity[],
  traceId: string
): Promise<Map<string, RawWithEntity[]>> {
  // 单组或无数据, 不需要 embedding 聚类
  if (sigGroups.size <= 1 || allItems.length <= 1) {
    return sigGroups
  }

  // 取每组的代表 (第一个 item) 做 embedding
  const sigKeys = Array.from(sigGroups.keys())
  const representatives = sigKeys.map((key) => sigGroups.get(key)![0]!)
  const texts = representatives.map((r) => `${r.canonicalTitle} ${r.raw.snippet ?? ''}`)

  // 调 embedding (失败兜底: 跳过 embedding 聚类, 只用 signature)
  const embedResponse = await safeCall(
    'M3-event',
    'mergeByEmbedding.embedTexts',
    () => embedTexts({ texts }, traceId),
    null
  )

  if (!embedResponse || embedResponse.embeddings.length !== representatives.length) {
    log.warn('embedding skipped (failed or count mismatch)', {
      traceId,
      fn: 'mergeByEmbedding',
      meta: { expected: representatives.length, got: embedResponse?.embeddings.length ?? 0 }
    })
    return sigGroups
  }

  // 找相似对 (cosine > 0.85)
  const similarPairs = findSimilarPairs(embedResponse.embeddings, 0.85)
  if (similarPairs.length === 0) {
    log.info('embedding no similar pairs', { traceId, fn: 'mergeByEmbedding' })
    return sigGroups
  }

  log.info('embedding similar pairs', {
    traceId,
    fn: 'mergeByEmbedding',
    meta: { pairs: similarPairs.length }
  })

  // 并查集 (Union-Find) 合并相似组
  const parent = new Map<string, string>()
  for (const key of sigKeys) parent.set(key, key)

  const find = (x: string): string => {
    while (parent.get(x) !== x) {
      x = parent.get(x)!
    }
    return x
  }
  const union = (a: string, b: string): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }

  for (const [i, j] of similarPairs) {
    const keyA = sigKeys[i]!
    const keyB = sigKeys[j]!
    union(keyA, keyB)
  }

  // 重建分组 (按 root 合并)
  const merged = new Map<string, RawWithEntity[]>()
  for (const key of sigKeys) {
    const root = find(key)
    const group = merged.get(root) ?? []
    group.push(...sigGroups.get(key)!)
    merged.set(root, group)
  }

  return merged
}

// === 构造 EventCandidate ===

/**
 * 把一组 RawWithEntity (同事件) 构造成 EventCandidate
 * - title: 取 LLM 生成的精炼标题 (第一个 item 的 ext.title, fallback 到 raw.title)
 * - summary: 拼接所有 source 的 snippet (前 3 条, 避免过长)
 * - entities: 取第一个 item 的 entities (同事件 entity 应一致)
 * - embedding: 取第一个 item 的代表 embedding (如果有)
 * - source_types: 收集所有 source 的 source_type (去重)
 * - confidence: computeConfidence
 */
function buildCandidate(group: RawWithEntity[], traceId: string): EventCandidate {
  const now = new Date().toISOString()
  const first = group[0]!

  // 收集所有 source 的 meta.source_type (从 raw.meta 读)
  const sourceTypes: SourceType[] = []
  const sources: EventCandidate['sources'] = []
  let weightSum = 0

  for (const item of group) {
    const sourceType = (item.raw.meta?.source_type as SourceType | undefined) ?? 'media'
    if (!sourceTypes.includes(sourceType)) {
      sourceTypes.push(sourceType)
    }

    // 计算 source_weight (如果有 meta.source_weight 用它, 否则 computeSourceWeight)
    const dynamicScore = (item.raw.meta?.source_weight as number | undefined) ?? 0.5
    const weight = computeSourceWeight(sourceType, dynamicScore, item.raw.published_at)
    weightSum += weight

    sources.push({
      raw: item.raw,
      weight,
      snippet: item.raw.snippet ?? item.raw.title
    })
  }

  // 时间范围
  const pubTimes = group.map((g) => new Date(g.raw.published_at).getTime()).filter((t) => !Number.isNaN(t))
  const firstSeen = pubTimes.length ? new Date(Math.min(...pubTimes)).toISOString() : now
  const lastUpdated = pubTimes.length ? new Date(Math.max(...pubTimes)).toISOString() : now

  // summary: 拼接前 3 条 snippet
  const summary = sources
    .slice(0, 3)
    .map((s) => s.snippet)
    .join(' / ')
    .slice(0, 500)

  const candidate: EventCandidate = {
    id: `evt-${now}-${Math.random().toString(36).slice(2, 8)}`,
    signature: first.signature,
    title: first.canonicalTitle || first.raw.title,
    summary,
    sources,
    entities: first.entities,
    embedding: [], // embedding 不存 candidate (太大, 用时重算), 留空
    first_seen: firstSeen,
    last_updated: lastUpdated,
    source_count: sources.length,
    source_types: sourceTypes,
    confidence: 0 // 下面计算
  }

  candidate.confidence = computeConfidence(candidate)

  log.info('candidate built', {
    traceId,
    fn: 'buildCandidate',
    meta: {
      id: candidate.id,
      title: candidate.title,
      sourceCount: candidate.source_count,
      sourceTypes: candidate.source_types,
      confidence: candidate.confidence,
      avgWeight: weightSum / sources.length
    }
  })

  return candidate
}
