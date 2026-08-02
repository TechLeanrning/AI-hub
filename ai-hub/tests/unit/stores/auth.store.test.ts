// tests/unit/stores/auth.store.test.ts
// v1.1.41: auth.store 管理员登录状态
// 覆盖: 默认未登录 / 正确密码登录成功 / 错误密码拒绝 / 持久化 / logout

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useAuthStore } from '@/stores/auth.store'

const STORAGE_KEY = 'ai-hub:auth'

// 固定测试密码: 不依赖本机 .env (VITE_ADMIN_PASSWORD 生产值各不相同)
beforeEach(() => {
  vi.stubEnv('VITE_ADMIN_PASSWORD', 'admin123')
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('v1.1.41 auth.store', () => {
  it('默认未登录 (isLoggedIn=false)', () => {
    const auth = useAuthStore()
    expect(auth.isLoggedIn).toBe(false)
  })

  it('正确密码 → login 返回 true + isLoggedIn=true + 持久化 localStorage', () => {
    const auth = useAuthStore()
    const ok = auth.login('admin123')
    expect(ok).toBe(true)
    expect(auth.isLoggedIn).toBe(true)
    expect(localStorage.getItem(STORAGE_KEY)).toBe('1')
  })

  it('错误密码 → login 返回 false + 保持未登录 + 不写 localStorage', () => {
    const auth = useAuthStore()
    const ok = auth.login('wrong-password')
    expect(ok).toBe(false)
    expect(auth.isLoggedIn).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('空密码 → 拒绝', () => {
    const auth = useAuthStore()
    expect(auth.login('')).toBe(false)
    expect(auth.isLoggedIn).toBe(false)
  })

  it('已登录 → logout 清状态 + 移除 localStorage', () => {
    const auth = useAuthStore()
    auth.login('admin123')
    expect(auth.isLoggedIn).toBe(true)

    auth.logout()
    expect(auth.isLoggedIn).toBe(false)
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it("localStorage 有 '1' → 初始化即已登录 (刷新页面保持)", () => {
    localStorage.setItem(STORAGE_KEY, '1')
    setActivePinia(createPinia())
    const auth = useAuthStore()
    expect(auth.isLoggedIn).toBe(true)
  })
})
