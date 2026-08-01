// src/lib/prefetch.ts
// v1.1.17 (2026-08-01): 服务端预抓取数据合并 (方案: 宝塔计划任务跑 scripts/prefetch.mjs → dist/prefetch/events.json)
//
// 设计要点:
// - 服务端每天 03:00 预抓取 (无浏览器依赖), 前端打开页面 fetch 合并进 IndexedDB
// - 与手动抓取的关系: 服务端数据 = "今日基线"; 有新鲜预抓数据 → BriefView 跳过 stale 自动抓 (省 LLM 配额)
// - 合并复用 upsertEventsBySignature (同 signature 覆盖, 不产生重复事件)
// - dev / 未部署 / 文件缺失 → 静默降级 (不阻塞主流程)
//
// 数据契约 (scripts/prefetch.mjs 输出):
//   { generated_at: string, duration_ms: number, events: Event[] }

import type { Event } from '@/types/event'
import { upsertEventsBySignature } from './storage-cache'
import { createLogger } from './debug-logger'

const log = createLogger('M8-prefetch')

export interface PrefetchResult {
  /** 是否成功合并 (events 已写入 IndexedDB) */
  merged: boolean
  /** 未合并原因: fresh=已合并 / stale=文件旧 (>24h) / missing=无文件 / error=请求失败 */
  reason: 'fresh' | 'stale' | 'missing' | 'error'
  /** 文件里的事件数 (调试用) */
  eventCount: number
}

/** 预抓取文件路径 (生产 42807 静态托管 dist 直接可访问; dev 无文件 → 404 降级) */
const PREFETCH_URL = '/prefetch/events.json'

/** 预抓取数据有效期: 超过 24h 视为过期 (不合并, 等用户手动抓) */
const PREFETCH_TTL_MS = 24 * 60 * 60 * 1000

/**
 * 拉取并合并服务端预抓取数据
 * - 文件新鲜 (generated_at 24h 内) → upsertEventsBySignature 合并 → merged=true
 * - 文件过期 → 跳过 (reason='stale')
 * - 404/网络错/解析错 → 静默降级 (reason='missing'/'error')
 *
 * @param fetchImpl 可注入 fetch (测试用), 默认全局 fetch
 */
export async function fetchPrefetchEvents(
  fetchImpl: typeof fetch = fetch
): Promise<PrefetchResult> {
  try {
    const res = await fetchImpl(PREFETCH_URL, { cache: 'no-store' })
    if (res.status === 404 || res.status === 403) {
      log.info('prefetch file missing', { meta: { status: res.status } })
      return { merged: false, reason: 'missing', eventCount: 0 }
    }
    if (!res.ok) {
      log.warn('prefetch fetch failed', { meta: { status: res.status } })
      return { merged: false, reason: 'error', eventCount: 0 }
    }

    // v1.1.21: SPA fallback 防护 — dev vite / prod nginx 对不存在路径返回 200 + index.html (HTML 非 JSON)
    // 先取 text 校验以 "{" 开头, HTML/空响应一律按 missing 降级 (不再 JSON.parse 报错刷日志)
    const text = await res.text()
    const trimmed = text.trimStart()
    if (!trimmed.startsWith('{')) {
      log.info('prefetch file missing (non-JSON response)', {
        meta: { status: res.status, firstChars: trimmed.slice(0, 40) }
      })
      return { merged: false, reason: 'missing', eventCount: 0 }
    }

    const data = JSON.parse(trimmed) as {
      generated_at?: string
      events?: Event[]
    }
    const events = Array.isArray(data.events) ? data.events : []
    if (events.length === 0) {
      return { merged: false, reason: 'missing', eventCount: 0 }
    }

    // 新鲜度: generated_at 缺失按过期处理
    const generatedAt = data.generated_at
    if (!generatedAt || Date.now() - new Date(generatedAt).getTime() > PREFETCH_TTL_MS) {
      log.info('prefetch data stale, skip', { meta: { generated_at: generatedAt, count: events.length } })
      return { merged: false, reason: 'stale', eventCount: events.length }
    }

    await upsertEventsBySignature(events)
    log.info('prefetch merged', { meta: { count: events.length, generated_at: generatedAt } })
    return { merged: true, reason: 'fresh', eventCount: events.length }
  } catch (err) {
    // dev 环境无预抓文件 / 网络错 → 静默降级
    log.warn('prefetch failed, skip', { meta: { error: String(err) } })
    return { merged: false, reason: 'error', eventCount: 0 }
  }
}
