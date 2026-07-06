import { describe, it, expect } from 'vitest'
import { parseMinimaxResponse, stripThinkingField } from '@/lib/llm-minimax/adapters/response'
import { MinimaxError } from '@/lib/llm-minimax/adapters/types'

describe('llm-minimax/adapters/response', () => {
  describe('parseMinimaxResponse', () => {
    it('正常 Minimax 响应 → ChatResponse', () => {
      const raw = {
        id: 'abc',
        model: 'MiniMax-M2.7',
        type: 'chat',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', name: 'assistant', content: '你好' },
            finish_reason: 'stop'
          }
        ],
        usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 },
        base_resp: { status_code: 0, status_msg: '' }
      }
      const out = parseMinimaxResponse(raw, 'tr-x')
      expect(out.content).toBe('你好')
      expect(out.usage).toEqual({ input: 100, output: 50 })
      expect(out.raw).toBe(raw)
    })

    it('无 usage 字段 → usage=undefined', () => {
      const raw = { choices: [{ message: { content: 'hi' } }] }
      const out = parseMinimaxResponse(raw)
      expect(out.usage).toBeUndefined()
    })

    it('usage 全 0 → usage=undefined', () => {
      const raw = {
        choices: [{ message: { content: 'x' } }],
        usage: { input_tokens: 0, output_tokens: 0 }
      }
      const out = parseMinimaxResponse(raw)
      expect(out.usage).toBeUndefined()
    })

    it('content 缺/非字符串 → 空串', () => {
      expect(parseMinimaxResponse({ choices: [{ message: {} }] }).content).toBe('')
      expect(parseMinimaxResponse({ choices: [{ message: { content: 42 } }] }).content).toBe('')
      expect(parseMinimaxResponse({ choices: [{ message: { content: null } }] }).content).toBe('')
    })

    it('含 thinking 字段不影响 content (透传给 raw)', () => {
      const raw = {
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'final answer',
              thinking: 'let me think...'
            }
          }
        ]
      }
      const out = parseMinimaxResponse(raw)
      expect(out.content).toBe('final answer')
      // raw 透传, 上层可读 thinking
      expect((out.raw as { choices: Array<{ message: { thinking?: string } }> }).choices[0].message.thinking).toBe('let me think...')
    })

    it('base_resp.status_code !== 0 → SERVER', () => {
      const raw = {
        choices: [{ message: { content: 'x' } }],
        base_resp: { status_code: 1001, status_msg: 'rate limited by Minimax' }
      }
      try {
        parseMinimaxResponse(raw)
      } catch (e) {
        expect(e).toBeInstanceOf(MinimaxError)
        expect((e as MinimaxError).code).toBe('SERVER')
        expect((e as MinimaxError).message).toContain('1001')
        expect((e as MinimaxError).message).toContain('rate limited')
        return
      }
      throw new Error('should throw')
    })

    it('choices 空数组 → PARSE', () => {
      expect(() => parseMinimaxResponse({ choices: [] })).toThrow(MinimaxError)
    })

    it('顶层 type=error → PARSE', () => {
      const raw = { type: 'error', error_msg: 'something failed' }
      try {
        parseMinimaxResponse(raw, 'tr-y')
      } catch (e) {
        expect((e as MinimaxError).code).toBe('PARSE')
        expect((e as MinimaxError).traceId).toBe('tr-y')
        return
      }
      throw new Error('should throw')
    })

    it('顶层含 error 对象 → PARSE', () => {
      const raw = { error: { code: 'token_expired', message: 'expired' } }
      try {
        parseMinimaxResponse(raw)
      } catch (e) {
        expect((e as MinimaxError).code).toBe('PARSE')
        return
      }
      throw new Error('should throw')
    })

    it('非对象根 → PARSE', () => {
      expect(() => parseMinimaxResponse(null)).toThrow(MinimaxError)
      expect(() => parseMinimaxResponse('oops')).toThrow(MinimaxError)
      expect(() => parseMinimaxResponse([])).toThrow(MinimaxError)
    })
  })

  describe('stripThinkingField', () => {
    it('移除每条 message.thinking', () => {
      const raw = {
        choices: [
          { message: { role: 'assistant', content: 'a', thinking: 'think1' } },
          { message: { role: 'assistant', content: 'b', thinking: 'think2' } }
        ]
      }
      const stripped = stripThinkingField(raw) as typeof raw
      expect(stripped.choices[0].message).not.toHaveProperty('thinking')
      expect(stripped.choices[1].message).not.toHaveProperty('thinking')
      expect(stripped.choices[0].message.content).toBe('a')
    })

    it('非数组 choices → 原样返回', () => {
      const raw = { choices: 'not array' }
      expect(stripThinkingField(raw)).toBe(raw)
    })

    it('非对象根 → 原样返回', () => {
      expect(stripThinkingField(null)).toBe(null)
      expect(stripThinkingField('x')).toBe('x')
    })

    it('无 thinking 字段 → 不破坏', () => {
      const raw = { choices: [{ message: { role: 'assistant', content: 'a' } }] }
      const stripped = stripThinkingField(raw) as typeof raw
      expect(stripped.choices[0].message).toEqual({ role: 'assistant', content: 'a' })
    })
  })
})
