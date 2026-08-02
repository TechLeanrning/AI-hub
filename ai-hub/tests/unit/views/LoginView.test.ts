// tests/unit/views/LoginView.test.ts
// v1.1.41: LoginView 管理员登录页
// 覆盖: 未登录显示表单 / 空密码提示 / 错误密码提示 / 正确密码登录 + 跳转 / 已登录显示退出

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { routerStubs } from '../../helpers/vue-router-stub'

const pushSpy = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushSpy })
}))

import LoginView from '@/views/LoginView.vue'

describe('M9 LoginView (v1.1.41)', () => {
  beforeEach(() => {
    // 固定测试密码: 不依赖本机 .env (VITE_ADMIN_PASSWORD 生产值各不相同)
    vi.stubEnv('VITE_ADMIN_PASSWORD', 'admin123')
    localStorage.clear()
    setActivePinia(createPinia())
    pushSpy.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('未登录 → 显示登录表单 (密码输入 + 登录按钮)', () => {
    const w = mount(LoginView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="login-form"]').exists()).toBe(true)
    expect(w.find('[data-test="password-input"]').exists()).toBe(true)
    expect(w.find('[data-test="login-submit"]').exists()).toBe(true)
  })

  it('空密码提交 → 显示 "请输入密码" 提示', async () => {
    const w = mount(LoginView, { global: { stubs: routerStubs } })
    await w.find('[data-test="login-form"]').trigger('submit')
    expect(w.find('[data-test="login-error"]').text()).toContain('请输入密码')
  })

  it('错误密码提交 → 显示 "密码错误" + 不跳转', async () => {
    const w = mount(LoginView, { global: { stubs: routerStubs } })
    await w.find('[data-test="password-input"]').setValue('wrong')
    await w.find('[data-test="login-form"]').trigger('submit')
    await flushPromises()
    expect(w.find('[data-test="login-error"]').text()).toContain('密码错误')
    expect(pushSpy).not.toHaveBeenCalled()
  })

  it('正确密码提交 → 跳转首页', async () => {
    const w = mount(LoginView, { global: { stubs: routerStubs } })
    await w.find('[data-test="password-input"]').setValue('admin123')
    await w.find('[data-test="login-form"]').trigger('submit')
    await flushPromises()
    expect(pushSpy).toHaveBeenCalledWith('/')
    expect(w.find('[data-test="logged-in"]').exists()).toBe(true)
  })

  it('已登录 (localStorage) → 显示登录态 + 退出按钮', async () => {
    localStorage.setItem('ai-hub:auth', '1')
    setActivePinia(createPinia())
    const w = mount(LoginView, { global: { stubs: routerStubs } })
    expect(w.find('[data-test="logged-in"]').exists()).toBe(true)
    expect(w.find('[data-test="logout-btn"]').exists()).toBe(true)
    expect(w.find('[data-test="login-form"]').exists()).toBe(false)

    await w.find('[data-test="logout-btn"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="login-form"]').exists()).toBe(true)
  })
})
