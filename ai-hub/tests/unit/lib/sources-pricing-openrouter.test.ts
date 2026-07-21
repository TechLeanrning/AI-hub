// tests/unit/lib/sources-pricing-openrouter.test.ts
// v1.1.8 (2026-07-21): OpenRouter 直连 pricing 单测
//
// 覆盖:
// - USD/token -> USD/千tokens 转换 (× 1000)
// - vendor 解析 ("openai/gpt-5.6" -> vendor="openai")
// - vendor 归一化 ("alibaba/qwen-..." -> "qwen", "meta-llama/..." -> "meta")
// - community finetune 过滤 (id 含 ":")
// - 非白名单 vendor 过滤
// - fetch 失败 -> safeCall 返 []
//
// mock 策略: vi.hoisted + vi.stubGlobal('fetch', ...) (OpenRouter 用 fetch, 不走 ark/llm-client)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// === mock fetch (OpenRouter 用原生 fetch, 不走 ark/llm-client) ===
const { mockFetch } = vi.hoisted(() => ({
  mockFetch: vi.fn()
}))

import { fetchOpenRouterPricing, __test } from '@/lib/sources-pricing-openrouter'

describe('sources-pricing-openrouter helpers (pure functions)', () => {
  describe('isCommunityFinetune', () => {
    it('id 含 ":" -> true (OpenRouter community finetune 标记)', () => {
      expect(__test.isCommunityFinetune('openai/gpt-4:xa-123')).toBe(true)
      expect(__test.isCommunityFinetune('anthropic/claude-3:finetune')).toBe(true)
    })
    it('id 不含 ":" -> false (官方模型)', () => {
      expect(__test.isCommunityFinetune('openai/gpt-5.6')).toBe(false)
      expect(__test.isCommunityFinetune('deepseek/deepseek-chat-v3.1')).toBe(false)
    })
  })

  describe('normalizeVendor', () => {
    it('直接命中白名单: openai/anthropic/google/deepseek 等保持原名', () => {
      expect(__test.normalizeVendor('openai/gpt-5.6')).toBe('openai')
      expect(__test.normalizeVendor('anthropic/claude-opus-4.8')).toBe('anthropic')
      expect(__test.normalizeVendor('google/gemini-3-pro')).toBe('google')
      expect(__test.normalizeVendor('deepseek/deepseek-chat-v3.1')).toBe('deepseek')
    })
    it('归一化: alibaba -> qwen, bytedance -> doubao, moonshot -> kimi, meta-llama -> meta, mistralai -> mistral', () => {
      expect(__test.normalizeVendor('alibaba/qwen3-max')).toBe('qwen')
      expect(__test.normalizeVendor('bytedance/doubao-seed-1.6')).toBe('doubao')
      expect(__test.normalizeVendor('moonshot/kimi-k2')).toBe('kimi')
      expect(__test.normalizeVendor('meta-llama/llama-4')).toBe('meta')
      expect(__test.normalizeVendor('mistralai/mistral-large-3')).toBe('mistral')
    })
    it('zhipu -> glm (智谱英文 zhipu, 项目内统一用 glm)', () => {
      expect(__test.normalizeVendor('zhipu/glm-5.2')).toBe('glm')
    })
    it('非白名单 vendor -> null (e.g. together/fireworks/openrouter 第三方 provider)', () => {
      expect(__test.normalizeVendor('together/gpt-5.6')).toBeNull()
      expect(__test.normalizeVendor('fireworks/llama-4')).toBeNull()
      expect(__test.normalizeVendor('openrouter/auto')).toBeNull()
      expect(__test.normalizeVendor('some-random-vendor/model-x')).toBeNull()
    })
    it('id 无 "/" -> null (异常输入)', () => {
      expect(__test.normalizeVendor('invalid-id')).toBeNull()
      expect(__test.normalizeVendor('')).toBeNull()
    })
    it('大小写不敏感: OpenAI/openai 都映射到 openai', () => {
      expect(__test.normalizeVendor('OpenAI/gpt-5.6')).toBe('openai')
      expect(__test.normalizeVendor('Anthropic/claude-opus-4.8')).toBe('anthropic')
    })
  })

  describe('extractModelName', () => {
    it('"vendor/model" -> "model"', () => {
      expect(__test.extractModelName('openai/gpt-5.6')).toBe('gpt-5.6')
      expect(__test.extractModelName('deepseek/deepseek-chat-v3.1')).toBe('deepseek-chat-v3.1')
    })
    it('id 无 "/" -> 返原 id', () => {
      expect(__test.extractModelName('invalid-id')).toBe('invalid-id')
    })
  })

  describe('tokenPriceToPerK', () => {
    it('USD/token (string) -> USD/千tokens (× 1000)', () => {
      // 0.000001 USD/token = 0.001 USD/千tokens
      expect(__test.tokenPriceToPerK('0.000001')).toBeCloseTo(0.001, 6)
      // 0.000003 USD/token = 0.003 USD/千tokens
      expect(__test.tokenPriceToPerK('0.000003')).toBeCloseTo(0.003, 6)
    })
    it('大数值 (e.g. 0.01 USD/token = 10 USD/千tokens)', () => {
      expect(__test.tokenPriceToPerK('0.01')).toBeCloseTo(10, 6)
    })
    it('空字符串 / undefined -> undefined', () => {
      expect(__test.tokenPriceToPerK('')).toBeUndefined()
      expect(__test.tokenPriceToPerK(undefined)).toBeUndefined()
    })
    it('非数字 / 负数 / 0 -> undefined', () => {
      expect(__test.tokenPriceToPerK('not-a-number')).toBeUndefined()
      expect(__test.tokenPriceToPerK('-0.001')).toBeUndefined()
      expect(__test.tokenPriceToPerK('0')).toBeUndefined()
    })
  })
})

