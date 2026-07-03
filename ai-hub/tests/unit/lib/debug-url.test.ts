import { describe, it, expect } from 'vitest'
import { parseDebugFlags, shouldLog } from '@/lib/debug-url'

describe('debug-url', () => {
  it('空 search 返回默认 (全关闭)', () => {
    const flags = parseDebugFlags('')
    expect(flags.modules).toEqual([])
    expect(flags.mocks.llm).toBe(false)
    expect(flags.mocks.sources).toBe(false)
    expect(flags.resetDb).toBe(false)
  })

  it('不带 ? 前缀也能解析', () => {
    const flags = parseDebugFlags('debug=M1a')
    expect(flags.modules).toEqual(['M1a'])
  })

  it('解析 ?debug=*', () => {
    const flags = parseDebugFlags('?debug=*')
    expect(flags.modules).toEqual(['*'])
  })

  it('解析多个模块 ?debug=M1a,M3,M5', () => {
    const flags = parseDebugFlags('?debug=M1a,M3,M5')
    expect(flags.modules).toEqual(['M1a', 'M3', 'M5'])
  })

  it('解析带空格的模块名 ?debug=M1a, M3', () => {
    const flags = parseDebugFlags('?debug=M1a, M3')
    expect(flags.modules).toEqual(['M1a', 'M3'])
  })

  it('解析 mock=llm', () => {
    const flags = parseDebugFlags('?mock=llm')
    expect(flags.mocks.llm).toBe(true)
    expect(flags.mocks.sources).toBe(false)
  })

  it('解析 mock=sources', () => {
    const flags = parseDebugFlags('?mock=sources')
    expect(flags.mocks.llm).toBe(false)
    expect(flags.mocks.sources).toBe(true)
  })

  it('解析 mock=llm,sources (multi-value)', () => {
    const flags = parseDebugFlags('?mock=llm,sources')
    expect(flags.mocks.llm).toBe(true)
    expect(flags.mocks.sources).toBe(true)
  })

  it('解析 mock=all', () => {
    const flags = parseDebugFlags('?mock=all')
    expect(flags.mocks.llm).toBe(true)
    expect(flags.mocks.sources).toBe(true)
  })

  it('解析 reset=db', () => {
    const flags = parseDebugFlags('?reset=db')
    expect(flags.resetDb).toBe(true)
  })

  it('reset=其他值 不触发', () => {
    const flags = parseDebugFlags('?reset=foo')
    expect(flags.resetDb).toBe(false)
  })

  it('组合解析 ?debug=*&mock=llm&reset=db', () => {
    const flags = parseDebugFlags('?debug=*&mock=llm&reset=db')
    expect(flags.modules).toEqual(['*'])
    expect(flags.mocks.llm).toBe(true)
    expect(flags.resetDb).toBe(true)
  })

  it('shouldLog 通配 *', () => {
    const flags = parseDebugFlags('?debug=*')
    expect(shouldLog('M1a', flags)).toBe(true)
    expect(shouldLog('M3', flags)).toBe(true)
    expect(shouldLog('anything', flags)).toBe(true)
  })

  it('shouldLog 指定模块', () => {
    const flags = parseDebugFlags('?debug=M1a,M3')
    expect(shouldLog('M1a', flags)).toBe(true)
    expect(shouldLog('M3', flags)).toBe(true)
    expect(shouldLog('M5', flags)).toBe(false)
  })

  it('空 flags 不 log', () => {
    const flags = parseDebugFlags('')
    expect(shouldLog('M1a', flags)).toBe(false)
  })
})
