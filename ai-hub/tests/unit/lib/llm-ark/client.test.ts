import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createArkProvider } from '@/lib/llm-ark'
import { ArkError } from '@/lib/llm-ark/adapters/types'

/**
 * 为 fetch 构造 Response + Body
 */
function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: init.headers
  })
}

/**
 * 构造带自定义 fetch 的 provider
 */
function makeProvider(impl: typeof fetch, overrides?: Record<string, unknown>) {
  return createArkProvider({
    apiKey: 'test-key',
    baseUrl: 'https://test.ark.local/v3',
    defaultModel: 'test-model',
    fetchImpl: impl,
    timeoutMs: 200,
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

describe('llm-ark/client 集成', () => {
  beforeEach(() => {
    // safeCall / logger 会落地日志到 localStorage; setup.ts 全局 afterEach 已清
    localStorage.clear()
  })

  it('正常 fetch → 返回 ChatResponse (含 usage)', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({
        choices: [{ message: { content: 'ok' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      }, { status: 200 })
    )
    const provider = makeProvider(fetchImpl)
    const res = await provider.chat({
      model: 'doubao-seed-2-0-pro',
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }]
    })
    expect(res.content).toBe('ok')
    expect(res.usage).toEqual({ input: 10, output: 5 })

    const call = fetchImpl.mock.calls[0]
    expect(call[0]).toContain('/chat/completions')
    const init = call[1] as RequestInit
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-key')
    const body = JSON.parse(init.body as string)
    expect(body['model']).toBe('doubao-seed-2-0-pro')
  })

  it('缺省 model 时用 defaultModel', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ choices: [{ message: { content: 'ok' } }] }, { status: 200 })
    )
    const provider = makeProvider(fetchImpl)
    await provider.chat({
      model: '',
      system: 's',
      messages: [{ role: 'user', content: 'u' }]
    })
    const body = JSON.parse((fetchImpl.mock.calls[0][1] as RequestInit).body as string)
    expect(body['model']).toBe('test-model')
  })

  it('401 → 抛 ArkError(AUTH, status=401)', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ error: { code: 'invalid_api_key', message: 'bad key' } }, { status: 401 })
    )
    const provider = makeProvider(fetchImpl)
    await expect(
      provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
    ).rejects.toMatchObject({
      name: 'ArkError',
      code: 'AUTH',
      status: 401
    })
  })

  it('429 → 抛 ArkError(RATE_LIMIT, retryAfter=秒)', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ error: { message: 'tpm' } }, { status: 429, headers: { 'Retry-After': '12' } })
    )
    const provider = makeProvider(fetchImpl)
    try {
      await provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
      throw new Error('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(ArkError)
      expect((e as ArkError).code).toBe('RATE_LIMIT')
      expect((e as ArkError).status).toBe(429)
      expect((e as ArkError).retryAfter).toBe(12)
    }
  })

  it('500 → 抛 ArkError(SERVER)', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse({ error: { message: 'oops' } }, { status: 500 }))
    const provider = makeProvider(fetchImpl)
    await expect(
      provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
    ).rejects.toMatchObject({ code: 'SERVER', status: 500 })
  })

  it('200 但 JSON 异常 → PARSE', async () => {
    const fetchImpl = fetchMock(async () =>
      new Response('not json', { status: 200, headers: { 'Content-Type': 'application/json' } })
    )
    const provider = makeProvider(fetchImpl)
    await expect(
      provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
    ).rejects.toMatchObject({ code: 'PARSE' })
  })

  it('200 但无 choices → PARSE', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse({ choices: [] }, { status: 200 }))
    const provider = makeProvider(fetchImpl)
    await expect(
      provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
    ).rejects.toMatchObject({ code: 'PARSE' })
  })

  it('fetch reject (网络挂) → ArkError(NETWORK)', async () => {
    const fetchImpl = fetchMock(async () => {
      throw new Error('network down')
    })
    const provider = makeProvider(fetchImpl)
    await expect(
      provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
    ).rejects.toMatchObject({ code: 'NETWORK' })
  })

  it('超时 (AbortError) → ArkError(NETWORK, 含 timeoutMs)', async () => {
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
      throw new Error('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(ArkError)
      expect((e as ArkError).code).toBe('NETWORK')
      expect((e as ArkError).message).toContain('50ms')
    }
  })

  it('错误通过 logger 落地为 warn/error 日志 (关键路径, 不被 safeCall 吞)', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ error: { message: 'bad' } }, { status: 401 })
    )
    const provider = makeProvider(fetchImpl)
    await expect(
      provider.chat({ model: 'm', system: 's', messages: [{ role: 'user', content: 'u' }] })
    ).rejects.toBeInstanceOf(ArkError)
    // 401 触发 doChat 内的 log.warn, 应落地到 localStorage['ai-hub:logs:M1a']
    const raw = localStorage.getItem('ai-hub:logs:M1a')
    expect(raw).toBeTruthy()
    const logs = JSON.parse(raw as string) as Array<{ level: string; message: string }>
    expect(logs.some((l) => l.level === 'warn')).toBe(true)
  })
})