describe('fetchOpenRouterPricing (integration with mock fetch)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', mockFetch)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('happy path: 返 PricingRecord[] (currency=USD, meta.source=openrouter), 过滤 community + 非白名单', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          // 保留: 官方模型, 白名单 vendor
          {
            id: 'openai/gpt-5.6',
            name: 'OpenAI: GPT-5.6',
            context_length: 256000,
            pricing: { prompt: '0.00000111', completion: '0.00000333' }
          },
          {
            id: 'anthropic/claude-opus-4.8',
            name: 'Anthropic: Claude Opus 4.8',
            context_length: 200000,
            pricing: { prompt: '0.0000025', completion: '0.0000125' }
          },
          // 归一化: alibaba -> qwen
          {
            id: 'alibaba/qwen3-max',
            name: 'Alibaba: Qwen3 Max',
            context_length: 128000,
            pricing: { prompt: '0.0000004', completion: '0.0000012' }
          },
          // 过滤: community finetune (id 含 ":")
          {
            id: 'openai/gpt-4:xa-community-finetune',
            name: 'Community Finetune',
            context_length: 8000,
            pricing: { prompt: '0.000001', completion: '0.000002' }
          },
          // 过滤: 非白名单 vendor (together)
          {
            id: 'together/llama-4',
            name: 'Together: Llama 4',
            context_length: 128000,
            pricing: { prompt: '0.0000005', completion: '0.0000008' }
          }
        ]
      })
    })

    const result = await fetchOpenRouterPricing('test-trace-1')
    // 保留 3 条 (openai/anthropic/alibaba->qwen), 过滤 2 条 (community + together)
    expect(result).toHaveLength(3)
    // 全部 currency=USD (OpenRouter 不换算 CNY)
    expect(result.every((r) => r.currency === 'USD')).toBe(true)
    // 全部 meta.source=openrouter
    expect(result.every((r) => r.meta?.source === 'openrouter')).toBe(true)

    // openai/gpt-5.6: 0.00000111 USD/token -> 0.00111 USD/千tokens
    const openai = result.find((r) => r.vendor === 'openai' && r.model === 'gpt-5.6')
    expect(openai).toBeDefined()
    expect(openai!.inputPrice).toBeCloseTo(0.00111, 6)
    expect(openai!.outputPrice).toBeCloseTo(0.00333, 6)
    expect(openai!.contextWindow).toBe(256000)

    // 归一化: alibaba -> qwen
    const qwen = result.find((r) => r.vendor === 'qwen' && r.model === 'qwen3-max')
    expect(qwen).toBeDefined()
    expect(qwen!.inputPrice).toBeCloseTo(0.0004, 6)

    // 过滤: community finetune 不应出现
    expect(result.find((r) => r.model === 'gpt-4:xa-community-finetune')).toBeUndefined()
    // 过滤: 非白名单 vendor 不应出现
    expect(result.find((r) => r.vendor === 'together')).toBeUndefined()
  })

  it('fetch 失败 (网络错) -> safeCall 返 [] (不抛错)', async () => {
    mockFetch.mockRejectedValueOnce(new Error('network down'))

    const result = await fetchOpenRouterPricing('test-trace-2')
    expect(result).toEqual([])
  })

  it('fetch 返非 200 (e.g. 503) -> safeCall 返 []', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable'
    })

    const result = await fetchOpenRouterPricing('test-trace-3')
    expect(result).toEqual([])
  })

  it('空 data 数组 -> 返 []', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: [] })
    })

    const result = await fetchOpenRouterPricing('test-trace-4')
    expect(result).toEqual([])
  })

  it('pricing 字段缺失 (input 或 output 一个缺) -> 仍保留 (只要有一个有效价)', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          // 只 prompt 价, 没 completion 价
          {
            id: 'openai/gpt-5.6',
            name: 'OpenAI: GPT-5.6',
            context_length: 256000,
            pricing: { prompt: '0.00000111', completion: '0' }  // completion='0' -> 转换后 undefined
          }
        ]
      })
    })

    const result = await fetchOpenRouterPricing('test-trace-5')
    expect(result).toHaveLength(1)
    expect(result[0]!.inputPrice).toBeCloseTo(0.00111, 6)
    expect(result[0]!.outputPrice).toBeUndefined()
  })

  it('pricing 全为 0 (免费模型) -> 跳过 (不展示免费模型, 避免误导)', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          // 免费模型 (prompt=0, completion=0)
          {
            id: 'meta-llama/llama-4:free',
            name: 'Llama 4 (Free)',
            context_length: 128000,
            pricing: { prompt: '0', completion: '0' }
          },
          // 付费模型 (正常价)
          {
            id: 'openai/gpt-5.6',
            name: 'OpenAI: GPT-5.6',
            context_length: 256000,
            pricing: { prompt: '0.00000111', completion: '0.00000333' }
          }
        ]
      })
    })

    const result = await fetchOpenRouterPricing('test-trace-6')
    // 免费模型被跳过 (id 含 ":" 也走 community 过滤, 即使不过滤, price=0 也会被跳)
    expect(result).toHaveLength(1)
    expect(result[0]!.vendor).toBe('openai')
  })
})
