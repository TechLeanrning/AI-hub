<script setup lang="ts">
// src/components/infra/CampaignList.vue
// v1.1.3 重做 (proposal 2026-07-14-infra-ranking-v3 §2.3): 按 group 分桶渲染
// - 数据源: useInfra().campaigns (VendorCampaign[], 含 group 字段)
// - 6 个 group 按顺序展示: plan / pricing / event / education / community / other
// - 空 group 自动隐藏
// - 每桶内: vendor chip + title (外链) + summary + type chip + audience + deadline
// - audience 过滤 (developer / user / all) 顶部 tab

import { computed, ref } from 'vue'
import type { VendorCampaign, CampaignGroup } from '@/types/source'
import { GROUP_LABELS, VALID_GROUPS } from '@/types/source'
import { getVendorColor } from '@/lib/utils/vendorColor'
import { useAuthStore } from '@/stores/auth.store'

export interface CampaignListProps {
  items: VendorCampaign[]
  loading?: boolean
}

const props = withDefaults(defineProps<CampaignListProps>(), { loading: false })

const emit = defineEmits<{ (e: 'refresh'): void }>()

// v1.1.41: 仅管理员登录后显示刷新按钮
const auth = useAuthStore()

type AudienceFilter = 'all' | 'developer' | 'user'
const audienceFilter = ref<AudienceFilter>('all')

/** 按 audience 过滤 */
const filtered = computed(() => {
  if (audienceFilter.value === 'all') return props.items
  return props.items.filter((c) => c.audience === audienceFilter.value)
})

/** 按 group 分桶 (保留 VALID_GROUPS 顺序) */
const campaignsByGroup = computed<Record<CampaignGroup, VendorCampaign[]>>(() => {
  const map = Object.fromEntries(VALID_GROUPS.map((g) => [g, [] as VendorCampaign[]])) as Record<CampaignGroup, VendorCampaign[]>
  for (const c of filtered.value) {
    map[c.group]?.push(c)
  }
  return map
})

function isExpiringSoon(deadline?: string): boolean {
  if (!deadline) return false
  const d = new Date(deadline).getTime()
  if (Number.isNaN(d)) return false
  return d - Date.now() < 7 * 24 * 60 * 60 * 1000
}

function formatDeadline(deadline?: string): string {
  if (!deadline) return '长期'
  const d = new Date(deadline)
  if (Number.isNaN(d.getTime())) return '?'
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
</script>

<template>
  <section
    class="campaign-list rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
    data-test="campaign-list"
  >
    <header class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">
          厂商活动与计划
        </h2>
        <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          共 {{ filtered.length }} 条 · 来自 {{ new Set(items.map((i) => i.vendor)).size }} 个厂商
        </p>
      </div>
      <div class="flex items-center gap-2">
        <select
          v-model="audienceFilter"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
          data-test="audience-filter"
        >
          <option value="all">
            全部受众
          </option>
          <option value="developer">
            开发者
          </option>
          <option value="user">
            使用者
          </option>
        </select>
        <button
          v-if="auth.isLoggedIn"
          type="button"
          class="rounded bg-blue-500 px-3 py-1 text-xs text-white hover:bg-blue-600 disabled:opacity-50"
          :disabled="loading"
          data-test="campaigns-refresh-btn"
          @click="emit('refresh')"
        >
          {{ loading ? '刷新中...' : '刷新活动' }}
        </button>
      </div>
    </header>

    <div
      v-if="filtered.length === 0 && !loading"
      class="py-8 text-center text-sm text-gray-500 dark:text-gray-400"
    >
      暂无活动数据, 点击刷新按钮生成
    </div>

    <div
      v-else
      class="space-y-6"
    >
      <section
        v-for="group in VALID_GROUPS"
        v-show="campaignsByGroup[group].length > 0"
        :key="group"
        :data-group="group"
      >
        <h3 class="mb-2 flex items-baseline gap-2 text-sm font-semibold text-gray-800 dark:text-gray-200">
          {{ GROUP_LABELS[group] }}
          <span class="text-xs font-normal text-gray-500 dark:text-gray-400">
            ({{ campaignsByGroup[group].length }})
          </span>
        </h3>
        <ul class="space-y-2">
          <li
            v-for="(item, idx) in campaignsByGroup[group]"
            :key="`${item.vendor}-${item.title}-${idx}`"
            class="rounded border border-gray-100 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900"
            :class="{ 'border-red-300 dark:border-red-700': isExpiringSoon(item.deadline) }"
            :data-vendor="item.vendor"
            :data-type="item.type"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span
                :class="['rounded px-2 py-0.5 text-xs', getVendorColor(item.vendor).bg, getVendorColor(item.vendor).text]"
              >
                {{ getVendorColor(item.vendor).label }}
              </span>
              <span class="rounded bg-purple-200 px-2 py-0.5 text-xs text-purple-900 dark:bg-purple-900/40 dark:text-purple-200">
                {{ item.type }}
              </span>
              <span class="rounded bg-gray-200 px-2 py-0.5 text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-300">
                {{ item.audience === 'developer' ? '👨‍💻 开发者' : '👤 使用者' }}
              </span>
              <span
                class="ml-auto text-xs"
                :class="isExpiringSoon(item.deadline) ? 'font-semibold text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'"
              >
                截止 {{ formatDeadline(item.deadline) }}
                <span
                  v-if="item.confidence < 0.6"
                  class="ml-1 text-amber-600"
                >⚠️ 低置信度</span>
              </span>
            </div>
            <h4 class="mt-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
              <a
                :href="item.link"
                target="_blank"
                rel="noopener noreferrer"
                class="hover:underline"
              >
                {{ item.title }}
                <span class="ml-1 text-xs text-blue-500">↗</span>
              </a>
            </h4>
            <p
              v-if="item.summary"
              class="mt-1 text-xs text-gray-600 dark:text-gray-400"
            >
              {{ item.summary }}
            </p>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>