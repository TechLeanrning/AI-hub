<script setup lang="ts">
// src/components/layout/AppHeader.vue
// M0 + M9: 顶部 nav 升级 3 → 5 Tab (Home / Daily / Weekly / Infra / Settings)
// 圣经 K.4 拍板 (v1.2) — 严格 5 路由, About 不放顶部 nav (Settings 底部链接可达)
// 不接 AppSidebar / ui.store.sidebarOpen (M9 范围外, v2 再优化)

import { RouterLink } from 'vue-router'
import { useDebugStore } from '@/stores/debug.store'

const debug = useDebugStore()
</script>

<template>
  <header class="border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
    <div class="container mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
      <div class="flex items-center gap-6">
        <RouterLink
          to="/"
          class="text-lg font-bold"
          data-test="brand-link"
        >
          🧠 AI Hub
        </RouterLink>
        <nav
          class="flex gap-4 text-sm"
          data-test="main-nav"
        >
          <RouterLink
            to="/"
            class="hover:underline"
            active-class="font-bold text-blue-600 dark:text-blue-400"
            exact-active-class="font-bold text-blue-600 dark:text-blue-400"
            data-test="tab-home"
          >
            Home
          </RouterLink>
          <RouterLink
            to="/brief"
            class="hover:underline"
            active-class="font-bold text-blue-600 dark:text-blue-400"
            data-test="tab-daily"
          >
            Daily
          </RouterLink>
          <RouterLink
            to="/weekly"
            class="hover:underline"
            active-class="font-bold text-blue-600 dark:text-blue-400"
            data-test="tab-weekly"
          >
            Weekly
          </RouterLink>
          <RouterLink
            to="/infra"
            class="hover:underline"
            active-class="font-bold text-blue-600 dark:text-blue-400"
            data-test="tab-infra"
          >
            Infra
          </RouterLink>
          <RouterLink
            to="/settings"
            class="hover:underline"
            active-class="font-bold text-blue-600 dark:text-blue-400"
            data-test="tab-settings"
          >
            Settings
          </RouterLink>
        </nav>
      </div>

      <div
        v-if="debug.flags.modules.length > 0"
        class="rounded bg-yellow-100 px-2 py-1 text-xs text-yellow-900"
      >
        DEBUG: {{ debug.flags.modules.join(', ') }}
      </div>
    </div>
  </header>
</template>
