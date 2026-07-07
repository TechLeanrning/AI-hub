<script setup lang="ts">
// src/views/SettingsView.vue
// M9 Settings 视图 — 装配 ConfigForm + DebugPanel (M0 调试入口迁入)
// PRD v1.5 §4.5 + M9 spec §4.8 + M0-bootstrap handoff §7 待办第 3 条

import ConfigForm from '@/components/common/ConfigForm.vue'
import DebugPanel from '@/components/common/DebugPanel.vue'
</script>

<template>
  <section
    class="settings-view space-y-6 py-6"
    data-test="settings-view"
  >
    <header>
      <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
        ⚙️ 设置
      </h1>
      <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
        配置抓取行为、显示偏好与数据源
      </p>
    </header>

    <ConfigForm />

    <details
      class="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800"
      data-test="debug-section"
    >
      <summary class="cursor-pointer text-sm font-semibold text-gray-700 dark:text-gray-300">
        🐛 调试
      </summary>
      <div class="mt-4">
        <DebugPanel />
      </div>
    </details>

    <footer class="border-t border-gray-200 pt-4 text-center text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
      <RouterLink
        to="/about"
        class="hover:underline"
      >
        关于 AI Hub →
      </RouterLink>
    </footer>
  </section>
</template>
