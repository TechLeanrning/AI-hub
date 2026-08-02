<script setup lang="ts">
// src/views/LoginView.vue
// v1.1.41: 管理员登录页 — 登录后 Daily/Weekly/Infra 刷新按钮才可用
// - 纯前端校验: 密码来自 VITE_ADMIN_PASSWORD (默认 admin123)
// - 登录成功跳转 /?from=login (登录态持久化 localStorage, 刷新保持)
// - 已登录时显示"当前已登录" + 退出按钮

import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth.store'

const auth = useAuthStore()
const router = useRouter()

const password = ref('')
const error = ref('')
const showPassword = ref(false)

function handleSubmit(): void {
  if (!password.value) {
    error.value = '请输入密码'
    return
  }
  if (auth.login(password.value)) {
    error.value = ''
    password.value = ''
    void router.push('/')
  } else {
    error.value = '密码错误, 请重试'
    password.value = ''
  }
}

function handleLogout(): void {
  auth.logout()
  error.value = ''
}
</script>

<template>
  <section
    class="login-view mx-auto max-w-md space-y-6 py-10"
    data-test="login-view"
  >
    <header class="text-center">
      <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
        🔐 管理员登录
      </h1>
      <p class="mt-2 text-sm text-gray-600 dark:text-gray-400">
        登录后才能刷新 Daily / Weekly / Infra 数据
      </p>
    </header>

    <form
      v-if="!auth.isLoggedIn"
      class="space-y-4 rounded-lg border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800"
      data-test="login-form"
      @submit.prevent="handleSubmit"
    >
      <div>
        <label
          for="password"
          class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300"
        >
          密码
        </label>
        <div class="relative">
          <input
            id="password"
            v-model="password"
            :type="showPassword ? 'text' : 'password'"
            class="w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
            placeholder="请输入管理员密码"
            data-test="password-input"
            autocomplete="current-password"
          >
          <button
            type="button"
            class="absolute inset-y-0 right-0 flex items-center px-3 text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            data-test="toggle-password"
            @click="showPassword = !showPassword"
          >
            {{ showPassword ? '隐藏' : '显示' }}
          </button>
        </div>
      </div>

      <p
        v-if="error"
        class="rounded bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300"
        data-test="login-error"
      >
        {{ error }}
      </p>

      <button
        type="submit"
        class="w-full rounded bg-blue-500 px-3 py-2 text-sm font-medium text-white transition hover:bg-blue-600"
        data-test="login-submit"
      >
        登 录
      </button>
    </form>

    <div
      v-else
      class="space-y-4 rounded-lg border border-green-200 bg-green-50 p-6 text-center dark:border-green-800 dark:bg-green-900/30"
      data-test="logged-in"
    >
      <p class="text-sm text-green-800 dark:text-green-200">
        ✅ 当前已登录, 刷新按钮已解锁
      </p>
      <button
        type="button"
        class="rounded border border-gray-300 px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
        data-test="logout-btn"
        @click="handleLogout"
      >
        退出登录
      </button>
    </div>

    <footer class="text-center">
      <RouterLink
        to="/"
        class="text-sm text-blue-600 hover:underline dark:text-blue-400"
      >
        ← 返回首页
      </RouterLink>
    </footer>
  </section>
</template>
