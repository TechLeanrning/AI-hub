import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMinimaxProvider } from '@/lib/llm-minimax'
import { MinimaxError } from '@/lib/llm-minimax/adapters/types'

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: init.headers
  })
}

function makeProvider(impl: typeof fetch, overrides?: Record<string, unknown>) {
  return createMinimaxProvider({
    apiKey: 'test-key',
    baseUrl: 'https://test.minimax.local',
    defaultModel: 'MiniMax-M2.7',
    fetchImpl: impl,
    timeoutMs: 200,
    maxTokensDefault: 1024,
    ...overrides
  })
}

/**
 * 保留 fetch 入参签名的 vi.fn 包装, 使 mock.calls[i] 为 [input, init?] 元组
 * (裸 fetchMock(async () => ...) 会被推断成零参签名, mock.calls[i] 变成空元组)
 */
function fetchMock(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return vi.fn(impl)
}

describe('llm-minimax/client 集成', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  describe('基础 chat', () => {
    it('正常 fetch → ChatResponse (含 usage, name 字段)', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse(
          {
            choices: [{ message: { role: 'assistant', name: 'assistant', content: 'ok' } }],
            usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 }
          },
          { status: 200 }
        )
      )
      const provider = makeProvider(fetchImpl)
      const res = await provider.chat({
        model: 'MiniMax-M2.7',
        system: 'sys',
        messages: [{ role: 'user', content: 'hi' }]
      })
      expect(res.content).toBe('ok')
      expect(res.usage).toEqual({ input: 10, output: 5 })

      const init = fetchImpl.mock.calls[0][1] as RequestInit
      expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-key')
      const body = JSON.parse(init.body as string)
      expect(body['model']).toBe('MiniMax-M2.7')
      expect(body['messages'][0]).toEqual({ role: 'system', name: 'system', content: 'sys' })
    })

    it('缺省 model 用 defaultModel', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse({ choices: [{ message: { content: 'ok' } }] }, { status: 200 })
      )
      const provider = makeProvider(fetchImpl)
      await provider.chat({ model: '', system: 's', messages: [{ role: 'user', content: 'u' }] })
      const body = JSON.parse((fetchImpl.mock.calls[0][1] as RequestInit).body as string)
      expect(body['model']).toBe('MiniMax-M2.7')
    })

    it('401 + body 子码=token_expired → 自动 refresh + 重试成功', async () => {
      let callCount = 0
      const fetchImpl = fetchMock(async () => {
        callCount++
        if (callCount === 1) {
          // 第一次: TOKEN_EXPIRED 错误
          return jsonResponse(
            { error: { code: 'token_expired', message: 'please refresh' } },
            { status: 401 }
          )
        }
        // 第二次: 成功
        return jsonResponse(
          { choices: [{ message: { content: 'after refresh' } }] },
          { status: 200 }
        )
      })

      const provider = makeProvider(fetchImpl)
      const res = await provider.chat({
        model: 'm',
        system: 's',
        messages: [{ role: 'user', content: 'u' }]
      })
      expect(res.content).toBe('after refresh')
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    it('401 + body code=invalid_api_key → AUTH (无 refresh 重试)', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse(
          { error: { code: 'invalid_api_key', message: 'bad key' } },
          { status: 401 }
        )
      )
      const provider = makeProvider(fetchImpl)
      await expect(
        provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      ).rejects.toMatchObject({ code: 'AUTH' })
      // 只有 1 次调用 (不重试 invalid_api_key)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })

    it('429 → RATE_LIMIT + retryAfter', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse({ error: { message: 'tpm' } }, { status: 429, headers: { 'Retry-After': '30' } })
      )
      const provider = makeProvider(fetchImpl)
      try {
        await provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      } catch (e) {
        expect((e as MinimaxError).code).toBe('RATE_LIMIT')
        expect((e as MinimaxError).retryAfter).toBe(30)
        return
      }
      throw new Error('should throw')
    })

    it('500 → SERVER', async () => {
      const fetchImpl = fetchMock(async () => jsonResponse({ error: { message: 'oops' } }, { status: 500 }))
      const provider = makeProvider(fetchImpl)
      await expect(
        provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      ).rejects.toMatchObject({ code: 'SERVER' })
    })

    it('base_resp.status_code=1001 → SERVER (软错误)', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse(
          {
            choices: [{ message: { content: 'x' } }],
            base_resp: { status_code: 1001, status_msg: 'minimax biz error' }
          },
          { status: 200 }
        )
      )
      const provider = makeProvider(fetchImpl)
      await expect(
        provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      ).rejects.toMatchObject({ code: 'SERVER' })
    })

    it('200 + 非对象响应 → PARSE', async () => {
      const fetchImpl = fetchMock(async () => new Response('garbage', { status: 200 }))
      const provider = makeProvider(fetchImpl)
      await expect(
        provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      ).rejects.toMatchObject({ code: 'PARSE' })
    })

    it('fetch reject → NETWORK', async () => {
      const fetchImpl = fetchMock(async () => {
        throw new Error('network down')
      })
      const provider = makeProvider(fetchImpl)
      await expect(
        provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      ).rejects.toMatchObject({ code: 'NETWORK' })
    })

    it('超时 → NETWORK 含 ms', async () => {
      const fetchImpl = fetchMock(async (_url, init) => {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          })
        })
      })
      const provider = makeProvider(fetchImpl, { timeoutMs: 50 })
      try {
        await provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      } catch (e) {
        expect((e as MinimaxError).code).toBe('NETWORK')
        expect((e as MinimaxError).message).toContain('50ms')
        return
      }
      throw new Error('should throw')
    })

    it('缺 API key → AUTH', async () => {
      const fetchImpl = fetchMock(async () => {
        throw new Error('should not call')
      })
      const provider = createMinimaxProvider({
        apiKey: '',
        baseUrl: 'https://test.minimax.local',
        fetchImpl,
        timeoutMs: 200
      })
      await expect(
        provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      ).rejects.toMatchObject({ code: 'AUTH' })
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('search', () => {
    it('正常 search → 返回 SearchResult[]', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse(
          {
            choices: [
              {
                message: {
                  content: JSON.stringify([
                    { title: 't1', url: 'https://u1', snippet: 's1' },
                    { title: 't2', url: 'https://u2', snippet: 's2' }
                  ])
                }
              }
            ]
          },
          { status: 200 }
        )
      )
      const provider = makeProvider(fetchImpl)
      const out = await provider.search?.({ query: 'Anthropic 发布' })
      expect(out).toBeDefined()
      expect(out).toHaveLength(2)
      expect(out![0].title).toBe('t1')

      // 校验 chat body: jsonMode + system 是搜索 prompt
      const body = JSON.parse((fetchImpl.mock.calls[0][1] as RequestInit).body as string)
      expect(body['response_format']).toEqual({ type: 'json_object' })
      expect(body['messages'][0].content).toContain('搜索')
    })

    it('search 返回非 JSON → []', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse(
          { choices: [{ message: { content: 'no JSON here' } }] },
          { status: 200 }
        )
      )
      const provider = makeProvider(fetchImpl)
      const out = await provider.search?.({ query: 'q' })
      expect(out).toEqual([])
    })

    it('maxResults 截断', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse(
          {
            choices: [
              {
                message: {
                  content: JSON.stringify(
                    Array.from({ length: 5 }, (_, i) => ({
                      title: `t${i}`,
                      url: `https://u${i}`,
                      snippet: `s${i}`
                    }))
                  )
                }
              }
            ]
          },
          { status: 200 }
        )
      )
      const provider = makeProvider(fetchImpl)
      const out = await provider.search?.({ query: 'q', maxResults: 2 })
      expect(out).toHaveLength(2)
    })
  })

  describe('日志落地', () => {
    it('401 → log warn M1b', async () => {
      const fetchImpl = fetchMock(async () =>
        jsonResponse({ error: { message: 'x' } }, { status: 401 })
      )
      const provider = makeProvider(fetchImpl)
      await expect(
        provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      ).rejects.toBeInstanceOf(MinimaxError)
      const raw = localStorage.getItem('ai-hub:logs:M1b')
      expect(raw).toBeTruthy()
    })
  })
})
