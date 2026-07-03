// src/stores/config.store.ts
// 用户配置: 主题/抓取频率/重要性阈值/数据源开关 (LocalStorage 持久化)
// PRD v1.4 §4.5 + M8-stores §4.2

import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

const STORAGE_KEY = 'ai-hub:config'

interface Config {
  theme: 'light' | 'dark' | 'auto'
  fetchIntervalHours: 1 | 3 | 6 | 12 | 'manual'
  importanceThreshold: number
  enabledSources: Record<string, boolean>
  defaultModel: 'auto' | string
}

const DEFAULTS: Config = {
  theme: 'auto',
  fetchIntervalHours: 3,
  importanceThreshold: 6.0,
  enabledSources: { hn: true, github: true, arxiv: true, blogs: true },
  defaultModel: 'auto'
}

function load(): Config {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<Config>
    return { ...DEFAULTS, ...parsed }
  } catch {
    return { ...DEFAULTS }
  }
}

export const useConfigStore = defineStore('config', () => {
  const initial = load()
  const theme = ref<Config['theme']>(initial.theme)
  const fetchIntervalHours = ref<Config['fetchIntervalHours']>(initial.fetchIntervalHours)
  const importanceThreshold = ref(initial.importanceThreshold)
  const enabledSources = ref(initial.enabledSources)
  const defaultModel = ref(initial.defaultModel)

  function save() {
    const data: Config = {
      theme: theme.value,
      fetchIntervalHours: fetchIntervalHours.value,
      importanceThreshold: importanceThreshold.value,
      enabledSources: enabledSources.value,
      defaultModel: defaultModel.value
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    } catch {
      // quota 满, 静默
    }
  }

  watch([theme, fetchIntervalHours, importanceThreshold, enabledSources, defaultModel], save, {
    deep: true
  })

  return { theme, fetchIntervalHours, importanceThreshold, enabledSources, defaultModel }
})
