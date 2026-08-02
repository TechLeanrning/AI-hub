<script setup lang="ts">
// src/components/intel/RefreshButton.vue
// 抓取按钮 + 加载态
// PRD §4.1 + M5-ui-intel §4.5
// v1.1.41: 仅管理员登录后显示 (auth.isLoggedIn)

import { useAuthStore } from '@/stores/auth.store'

export interface RefreshButtonProps {
  loading: boolean
  label?: string
}

withDefaults(defineProps<RefreshButtonProps>(), { label: '🔄 抓取最新' })

const emit = defineEmits<{
  (e: 'click'): void
}>()

const auth = useAuthStore()
</script>

<template>
  <button
    v-if="auth.isLoggedIn"
    type="button"
    :disabled="loading"
    :class="[
      'rounded px-3 py-1.5 text-sm font-medium transition',
      loading
        ? 'cursor-not-allowed bg-gray-300 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
        : 'bg-blue-500 text-white hover:bg-blue-600'
    ]"
    data-test="refresh-button"
    @click="emit('click')"
  >
    <span v-if="loading">抓取中…</span>
    <span v-else>{{ label }}</span>
  </button>
</template>
