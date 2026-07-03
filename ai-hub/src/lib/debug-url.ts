// src/lib/debug-url.ts
// URL 调试参数解析 (?debug=* / ?mock=llm / ?reset=db)
// PRD v1.4 §10.6 + M0-bootstrap §4.4

export interface DebugFlags {
  /** ['*'] = 全开, ['M1a', 'M3'] = 指定模块, [] = 关闭 */
  modules: string[]
  mocks: { llm?: boolean; sources?: boolean }
  resetDb: boolean
}

/**
 * 解析 URL search string 为 DebugFlags
 * @param search - URL 查询串, 如 '?debug=M1a,M3&mock=llm&reset=db' 或 'debug=M1a'
 */
export function parseDebugFlags(search: string): DebugFlags {
  const clean = search.startsWith('?') ? search.slice(1) : search
  const params = new URLSearchParams(clean)

  const debugParam = params.get('debug') ?? ''
  const modules: string[] =
    debugParam === '*'
      ? ['*']
      : debugParam === ''
        ? []
        : debugParam
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)

  const mockParam = params.get('mock') ?? ''
  return {
    modules,
    mocks: {
      llm: mockParam.includes('llm') || mockParam === 'all',
      sources: mockParam.includes('sources') || mockParam === 'all'
    },
    resetDb: params.get('reset') === 'db'
  }
}

/**
 * 判断指定模块是否应输出日志
 * @param module - 模块名, 如 'M1a'
 * @param flags - 当前 DebugFlags
 */
export function shouldLog(module: string, flags: DebugFlags): boolean {
  if (flags.modules.includes('*')) return true
  return flags.modules.includes(module)
}
