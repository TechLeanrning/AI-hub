<script setup lang="ts">
// src/components/infra/RefreshPricingButton.vue
// 抓取价格按钮 (Infra Watch 顶部)
// M7-ui-infra §4 + 跟 M5 RefreshButton 同款风格

export interface RefreshPricingButtonProps {
  loading: boolean
  label?: string
}

withDefaults(defineProps<RefreshPricingButtonProps>(), { label: '🔄 刷新价格' })

const emit = defineEmits<{
  (e: 'refresh'): void
}>()
</script>

<template>
  <button
    type="button"
    :disabled="loading"
    class="rounded bg-blue-500 px-3 py-1.5 text-sm text-white transition hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
    data-test="refresh-pricing-button"
    @click="emit('refresh')"
  >
    <span v-if="loading">⏳ 抓取中…</span>
    <span v-else>{{ label }}</span>
  </button>
</template>
