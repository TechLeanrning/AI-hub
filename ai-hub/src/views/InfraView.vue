<script setup lang="ts">
// src/views/InfraView.vue
// M9 Infra 视图 — 装配 5 个 M7 组件 + 接 useInfra composable
// PRD v1.5 §4.4 + M9 spec §4.6 + M7 handoff §2
//
// 严守 PRD §6.3: 视图不直接 import store, 经 useInfra composable 透传

import { onMounted } from 'vue'
import { useInfra } from '@/composables/useInfra'
import QuotaCard from '@/components/infra/QuotaCard.vue'
import PricingCard from '@/components/infra/PricingCard.vue'
import PricingTimeline from '@/components/infra/PricingTimeline.vue'
import PricingChangeAlert from '@/components/infra/PricingChangeAlert.vue'
import RefreshPricingButton from '@/components/infra/RefreshPricingButton.vue'

const {
  arkPricing,
  minimaxPricing,
  arkQuota,
  minimaxQuota,
  lastChanges,
  loading,
  refresh
} = useInfra()

onMounted(() => {
  refresh()
})
</script>

<template>
  <section
    class="infra-view space-y-6 py-6"
    data-test="infra-view"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100">
        💸 Infra Watch
      </h1>
      <RefreshPricingButton
        :loading="loading"
        @refresh="refresh"
      />
    </header>

    <PricingChangeAlert
      v-if="lastChanges.length > 0"
      :changes="lastChanges"
      data-test="change-alert"
      @dismiss="() => {}"
    />

    <section
      class="grid grid-cols-1 gap-4 md:grid-cols-2"
      data-test="quota-grid"
    >
      <QuotaCard
        provider="ark"
        :used="arkQuota.used"
        :total="arkQuota.total"
        :reset-at="arkQuota.resetAt"
      />
      <QuotaCard
        provider="minimax"
        :used="minimaxQuota.used"
        :total="minimaxQuota.total"
      />
    </section>

    <PricingTimeline :records="[...arkPricing, ...minimaxPricing]" />

    <section data-test="ark-pricing-section">
      <h2 class="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">
        火山方舟 价格
      </h2>
      <div
        v-if="arkPricing.length === 0"
        class="rounded border border-dashed border-gray-300 py-8 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      >
        暂无价格数据
      </div>
      <div
        v-else
        class="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3"
      >
        <PricingCard
          v-for="p in arkPricing"
          :key="`${p.vendor}:${p.model}`"
          :record="p"
        />
      </div>
    </section>

    <section data-test="minimax-pricing-section">
      <h2 class="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">
        Minimax Plus 价格
      </h2>
      <div
        v-if="minimaxPricing.length === 0"
        class="rounded border border-dashed border-gray-300 py-8 text-center text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400"
      >
        暂无价格数据
      </div>
      <div
        v-else
        class="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3"
      >
        <PricingCard
          v-for="p in minimaxPricing"
          :key="`${p.vendor}:${p.model}`"
          :record="p"
        />
      </div>
    </section>
  </section>
</template>
