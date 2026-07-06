import { describe, it, expect } from 'vitest'
import { parseArkResponse } from '@/lib/llm-ark/adapters/response'
import { ArkError } from '@/lib/llm-ark/adapters/types'

describe('llm-ark/adapters/response', () => {
  it('正常 Ark 响应 → ChatResponse (含 usage)', () => {
    const raw = {
      id: 'chatcmpl-xxx',
      model: 'doubao-seed-2-0-pro',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '你好, AI Hub' },
          finish_reason: 'stop'
        }
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 50,
        total_tokens: 150
      }
    }

    const parsed = parseArkResponse(raw, 'tr-test')
    expect(parsed.content).toBe('你好, AI Hub')
    expect(parsed.usage).toEqual({ input: 100, output: 50 })
    expect(parsed.raw).toBe(raw)
  })

  it('无 usage 字段时 usage=undefined', () => {
    const raw = {
      choices: [{ message: { content: 'hi' } }]
    }
    const parsed = parseArkResponse(raw)
    expect(parsed.content).toBe('hi')
    expect(parsed.usage).toBeUndefined()
  })

  it('usage 全为 0 时不输出 usage 字段', () => {
    const raw = {
      choices: [{ message: { content: 'hi' } }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    }
    const parsed = parseArkResponse(raw)
    expect(parsed.usage).toBeUndefined()
  })

  it('content 缺失/非字符串 → 默认空串 (不抛错)', () => {
    const raw1 = { choices: [{ message: {} }] }
    expect(parseArkResponse(raw1).content).toBe('')

    const raw2 = { choices: [{ message: { content: 42 } }] }
    expect(parseArkResponse(raw2).content).toBe('')

    const raw3 = { choices: [{ message: { content: null } }] }
    expect(parseArkResponse(raw3).content).toBe('')
  })

  it('choices 为空数组 → 抛 PARSE (含 traceId)', () => {
    expect(() => parseArkResponse({ choices: [] }, 'tr-1')).toThrow(ArkError)
    try {
      parseArkResponse({ choices: [] }, 'tr-abc')
    } catch (e) {
      expect(e).toBeInstanceOf(ArkError)
      expect((e as ArkError).code).toBe('PARSE')
      expect((e as ArkError).traceId).toBe('tr-abc')
    }
  })

  it('无效根结构 (非对象 / null) → PARSE', () => {
    expect(() => parseArkResponse(null)).toThrow(ArkError)
    expect(() => parseArkResponse('string')).toThrow(ArkError)
    expect(() => parseArkResponse(123)).toThrow(ArkError)
    expect(() => parseArkResponse([])).toThrow(ArkError)
  })

  it('含 error 字段的响应体 → PARSE (此处只校验形状, 错误由 errors.ts 处理)', () => {
    const raw = {
      error: { code: 'invalid_api_key', message: 'bad key' }
    }
    expect(() => parseArkResponse(raw)).toThrow(ArkError)
    try {
      parseArkResponse(raw)
    } catch (e) {
      expect((e as ArkError).code).toBe('PARSE')
    }
  })

  it('多余字段透传至 raw', () => {
    const raw = {
      id: 'x',
      created: 12345,
      object: 'chat.completion',
      custom_thing: ['a', 'b'],
      choices: [{ message: { content: 'ok' } }]
    }
    const parsed = parseArkResponse(raw)
    expect(parsed.raw).toBe(raw)
    expect((parsed.raw as Record<string, unknown>)['custom_thing']).toEqual(['a', 'b'])
  })
})
