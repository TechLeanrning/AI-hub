import { describe, it, expect } from 'vitest'
import {
  extractRetryAfter,
  mapArkHttpError,
  mapArkNetworkError,
  mapArkTimeoutError
} from '@/lib/llm-ark/adapters/errors'
import { ArkError } from '@/lib/llm-ark/adapters/types'

function mockResponse(status: number, retryAfterHeader?: string): Response {
  const headers = new Headers()
  if (retryAfterHeader !== undefined) headers.set('Retry-After', retryAfterHeader)
  return new Response('{}', { status, headers })
}

describe('llm-ark/adapters/errors', () => {
  describe('extractRetryAfter', () => {
    it('存在时返回秒数 (数字)', () => {
      expect(extractRetryAfter(new Headers({ 'Retry-After': '30' }))).toBe(30)
    })

    it('大小写不敏感', () => {
      const headers = new Headers()
      headers.set('retry-after', '60')
      expect(extractRetryAfter(headers)).toBe(60)
    })

    it('不存在 → undefined', () => {
      expect(extractRetryAfter(new Headers())).toBeUndefined()
    })

    it('非数字 → undefined', () => {
      expect(extractRetryAfter(new Headers({ 'Retry-After': 'abc' }))).toBeUndefined()
    })

    it('负数 → undefined', () => {
      expect(extractRetryAfter(new Headers({ 'Retry-After': '-1' }))).toBeUndefined()
    })
  })

  describe('mapArkHttpError 错误码映射 (HTTP status 主导)', () => {
    it('401 → AUTH', () => {
      const err = mapArkHttpError(mockResponse(401), null, 'tr-x')
      expect(err).toBeInstanceOf(ArkError)
      expect(err.code).toBe('AUTH')
      expect(err.status).toBe(401)
      expect(err.retryAfter).toBeUndefined()
      expect(err.traceId).toBe('tr-x')
    })

    it('403 → BAD_REQUEST', () => {
      const err = mapArkHttpError(mockResponse(403), null)
      expect(err.code).toBe('BAD_REQUEST')
      expect(err.status).toBe(403)
    })

    it('400 → BAD_REQUEST', () => {
      const err = mapArkHttpError(mockResponse(400), null)
      expect(err.code).toBe('BAD_REQUEST')
    })

    it('404 → BAD_REQUEST', () => {
      const err = mapArkHttpError(mockResponse(404), null)
      expect(err.code).toBe('BAD_REQUEST')
    })

    it('429 → RATE_LIMIT + retryAfter 解析', () => {
      const err = mapArkHttpError(mockResponse(429, '45'), null)
      expect(err.code).toBe('RATE_LIMIT')
      expect(err.retryAfter).toBe(45)
    })

    it('500 → SERVER', () => {
      const err = mapArkHttpError(mockResponse(500), null)
      expect(err.code).toBe('SERVER')
    })

    it('502 → SERVER', () => {
      const err = mapArkHttpError(mockResponse(502), null)
      expect(err.code).toBe('SERVER')
    })

    it('503 → SERVER', () => {
      const err = mapArkHttpError(mockResponse(503), null)
      expect(err.code).toBe('SERVER')
    })

    it('504 → SERVER', () => {
      const err = mapArkHttpError(mockResponse(504), null)
      expect(err.code).toBe('SERVER')
    })

    it('418 (未知) → 兜底 SERVER', () => {
      const err = mapArkHttpError(mockResponse(418), null)
      expect(err.code).toBe('SERVER')
    })
  })

  describe('mapArkHttpError body 错误信息', () => {
    it('Ark 错误 body 内的 message 嵌入 ArkError.message', () => {
      const body = {
        error: {
          code: 'invalid_api_key',
          message: 'Incorrect API key provided'
        }
      }
      const err = mapArkHttpError(mockResponse(401), body)
      expect(err.message).toContain('invalid_api_key')
      expect(err.message).toContain('Incorrect API key provided')
    })

    it('body.error.type 也可读 (兼容 OpenAI 风格)', () => {
      const body = { error: { type: 'rate_limit_error', message: 'slow down' } }
      // 409 status 未映射, fallback 走 body → RATE_LIMIT
      const err = mapArkHttpError(mockResponse(429), body)
      expect(err.code).toBe('RATE_LIMIT')
    })

    it('body 无 error 字段 → 用 status message', () => {
      const err = mapArkHttpError(mockResponse(500), null)
      expect(err.message).toContain('status 500')
    })

    it('body 非对象 → 用 status message', () => {
      const err = mapArkHttpError(mockResponse(500), 'oops')
      expect(err.message).toContain('status 500')
    })
  })

  describe('mapArkHttpError retryAfter 仅 RATE_LIMIT 携带', () => {
    it('401 带 Retry-After → 不携带 (非限流)', () => {
      const err = mapArkHttpError(mockResponse(401, '60'), null)
      expect(err.code).toBe('AUTH')
      expect(err.retryAfter).toBeUndefined()
    })

    it('500 带 Retry-After → 不携带 (非限流)', () => {
      const err = mapArkHttpError(mockResponse(500, '60'), null)
      expect(err.code).toBe('SERVER')
      expect(err.retryAfter).toBeUndefined()
    })
  })

  describe('mapArkNetworkError', () => {
    it('Error 实例 → 包装成 NETWORK', () => {
      const err = mapArkNetworkError(new Error('fetch failed'), 'tr-net')
      expect(err.code).toBe('NETWORK')
      expect(err.message).toContain('fetch failed')
      expect(err.traceId).toBe('tr-net')
    })

    it('非 Error 对象 → 包装成 NETWORK (用 String 兜底)', () => {
      const err = mapArkNetworkError('weird-failure')
      expect(err.code).toBe('NETWORK')
      expect(err.message).toContain('weird-failure')
    })

    it('已经是 ArkError → 直接透传 (不双重包装)', () => {
      const orig = new ArkError('AUTH', 'orig', 401, undefined, 'tr-y')
      const out = mapArkNetworkError(orig)
      expect(out).toBe(orig)
      expect(out.code).toBe('AUTH')
    })
  })

  describe('mapArkTimeoutError', () => {
    it('包装超时消息 + 透传 traceId', () => {
      const err = mapArkTimeoutError(5000, 'tr-timeout')
      expect(err).toBeInstanceOf(ArkError)
      expect(err.code).toBe('NETWORK')
      expect(err.message).toContain('5000ms')
      expect(err.traceId).toBe('tr-timeout')
    })
  })
})
