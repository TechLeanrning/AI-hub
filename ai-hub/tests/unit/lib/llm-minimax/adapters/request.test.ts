import { describe, it, expect } from 'vitest'
import { buildMinimaxRequest, type MinimaxHttpRequest } from '@/lib/llm-minimax/adapters/request'

function bodyOf(req: MinimaxHttpRequest): Record<string, unknown> {
  return JSON.parse(req.body) as Record<string, unknown>
}

function messagesOf(req: MinimaxHttpRequest): Array<{ role: string; name: string; content: string }> {
  return bodyOf(req)['messages'] as Array<{ role: string; name: string; content: string }>
}

describe('llm-minimax/adapters/request', () => {
  it('基础 ChatRequest → Minimax 格式 (带 name 字段)', () => {
    const out = buildMinimaxRequest(
      {
        model: 'MiniMax-M2.7',
        system: 'sys',
        messages: [{ role: 'user', content: 'hi' }]
      },
      'MiniMax-M2.7',
      4096
    )
    expect(out.url).toBe('/v1/text/chatcompletion_v2')
    expect(out.headers['Content-Type']).toBe('application/json')

    const body = bodyOf(out)
    expect(body['model']).toBe('MiniMax-M2.7')
    expect(body['max_tokens']).toBe(4096)
    expect(body['temperature']).toBe(0.7)
    expect(body['response_format']).toBeUndefined()

    const messages = messagesOf(out)
    expect(messages).toHaveLength(2)
    expect(messages[0]).toEqual({ role: 'system', name: 'system', content: 'sys' })
    expect(messages[1]).toEqual({ role: 'user', name: 'user', content: 'hi' })
  })

  it('req.model 为空时回退到 defaultModel', () => {
    const out = buildMinimaxRequest(
      { model: '', system: 's', messages: [{ role: 'user', content: 'u' }] },
      'fallback-model',
      4096
    )
    expect(bodyOf(out)['model']).toBe('fallback-model')
  })

  it('req.model 纯空白 → 回退 defaultModel', () => {
    const out = buildMinimaxRequest(
      { model: '   ', system: 's', messages: [{ role: 'user', content: 'u' }] },
      'fb',
      4096
    )
    expect(bodyOf(out)['model']).toBe('fb')
  })

  it('jsonMode=true → response_format.json_object', () => {
    const out = buildMinimaxRequest(
      { model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }], jsonMode: true },
      'm',
      4096
    )
    expect(bodyOf(out)['response_format']).toEqual({ type: 'json_object' })
  })

  it('自定义 maxTokens / temperature 优先', () => {
    const out = buildMinimaxRequest(
      {
        model: 'm',
        system: 's',
        messages: [{ role: 'user', content: 'u' }],
        maxTokens: 8192,
        temperature: 0.2
      },
      'm',
      1024
    )
    expect(bodyOf(out)['max_tokens']).toBe(8192)
    expect(bodyOf(out)['temperature']).toBe(0.2)
  })

  it('maxTokens 缺省 → 用 maxTokensDefault 参数', () => {
    const out = buildMinimaxRequest(
      { model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] },
      'm',
      12345
    )
    expect(bodyOf(out)['max_tokens']).toBe(12345)
  })

  it('user / assistant 都带 name 字段 (Messages 风格)', () => {
    const out = buildMinimaxRequest(
      {
        model: 'm',
        system: 'sys',
        messages: [
          { role: 'user', content: 'u1' },
          { role: 'assistant', content: 'a1' },
          { role: 'user', content: 'u2' }
        ]
      },
      'm',
      4096
    )
    expect(messagesOf(out).map((m) => ({ role: m.role, name: m.name }))).toEqual([
      { role: 'system', name: 'system' },
      { role: 'user', name: 'user' },
      { role: 'assistant', name: 'assistant' },
      { role: 'user', name: 'user' }
    ])
  })

  it('空 messages 仍然含 system', () => {
    const out = buildMinimaxRequest(
      { model: 'm', system: 's', messages: [] },
      'm',
      4096
    )
    expect(messagesOf(out)).toHaveLength(1)
  })
})
