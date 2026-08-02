// tests/helpers/setup-auth.ts
// v1.1.41: 组件测试统一登录态 helper
// - auth store 从 localStorage 'ai-hub:auth' 初始化 isLoggedIn
// - setupLoggedInPinia(): 预置登录态 + 激活 pinia (刷新按钮相关组件测试用)
// - setupLoggedOutPinia(): 未登录 + 激活 pinia (验证 gating 隐藏用)

import { setActivePinia, createPinia } from 'pinia'

export function setupLoggedInPinia(): void {
  localStorage.setItem('ai-hub:auth', '1')
  setActivePinia(createPinia())
}

export function setupLoggedOutPinia(): void {
  localStorage.removeItem('ai-hub:auth')
  setActivePinia(createPinia())
}
