// src/lib/debug-logger.ts
// 集中式结构化日志 (PRD v1.4 §10.5.1 + M0-bootstrap §4.1)
// ⭐ 所有模块禁止 console.log, 必须用 createLogger

import { shouldLogModule } from './debug-flags'

type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogContext {
  module: string
  traceId?: string
  fn?: string
  meta?: Record<string, unknown>
}

export interface LogEntry extends LogContext {
  timestamp: string // ISO 8601
  level: LogLevel
  message: string
}

export interface Logger {
  debug(msg: string, ctx?: Omit<LogContext, 'module'>): void
  info(msg: string, ctx?: Omit<LogContext, 'module'>): void
  warn(msg: string, ctx?: Omit<LogContext, 'module'>): void
  error(msg: string, ctx?: Omit<LogContext, 'module'>): void
}

const MAX_LOGS = 200 // 环形覆盖上限
const KEY_PREFIX = 'ai-hub:logs:'

function loadLogs(module: string): LogEntry[] {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + module)
    return raw ? (JSON.parse(raw) as LogEntry[]) : []
  } catch {
    return []
  }
}

function saveLogs(module: string, logs: LogEntry[]): void {
  try {
    localStorage.setItem(KEY_PREFIX + module, JSON.stringify(logs))
  } catch {
    // quota 满,静默丢弃
  }
}

function pushLog(entry: LogEntry): void {
  const logs = loadLogs(entry.module)
  logs.unshift(entry)
  if (logs.length > MAX_LOGS) logs.length = MAX_LOGS
  saveLogs(entry.module, logs)
}

/** warn/error 始终输出; debug/info 受 ?debug= 开关控制 */
function shouldOutput(module: string, level: LogLevel): boolean {
  if (level === 'warn' || level === 'error') return true
  return shouldLogModule(module)
}

function formatEntry(entry: LogEntry): string {
  const prefix = `[${entry.timestamp}] [${entry.level.toUpperCase()}] [${entry.module}]`
  const traceTail = entry.traceId ? ` [${entry.traceId}]` : ''
  const fnTail = entry.fn ? ` (${entry.fn})` : ''
  const metaStr = entry.meta ? ' ' + JSON.stringify(entry.meta) : ''
  return `${prefix}${traceTail} ${entry.message}${fnTail}${metaStr}`
}

/**
 * 创建模块专属 logger
 * @param module - 模块标识, 如 'M1a' / 'M3' / 'M0-home'
 * @example
 * const log = createLogger('M1a')
 * log.info('classify start', { traceId, fn: 'classify', meta: { count: 10 } })
 */
export function createLogger(module: string): Logger {
  function log(level: LogLevel, msg: string, ctx?: Omit<LogContext, 'module'>): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      module,
      message: msg,
      ...ctx
    }
    pushLog(entry)
    if (shouldOutput(module, level)) {
      const text = formatEntry(entry)
      // logger 是 console 的唯一合法使用者 (eslint.config.js 已豁免)
      if (level === 'error') console.error(text)
      else if (level === 'warn') console.warn(text)
      else console.log(text)
    }
  }

  return {
    debug: (msg, ctx) => log('debug', msg, ctx),
    info: (msg, ctx) => log('info', msg, ctx),
    warn: (msg, ctx) => log('warn', msg, ctx),
    error: (msg, ctx) => log('error', msg, ctx)
  }
}

/** 读取某模块的日志条目 (DebugPanel 用) */
export function getLogs(module: string): LogEntry[] {
  return loadLogs(module)
}

/** 清空某模块的日志 */
export function clearLogs(module: string): void {
  try {
    localStorage.removeItem(KEY_PREFIX + module)
  } catch {
    // ignore
  }
}

/** 清空所有模块的日志 */
export function clearAllLogs(): void {
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k?.startsWith(KEY_PREFIX)) keys.push(k)
  }
  keys.forEach((k) => localStorage.removeItem(k))
}
