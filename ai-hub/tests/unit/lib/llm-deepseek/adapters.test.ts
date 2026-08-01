// tests/unit/lib/llm-deepseek/adapters.test.ts
// v1.1.25: DeepSeek Responses API adapter 纯函数测试 (request 构造 + response 解析)

import { describe, it, expect } from 'vitest'
import type { ChatRequest } from '@/types/llm'
import { buildDeepSeekResponsesRequest, buildDeepSeekSearchRequest } from '@/lib/llm-deepseek/adapters/request'
import { parseDeepSeekResponsesResponse, extractWebSearchResults } from '@/lib/llm-deepseek/adapters/response'
import { DeepSeekError } from '@/lib/llm-deepseek/adapters/types'

const MODEL = 'deepseek-v4-flash'

describe('buildDeepSeekResponsesRequest (chat)', () => {
  it('system → instructions, messages → input, 参数透传', () => {
    const req: ChatRequest = {
      model: MODEL,
      system: '你是分析师',
      messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }],
      maxTokens: 2000,
      temperature: 0.3
    }
    const body = buildDeepSeekResponsesRequest(req, MODEL)
    expect(body.model).toBe(MODEL)
    expect(body.instructions).toBe('你是分析师')
    expect(body.input).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' }
    ])
    expect(body.max_output_tokens).toBe(2000)
    expect(body.temperature).toBe(0.3)
  })

  it('空 system/可选参数不写入 body', () => {
    const body = buildDeepSeekResponsesRequest(
      { model: '', system: '', messages: [{ role: 'user', content: 'x' }] },
      MODEL
    )
    expect(body.model).toBe(MODEL) // defaultModel 兜底
    expect(body.instructions).toBeUndefined()
    expect(body.max_output_tokens).toBeUndefined()
    expect(body.temperature).toBeUndefined()
  })
})

describe('buildDeepSeekSearchRequest (web_search_call)', () => {
  it('显式 web_search_call input item + 最小 max_output_tokens + 关闭 thinking (v1.1.28: 工具调用无需思考)', () => {
    const body = buildDeepSeekSearchRequest('AI 新闻', MODEL)
    expect(body.model).toBe(MODEL)
    expect(body.input).toEqual([{ type: 'web_search_call', query: 'AI 新闻' }])
    expect(body.max_output_tokens).toBe(500)
    expect(body.reasoning).toEqual({ effort: 'none' })  // v1.1.28: 防服务端 thinking 挂起
  })
})

describe('parseDeepSeekResponsesResponse (chat)', () => {
  it('提取 message output_text + usage', () => {
    const res = parseDeepSeekResponsesResponse({
      id: 'resp_1',
      status: 'completed',
      output: [
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"a":1}' }] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"b":2}' }] }
      ],
      usage: { input_tokens: 100, output_tokens: 50 }
    }, 'tr-1')
    expect(res.content).toBe('{"a":1}{"b":2}') // 多段拼接
    expect(res.usage).toEqual({ input: 100, output: 50 })
  })

  it('输出为空数组 → content 空字符串', () => {
    const res = parseDeepSeekResponsesResponse({ id: 'r', status: 'completed', output: [] }, 'tr-1')
    expect(res.content).toBe('')
  })

  it('缺 output → 抛 DeepSeekError SERVER (v1.1.27: 可重试 — 生产实测 API 偶发 2xx 无 output, PARSE 不重试会丢整批)', () => {
    try {
      parseDeepSeekResponsesResponse({ id: 'r', status: 'incomplete' }, 'tr-1')
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(DeepSeekError)
      expect((e as DeepSeekError).code).toBe('SERVER')
    }
  })

  it('reasoning_tokens 只进 usage 不进 content (思考内容不输出)', () => {
    const res = parseDeepSeekResponsesResponse({
      output: [
        { type: 'reasoning', content: [{ type: 'reasoning_text', text: '思考中...' }] },
        { type: 'message', content: [{ type: 'output_text', text: 'answer' }] }
      ],
      usage: { output_tokens_details: { reasoning_tokens: 10 } }
    }, 'tr-1')
    expect(res.content).toBe('answer') // reasoning item 不拼接
  })
})

describe('extractWebSearchResults (search)', () => {
  it('提取 web_search_call results (title/url/snippet/content 多字段兜底)', () => {
    const out = [
      { type: 'message', content: [{ type: 'output_text', text: '' }] },
      {
        type: 'web_search_call',
        id: 'ws_1',
        status: 'completed',
        results: [
          { title: 'A', url: 'https://a.com', content: '长内容', date_published: '2026-07-31' },
          { title: 'B', url: 'https://b.com', snippet: '短摘要' },
          { title: '', url: 'https://bad.com' }, // 无 title → 丢弃
          { title: 'C', url: '' } // 无 url → 丢弃
        ]
      }
    ]
    const results = extractWebSearchResults(out as never)
    expect(results).toHaveLength(2)
    expect(results[0]).toEqual({ title: 'A', url: 'https://a.com', snippet: '长内容', publishedAt: '2026-07-31' })
    expect(results[1]!.snippet).toBe('短摘要')
  })

  it('无 web_search_call item → 空数组', () => {
    expect(extractWebSearchResults([])).toEqual([])
    expect(extractWebSearchResults(undefined)).toEqual([])
  })
})
