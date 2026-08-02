// tests/unit/lib/llm-deepseek/sse.test.ts
// v1.1.43: SSE 行解析纯函数单测 (parseSSEDelta)

import { describe, it, expect } from 'vitest'
import { parseSSEDelta } from '@/lib/llm-deepseek/adapters/sse'

describe('parseSSEDelta', () => {
  it('response.output_text.delta 行 → 返回 delta 文本', () => {
    const line = 'data: {"type":"response.output_text.delta","delta":"本周要点"}'
    expect(parseSSEDelta(line)).toBe('本周要点')
  })

  it('delta 含 markdown 换行 (JSON 内 \n) → 原样返回', () => {
    const line = 'data: {"type":"response.output_text.delta","delta":"## 标题\\n内容"}'
    expect(parseSSEDelta(line)).toBe('## 标题\n内容')
  })

  it('response.created 事件 → null', () => {
    const line = 'data: {"type":"response.created","response":{"id":"resp_1"}}'
    expect(parseSSEDelta(line)).toBeNull()
  })

  it('response.output_text.done 事件 → null', () => {
    const line = 'data: {"type":"response.output_text.done","output_index":0}'
    expect(parseSSEDelta(line)).toBeNull()
  })

  it('response.completed 事件 (结束, 无 [DONE]) → null', () => {
    const line = 'data: {"type":"response.completed","response":{"id":"resp_1","status":"completed"}}'
    expect(parseSSEDelta(line)).toBeNull()
  })

  it('[DONE] 兼容行 → null', () => {
    expect(parseSSEDelta('data: [DONE]')).toBeNull()
  })

  it('空行 / 注释行 / 非 data 行 → null', () => {
    expect(parseSSEDelta('')).toBeNull()
    expect(parseSSEDelta('   ')).toBeNull()
    expect(parseSSEDelta(': keep-alive ping')).toBeNull()
    expect(parseSSEDelta('event: response.output_text.delta')).toBeNull()
    expect(parseSSEDelta('foo bar')).toBeNull()
  })

  it('data: 前缀后 JSON 解析失败 → null', () => {
    expect(parseSSEDelta('data: {broken json')).toBeNull()
    expect(parseSSEDelta('data:')).toBeNull()
  })

  it('type 匹配但 delta 非字符串 → null', () => {
    expect(parseSSEDelta('data: {"type":"response.output_text.delta","delta":123}')).toBeNull()
    expect(parseSSEDelta('data: {"type":"response.output_text.delta"}')).toBeNull()
  })

  it('含 \\r 的 CRLF 行 (trim 后) 也能解析', () => {
    const line = 'data: {"type":"response.output_text.delta","delta":"ok"}\r'
    expect(parseSSEDelta(line)).toBe('ok')
  })

  it('data: 前缀带前导空格 → null (SSE 规范: 字段名需行首)', () => {
    expect(parseSSEDelta(' data: {"type":"response.output_text.delta","delta":"x"}')).toBeNull()
  })
})
