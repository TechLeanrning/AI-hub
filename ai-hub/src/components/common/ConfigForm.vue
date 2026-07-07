<script setup lang="ts">
// src/components/common/ConfigForm.vue
// M9 ConfigForm: 5 字段基础表单 (主题/抓取频率/重要性阈值/数据源/默认模型)
// PRD §4.5 + 圣经 §B.4 + config.store LocalStorage 自动持久化 (M0 已实现 watch)
// v1 简化不做: 导入/导出/重置默认/实时预览 (M9 plan 决策表)
//
// 严守 PRD §6.3: 组件 → store (M0) → LocalStorage. 无 composable 层 (跟 DebugPanel 同款).

import { useConfigStore } from '@/stores/config.store'

const config = useConfigStore()

const themeOptions = [
  { value: 'light', label: '☀️ 浅色' },
  { value: 'dark', label: '🌙 深色' },
  { value: 'auto', label: '🖥️ 跟随系统' }
] as const

const fetchIntervalOptions = [
  { value: 1, label: '1 小时' },
  { value: 3, label: '3 小时' },
  { value: 6, label: '6 小时' },
  { value: 12, label: '12 小时' },
  { value: 'manual', label: '仅手动' }
] as const

const sourceList = [
  { key: 'hn', label: 'Hacker News' },
  { key: 'github', label: 'GitHub Trending' },
  { key: 'arxiv', label: 'arXiv 论文' },
  { key: 'blogs', label: '官方博客' }
] as const

const modelOptions = [
  { value: 'auto', label: '自动 (双源均衡)' },
  { value: 'doubao-seed-2-0-mini', label: '豆包 mini (火山方舟)' },
  { value: 'doubao-seed-2-0-pro', label: '豆包 pro (火山方舟)' },
  { value: 'MiniMax-M2.7', label: 'Minimax M2.7' },
  { value: 'glm-5-2', label: 'GLM-5-2 (火山方舟, v3 备选)' }
] as const
</script>

<template>
  <section
    class="config-form space-y-5"
    data-test="config-form"
  >
    <div>
      <label
        for="cfg-theme"
        class="block text-sm font-semibold text-gray-700 dark:text-gray-300"
      >主题</label>
      <select
        id="cfg-theme"
        v-model="config.theme"
        class="mt-1 rounded border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-800"
        data-test="theme-select"
      >
        <option
          v-for="o in themeOptions"
          :key="o.value"
          :value="o.value"
        >
          {{ o.label }}
        </option>
      </select>
    </div>

    <div>
      <label
        for="cfg-fetch"
        class="block text-sm font-semibold text-gray-700 dark:text-gray-300"
      >抓取频率</label>
      <select
        id="cfg-fetch"
        v-model="config.fetchIntervalHours"
        class="mt-1 rounded border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-800"
        data-test="fetch-interval-select"
      >
        <option
          v-for="o in fetchIntervalOptions"
          :key="String(o.value)"
          :value="o.value"
        >
          {{ o.label }}
        </option>
      </select>
    </div>

    <div>
      <label
        for="cfg-threshold"
        class="block text-sm font-semibold text-gray-700 dark:text-gray-300"
      >
        重要性阈值
        <span class="ml-1 font-mono text-xs text-gray-500">
          {{ config.importanceThreshold.toFixed(1) }}
        </span>
      </label>
      <input
        id="cfg-threshold"
        v-model.number="config.importanceThreshold"
        type="range"
        min="0"
        max="10"
        step="0.1"
        class="mt-1 w-full"
        data-test="threshold-slider"
      >
    </div>

    <fieldset class="space-y-1">
      <legend class="text-sm font-semibold text-gray-700 dark:text-gray-300">
        数据源
      </legend>
      <label
        v-for="src in sourceList"
        :key="src.key"
        class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"
      >
        <input
          type="checkbox"
          :checked="config.enabledSources[src.key]"
          :data-test="`source-${src.key}`"
          @change="(e) => (config.enabledSources[src.key] = (e.target as HTMLInputElement).checked)"
        >
        {{ src.label }}
      </label>
    </fieldset>

    <div>
      <label
        for="cfg-model"
        class="block text-sm font-semibold text-gray-700 dark:text-gray-300"
      >默认模型</label>
      <select
        id="cfg-model"
        v-model="config.defaultModel"
        class="mt-1 rounded border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-800"
        data-test="default-model-select"
      >
        <option
          v-for="o in modelOptions"
          :key="o.value"
          :value="o.value"
        >
          {{ o.label }}
        </option>
      </select>
    </div>

    <p
      class="border-t border-gray-200 pt-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400"
      data-test="config-note"
    >
      v1 限制:配置仅本地 LocalStorage 生效,刷新保留;v2 引入账号系统后加云端同步 (圣经 K.11)。
    </p>
  </section>
</template>
