<script setup lang="ts">
import { watchEffect } from 'vue'
import { useConfigStore } from '@/stores/config.store'
import AppHeader from '@/components/layout/AppHeader.vue'

const config = useConfigStore()

// 应用 dark 类到 <html> (Tailwind darkMode: 'class')
watchEffect(() => {
  const isDark =
    config.theme === 'dark' ||
    (config.theme === 'auto' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', isDark)
})
</script>

<template>
  <div class="min-h-screen bg-white text-gray-900 dark:bg-gray-900 dark:text-gray-100">
    <AppHeader />
    <main class="container mx-auto max-w-5xl px-4 py-6">
      <router-view />
    </main>
  </div>
</template>
