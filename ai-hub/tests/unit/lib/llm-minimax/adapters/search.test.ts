import { describe, it, expect, vi } from 'vitest'
import { parseSearchContent, searchWithMinimax, type MinimaxChatInvoker } from '@/lib/llm-minimax/adapters/search'
import type { ChatResponse } from '@/types/llm'
import type { Logger } from '@/lib/debug-logger'

const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {}
}

function okResp(content: string): ChatResponse {
  return { content, usage: undefined, raw: null }
}

describe('llm-minimax/adapters/search', () => {
  describe('parseSearchContent', () => {
    it('合法 JSON 数组 → 5 条结果 (上限)', () => {
      const json = JSON.stringify(
        Array.from({ length: 7 }, (_, i) => ({
          title: `t${i}`,
          url: `https://example.com/${i}`,
          snippet: `s${i}`
        }))
      )
      expect(parseSearchContent(json, silentLogger)).toHaveLength(5)
    })

    it('publishedAt 字符串 → 保留', () => {
      const json = JSON.stringify([
        {
          title: 't',
          url: 'https://a',
          snippet: 's',
          publishedAt: '2026-07-01T00:00:00Z'
        }
      ])
      const out = parseSearchContent(json, silentLogger)
      expect(out[0].publishedAt).toBe('2026-07-01T00:00:00Z')
    })

    it('publishedAt 非字符串 → undefined', () => {
      const json = JSON.stringify([
        { title: 't', url: 'https://a', snippet: 's', publishedAt: 12345 }
      ])
      expect(parseSearchContent(json, silentLogger)[0].publishedAt).toBeUndefined()
    })

    it('缺 title/url/snippet 的条目被过滤', () => {
      const json = JSON.stringify([
        { title: 'good', url: 'https://a', snippet: 's' },
        { title: 123, url: 'https://b', snippet: 's' }, // title 非 string
        { title: 'no-url', snippet: 's' }, // 缺 url
        { title: 'no-snip', url: 'https://c' }
      ])
      const out = parseSearchContent(json, silentLogger)
      expect(out).toHaveLength(1)
      expect(out[0].title).toBe('good')
    })

    it('markdown ```json 包裹也能解析 (兜底)', () => {
      const inner = JSON.stringify([{ title: 'a', url: 'https://a', snippet: 's' }])
      expect(parseSearchContent('```json\n' + inner + '\n```', silentLogger)).toHaveLength(1)
    })

    it('regex 抠出 [...] 兜底', () => {
      const polluted = '好的, 下面是结果: [{"title":"a","url":"https://a","snippet":"s"}] 希望对您有帮助'
      const out = parseSearchContent(polluted, silentLogger)
      expect(out).toHaveLength(1)
    })

    it('完全无法 parse → [] + warn 日志', () => {
      const warnSpy = vi.spyOn(silentLogger, 'warn')
      const out = parseSearchContent('totally not json', silentLogger)
      expect(out).toEqual([])
      warnSpy.mockRestore()
    })

    it('空字符串 → []', () => {
      expect(parseSearchContent('', silentLogger)).toEqual([])
    })

    it('非字符串 → []', () => {
      // @ts-expect-error testing runtime
      expect(parseSearchContent(null, silentLogger)).toEqual([])
    })

    it('JSON 但不是数组 → []', () => {
      const out = parseSearchContent(JSON.stringify({ not: 'array' }), silentLogger)
      expect(out).toEqual([])
    })

    it('截断到 5 条', () => {
      const arr = Array.from({ length: 10 }, (_, i) => ({
        title: `t${i}`,
        url: `https://x/${i}`,
        snippet: `s${i}`
      }))
      expect(parseSearchContent(JSON.stringify(arr), silentLogger)).toHaveLength(5)
    })
  })

  describe('searchWithMinimax', () => {
    it('正常搜索 → 返回 SearchResult[]', async () => {
      const chatMock = vi.fn<MinimaxChatInvoker>(async () =>
        okResp(
          JSON.stringify([
            { title: 't1', url: 'https://u1', snippet: 's1' },
            { title: 't2', url: 'https://u2', snippet: 's2' }
          ])
        )
      )

      const out = await searchWithMinimax('OpenAI 最新模型', chatMock, silentLogger)
      expect(out).toHaveLength(2)
      expect(chatMock).toHaveBeenCalledOnce()

      // 校验 chat 入参
      const arg = chatMock.mock.calls[0][0]
      expect(arg.model).toBe('MiniMax-M2.7')
      expect(arg.system).toContain('搜索')
      expect(arg.jsonMode).toBe(true)
      expect(arg.messages[0].content).toBe('OpenAI 最新模型')
    })

    it('空 query → [] 不调用 chat', async () => {
      const chatMock = vi.fn<MinimaxChatInvoker>(async () => okResp('[]'))
      const out = await searchWithMinimax('   ', chatMock, silentLogger)
      expect(out).toEqual([])
      expect(chatMock).not.toHaveBeenCalled()
    })

    it('chat 抛错 → [] (兜底)', async () => {
      const chatMock = vi.fn<MinimaxChatInvoker>(async () => {
        throw new Error('boom')
      })
      const out = await searchWithMinimax('q', chatMock, silentLogger)
      expect(out).toEqual([])
    })

    it('m2.7 返回非 JSON → []', async () => {
      const chatMock = vi.fn<MinimaxChatInvoker>(async () => okResp('nothing useful'))
      const out = await searchWithMinimax('q', chatMock, silentLogger)
      expect(out).toEqual([])
    })
  })
})