// === v1.1.1: createArkSearchImpl (豆包 web_search 端点) ===

describe('llm-ark/client search (豆包 web_search)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('始终有 search 方法 (无需 botId, 共用 ark apiKey)', () => {
    const p = createArkProvider({ apiKey: 'k', baseUrl: 'https://x' })
    expect(typeof p.search).toBe('function')
  })

  it('POST /search_api/web_search 带 Bearer auth + Query/SearchType/Count body', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({
        results: [
          { title: 'r1', url: 'https://r1.com', content: 's1' }
        ]
      }, { status: 200 })
    )
    const p = createArkProvider({
      apiKey: 'k',
      baseUrl: 'https://x',
      fetchImpl,
      timeoutMs: 500
    })
    expect(typeof p.search).toBe('function')
    const res = await p.search!({ query: 'GPT-5', maxResults: 5 })
    expect(res).toHaveLength(1)
    expect(res[0]).toEqual({ title: 'r1', url: 'https://r1.com', snippet: 's1' })

    const call = fetchImpl.mock.calls[0]
    expect(call[0]).toContain('/search_api/web_search')
    const init = call[1] as RequestInit
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer k')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    const body = JSON.parse(init.body as string)
    expect(body['Query']).toBe('GPT-5')
    expect(body['SearchType']).toBe('web')
    expect(body['Count']).toBe(10)  // 默认 10
    expect(body['Filter']['NeedContent']).toBe(true)
    expect(body['Filter']['NeedUrl']).toBe(true)
    expect(body['NeedSummary']).toBe(true)
    expect(body['QueryControl']['QueryRewrite']).toBe(false)
  })

  it('dev 模式 → URL 走 vite proxy /api/ark/search/...', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ results: [] }, { status: 200 })
    )
    const p = createArkProvider({
      apiKey: 'k',
      baseUrl: '/api/ark/api/plan/v3',  // dev 路径
      fetchImpl
    })
    await p.search!({ query: 'q' })
    const call = fetchImpl.mock.calls[0]
    expect(call[0]).toBe('/api/ark/search/search_api/web_search')
  })

  it('prod 模式 → URL 直连 open.feedcoopapi.com', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ results: [] }, { status: 200 })
    )
    const p = createArkProvider({
      apiKey: 'k',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',  // prod
      fetchImpl
    })
    await p.search!({ query: 'q' })
    const call = fetchImpl.mock.calls[0]
    expect(call[0]).toBe('https://open.feedcoopapi.com/search_api/web_search')
  })

  it('search invoker 抛 AUTH (缺 apiKey) → search 返回 [] (兜底契约)', async () => {
    const p = createArkProvider({
      apiKey: '',
      baseUrl: 'https://x',
      fetchImpl: fetchMock(async () => new Response('ok'))
    })
    const res = await p.search!({ query: 'q' })
    expect(res).toEqual([])
  })

  it('search HTTP 5xx → search 返回 [] (safeCall-style 兜底)', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ error: { message: 'oops' } }, { status: 500 })
    )
    const p = createArkProvider({
      apiKey: 'k',
      baseUrl: 'https://x',
      fetchImpl
    })
    const res = await p.search!({ query: 'q' })
    expect(res).toEqual([])
  })

  it('response 0 搜索结果 → 返 []', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ results: [] }, { status: 200 })
    )
    const p = createArkProvider({
      apiKey: 'k',
      baseUrl: 'https://x',
      fetchImpl
    })
    const res = await p.search!({ query: 'q' })
    expect(res).toEqual([])
  })

  it('maxResults 截断到上限', async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      title: `t${i}`, url: `https://x${i}.com`, content: `s${i}`
    }))
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ results: items }, { status: 200 })
    )
    const p = createArkProvider({
      apiKey: 'k',
      baseUrl: 'https://x',
      fetchImpl
    })
    const res = await p.search!({ query: 'q', maxResults: 3 })
    expect(res).toHaveLength(3)
  })
})
