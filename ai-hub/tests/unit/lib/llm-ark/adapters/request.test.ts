import { describe, it, expect } from 'vitest'
import { buildArkRequest, type ArkHttpRequest } from '@/lib/llm-ark/adapters/request'

function bodyOf(req: ArkHttpRequest): Record<string, unknown> {
  return JSON.parse(req.body) as Record<string, unknown>
}

describe('llm-ark/adapters/request', () => {
  it('基础 ChatRequest → 正确 url + body + headers', () => {
    const out = buildArkRequest(
      {
        model: 'doubao-seed-2-0-pro',
        system: '你是个摘要助手',
        messages: [{ role: 'user', content: '一句话总结' }]
      },
      'auto'
    )
    expect(out.url).toBe('/chat/completions')
    expect(out.headers['Content-Type']).toBe('application/json')

    const body = bodyOf(out)
    expect(body['model']).toBe('doubao-seed-2-0-pro')
    expect(body['max_tokens']).toBe(2048)
    expect(body['temperature']).toBe(0.7)
    expect(body['response_format']).toBeUndefined()

    const messages = body['messages'] as Array<{ role: string; content: string }>
    expect(messages).toHaveLength(2)
    expect(messages[0]).toEqual({ role: 'system', content: '你是个摘要助手' })
    expect(messages[1]).toEqual({ role: 'user', content: '一句话总结' })
  })

  it('req.model 为空字符串时回退到 defaultModel', () => {
    const out = buildArkRequest(
      {
        model: '',
        system: 'x',
        messages: [{ role: 'user', content: 'y' }]
      },
      'doubao-seed-2-0-mini'
    )
    expect(bodyOf(out)['model']).toBe('doubao-seed-2-0-mini')
  })

  it('req.model 全空白字符时回退到 defaultModel', () => {
    const out = buildArkRequest(
      {
        model: '   ',
        system: 'x',
        messages: [{ role: 'user', content: 'y' }]
      },
      'fallback-model'
    )
    expect(bodyOf(out)['model']).toBe('fallback-model')
  })

  it('jsonMode=true 时附加 response_format.json_object', () => {
    const out = buildArkRequest(
      {
        model: 'auto',
        system: 'x',
        messages: [{ role: 'user', content: 'y' }],
        jsonMode: true
      },
      'auto'
    )
    expect(bodyOf(out)['response_format']).toEqual({ type: 'json_object' })
  })

  it('自定义 maxTokens / temperature 被尊重', () => {
    const out = buildArkRequest(
      {
        model: 'auto',
        system: 'x',
        messages: [{ role: 'user', content: 'y' }],
        maxTokens: 4096,
        temperature: 0.2
      },
      'auto'
    )
    const body = bodyOf(out)
    expect(body['max_tokens']).toBe(4096)
    expect(body['temperature']).toBe(0.2)
  })

  it('多轮对话 messages 按 system → user → assistant 顺序', () => {
    const out = buildArkRequest(
      {
        model: 'auto',
        system: 'sys',
        messages: [
          { role: 'user', content: 'u1' },
          { role: 'assistant', content: 'a1' },
          { role: 'user', content: 'u2' }
        ]
      },
      'auto'
    )
    const messages = bodyOf(out)['messages'] as Array<{ role: string; content: string }>
    expect(messages).toHaveLength(4)
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
  })

  it('空 messages 数组仍产生 system + 0 条 user', () => {
    const out = buildArkRequest(
      {
        model: 'auto',
        system: 'sys',
        messages: []
      },
      'auto'
    )
    const messages = bodyOf(out)['messages'] as unknown[]
    expect(messages).toHaveLength(1)
  })
})
