import { describe, it, expect } from 'vitest'
import {
  extractRetryAfter,
  mapMinimaxHttpError,
  mapMinimaxNetworkError,
  mapMinimaxTimeoutError
} from '@/lib/llm-minimax/adapters/errors'
import { MinimaxError } from '@/lib/llm-minimax/adapters/types'

function mockResponse(status: number, retryAfter?: string): Response {
  const headers = new Headers()
  if (retryAfter !== undefined) headers.set('Retry-After', retryAfter)
  return new Response('{}', { status, headers })
}

describe('llm-minimax/adapters/errors', () => {
  describe('extractRetryAfter', () => {
    it('存在时返回秒数', () => {
      expect(extractRetryAfter(new Headers({ 'Retry-After': '30' }))).toBe(30)
    })
    it('大小写不敏感', () => {
      const h = new Headers()
      h.set('retry-after', '45')
      expect(extractRetryAfter(h)).toBe(45)
    })
    it('不存在 → undefined', () => {
      expect(extractRetryAfter(new Headers())).toBeUndefined()
    })
    it('非数字 → undefined', () => {
      expect(extractRetryAfter(new Headers({ 'Retry-After': 'abc' }))).toBeUndefined()
    })
  })

  describe('错误码映射', () => {
    it('401 + 无 body → AUTH', () => {
      const e = mapMinimaxHttpError(mockResponse(401), null)
      expect(e.code).toBe('AUTH')
      expect(e.status).toBe(401)
    })

    it('401 + body.code=token_expired → TOKEN_EXPIRED (子码优先)', () => {
      const body = { error: { code: 'token_expired', message: 'access token expired' } }
      const e = mapMinimaxHttpError(mockResponse(401), body, 'tr-tok')
      expect(e.code).toBe('TOKEN_EXPIRED')
      expect(e.traceId).toBe('tr-tok')
      expect(e.message).toContain('access token expired')
    })

    it('401 + body.code=expired_token → TOKEN_EXPIRED', () => {
      const body = { error: { code: 'expired_token', message: 'exp' } }
      expect(mapMinimaxHttpError(mockResponse(401), body).code).toBe('TOKEN_EXPIRED')
    })

    it('401 + body.type=invalid_access_token → TOKEN_EXPIRED', () => {
      const body = { error: { type: 'invalid_access_token', message: 'exp' } }
      expect(mapMinimaxHttpError(mockResponse(401), body).code).toBe('TOKEN_EXPIRED')
    })

    it('401 + body.code=invalid_api_key → AUTH (非 TOKEN_EXPIRED)', () => {
      const body = { error: { code: 'invalid_api_key', message: 'wrong key' } }
      expect(mapMinimaxHttpError(mockResponse(401), body).code).toBe('AUTH')
    })

    it('401 + body 含 oauth_expired → TOKEN_EXPIRED', () => {
      const body = { error: { code: 'oauth_expired', message: 'exp' } }
      expect(mapMinimaxHttpError(mockResponse(401), body).code).toBe('TOKEN_EXPIRED')
    })

    it('429 + Retry-After → RATE_LIMIT + retryAfter', () => {
      const e = mapMinimaxHttpError(mockResponse(429, '12'), { error: { message: 'slow down' } })
      expect(e.code).toBe('RATE_LIMIT')
      expect(e.retryAfter).toBe(12)
    })

    it('429 + body 含 rate_limit 子码 → RATE_LIMIT', () => {
      const body = { error: { code: 'rate_limit', message: 'exceed' } }
      expect(mapMinimaxHttpError(mockResponse(429), body).code).toBe('RATE_LIMIT')
    })

    it('400 → BAD_REQUEST', () => {
      expect(mapMinimaxHttpError(mockResponse(400), null).code).toBe('BAD_REQUEST')
    })

    it('403 → BAD_REQUEST', () => {
      expect(mapMinimaxHttpError(mockResponse(403), null).code).toBe('BAD_REQUEST')
    })

    it('404 → BAD_REQUEST', () => {
      expect(mapMinimaxHttpError(mockResponse(404), null).code).toBe('BAD_REQUEST')
    })

    it('500 → SERVER', () => {
      expect(mapMinimaxHttpError(mockResponse(500), null).code).toBe('SERVER')
    })

    it('502 → SERVER', () => {
      expect(mapMinimaxHttpError(mockResponse(502), null).code).toBe('SERVER')
    })

    it('503 + body internal_error → SERVER', () => {
      const body = { error: { code: 'internal_error', message: 'oops' } }
      expect(mapMinimaxHttpError(mockResponse(503), body).code).toBe('SERVER')
    })

    it('418 兜底 → SERVER', () => {
      expect(mapMinimaxHttpError(mockResponse(418), null).code).toBe('SERVER')
    })

    it('只含 error_msg 顶层 → 仍能解析', () => {
      const body = { error_msg: 'something went wrong', type: 'error' }
      const e = mapMinimaxHttpError(mockResponse(500), body)
      expect(e.code).toBe('SERVER')
      expect(e.message).toContain('something went wrong')
    })
  })

  describe('retryAfter 仅 RATE_LIMIT 携带', () => {
    it('401 带 Retry-After 但非限流 → 不携带', () => {
      const e = mapMinimaxHttpError(mockResponse(401, '60'), null)
      expect(e.code).toBe('AUTH')
      expect(e.retryAfter).toBeUndefined()
    })

    it('TOKEN_EXPIRED 不携带 retryAfter', () => {
      const body = { error: { code: 'token_expired', message: 'x' } }
      const e = mapMinimaxHttpError(mockResponse(401, '60'), body)
      expect(e.code).toBe('TOKEN_EXPIRED')
      expect(e.retryAfter).toBeUndefined()
    })
  })

  describe('网络 / 超时', () => {
    it('Error → NETWORK 包装', () => {
      const e = mapMinimaxNetworkError(new Error('network down'), 'tr-n')
      expect(e.code).toBe('NETWORK')
      expect(e.traceId).toBe('tr-n')
      expect(e.message).toContain('network down')
    })

    it('非 Error → NETWORK (String 兜底)', () => {
      expect(mapMinimaxNetworkError('weird').code).toBe('NETWORK')
    })

    it('已经是 MinimaxError → 透传', () => {
      const orig = new MinimaxError('AUTH', 'x', 401, undefined, 'tr-y')
      expect(mapMinimaxNetworkError(orig)).toBe(orig)
    })

    it('timeout → NETWORK 含 ms', () => {
      const e = mapMinimaxTimeoutError(5000, 'tr-t')
      expect(e.code).toBe('NETWORK')
      expect(e.message).toContain('5000ms')
      expect(e.traceId).toBe('tr-t')
    })
  })
})
