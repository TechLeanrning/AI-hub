// src/stores/auth.store.ts
// 管理员登录状态 (v1.1.41, 2026-08-02, per 用户需求 "管理员登录后才能刷新")
// - 纯前端校验 (无后端): 密码来自 VITE_ADMIN_PASSWORD 环境变量, 默认 'admin123'
// - isLoggedIn 持久化到 localStorage ('ai-hub:auth'), 刷新页面保持登录
// - login() 成功 → isLoggedIn=true; logout() → 清状态
// - 仅控制 UI (刷新按钮显隐), 不做安全边界 (数据仍在本机)

import { defineStore } from 'pinia'
import { ref } from 'vue'

const STORAGE_KEY = 'ai-hub:auth'

/** 环境变量密码, 缺省 'admin123' (部署时通过 .env 覆盖) */
function expectedPassword(): string {
  return (import.meta.env.VITE_ADMIN_PASSWORD as string | undefined) ?? 'admin123'
}

function loadLoggedIn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export const useAuthStore = defineStore('auth', () => {
  const isLoggedIn = ref(loadLoggedIn())

  function save() {
    try {
      if (isLoggedIn.value) localStorage.setItem(STORAGE_KEY, '1')
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      // localStorage 不可用 (隐私模式等), 静默 — 仅本次会话内生效
    }
  }

  /** 校验密码, 成功返回 true 并置登录态 */
  function login(password: string): boolean {
    const ok = password === expectedPassword()
    if (ok) {
      isLoggedIn.value = true
      save()
    }
    return ok
  }

  function logout() {
    isLoggedIn.value = false
    save()
  }

  return { isLoggedIn, login, logout }
})
