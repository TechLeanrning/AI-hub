// tests/unit/lib/llm-deepseek/client.test.ts
// v1.1.25: DeepSeek Responses API HTTP 客户端测试 (chat + search)
// mock 策略: vi.stubGlobal('fetch') — 客户端用 globalThis.fetch

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createDeepSeekChatImpl, createDeepSeekSearchImpl } from '@/lib/llm-deepseek/client'
import { DeepSeekError } from '@/lib/llm-deepseek/adapters/types'

const KEY = 'sk-test-123'
const BASE = 'https://api.deepseek.com'

function mockFetchOnce(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  }))
}

function mockFetchError(err: Error) {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(err))
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createDeepSeekChatImpl', () => {
  it('chat: POST /v1/responses + Bearer key + Responses body → 解析 content/usage', async () => {
    mockFetchOnce(200, {
      id: 'resp_1',
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"ok":1}' }] }],
      usage: { input_tokens: 10, output_tokens: 5 }
    })
    const chat = createDeepSeekChatImpl({ apiKey: KEY, baseUrl: BASE }, undefined)
    const res = await chat({
      model: 'deepseek-v4-flash',
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 2000
    })

    const fetchMock = vi.mocked(globalThis.fetch)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.deepseek.com/v1/responses')
    expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`)
    const body = JSON.parse(init!.body as string)
    expect(body.model).toBe('deepseek-v4-flash')
    expect(body.instructions).toBe('sys')
    expect(body.input).toEqual([{ role: 'user', content: 'hi' }])
    expect(body.max_output_tokens).toBe(2000)

    expect(res.content).toBe('{"ok":1}')
    expect(res.usage).toEqual({ input: 10, output: 5 })
  })

  it('缺 apiKey → 抛 DeepSeekError AUTH', async () => {
    const chat = createDeepSeekChatImpl({ apiKey: '', baseUrl: BASE }, undefined)
    await expect(chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'AUTH',
      status: 401
    })
  })

  it('HTTP 401 → AUTH 错误', async () => {
    mockFetchOnce(401, { error: { message: 'invalid api key', code: 'invalid_api_key' } })
    const chat = createDeepSeekChatImpl({ apiKey: KEY, baseUrl: BASE }, undefined)
    await expect(chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'AUTH',
      status: 401
    })
  })

  it('HTTP 429 → RATE_LIMIT + retryAfter 提取', async () => {
    mockFetchOnce(429, { error: { message: 'rate limited', code: 'rate_limit_exceeded: 5' } })
    const chat = createDeepSeekChatImpl({ apiKey: KEY, baseUrl: BASE }, undefined)
    const err = await chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'x' }] }).catch((e) => e) as DeepSeekError
    expect(err.code).toBe('RATE_LIMIT')
    expect(err.retryAfter).toBe(5)
  })

  it('HTTP 500 → SERVER 错误', async () => {
    mockFetchOnce(500, { error: { message: 'server error' } })
    const chat = createDeepSeekChatImpl({ apiKey: KEY, baseUrl: BASE }, undefined)
    await expect(chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'SERVER',
      status: 500
    })
  })

  it('网络错误 → NETWORK', async () => {
    mockFetchError(new TypeError('Failed to fetch'))
    const chat = createDeepSeekChatImpl({ apiKey: KEY, baseUrl: BASE }, undefined)
    await expect(chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'NETWORK'
    })
  })
})

describe('createDeepSeekSearchImpl', () => {
  it('search: 显式 web_search_call input item + 提取 results', async () => {
    mockFetchOnce(200, {
      id: 'resp_1',
      status: 'completed',
      output: [
        {
          type: 'web_search_call',
          id: 'ws_1',
          status: 'completed',
          results: [
            { title: 'A', url: 'https://a.com', content: '内容A' },
            { title: 'B', url: 'https://b.com', snippet: '内容B' }
          ]
        }
      ],
      usage: { input_tokens: 100, output_tokens: 50 }
    })
    const search = createDeepSeekSearchImpl({ apiKey: KEY, baseUrl: BASE }, undefined)
    const results = await search({ query: 'AI 新闻', maxResults: 1 })

    const fetchMock = vi.mocked(globalThis.fetch)
    const body = JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)
    expect(body.model).toBe('deepseek-v4-flash')
    expect(body.input).toEqual([{ type: 'web_search_call', query: 'AI 新闻' }])
    expect(body.max_output_tokens).toBe(500)
    expect(body.reasoning).toEqual({ effort: 'none' })  // v1.1.28: search 关闭 thinking (防挂起)

    expect(results).toHaveLength(1) // maxResults 截断
    expect(results[0]!.title).toBe('A')
    expect(results[0]!.snippet).toBe('内容A')
  })

  it('search HTTP 失败 → 抛 DeepSeekError (由上层 safeCall 兜底)', async () => {
    mockFetchOnce(500, { error: { message: 'boom' } })
    const search = createDeepSeekSearchImpl({ apiKey: KEY, baseUrl: BASE }, undefined)
    await expect(search({ query: 'q' })).rejects.toMatchObject({ code: 'SERVER' })
  })
})
