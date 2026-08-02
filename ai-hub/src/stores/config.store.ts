// src/stores/config.store.ts
// 用户配置: 主题/抓取频率/重要性阈值/数据源开关 (LocalStorage 持久化)
// PRD v1.4 §4.5 + M8-stores §4.2

import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

const STORAGE_KEY = 'ai-hub:config'

interface Config {
  theme: 'light' | 'dark' | 'auto'
  // v1.1.16: 加 'daily' (每天 1 次凌晨 3 点, 用户 2026-08-01 拍板默认) — 自动抓取频率
  fetchIntervalHours: 1 | 3 | 6 | 12 | 'daily' | 'manual'
  importanceThreshold: number
  // v1.1.16: 默认改 v2 5 源 (github/llm-search/blogs/rss-mirror/tavily); hn/arxiv 是 v1 历史源已移除
  // v1.1.33: rss-mirror 默认关 (用户反馈"抓取太慢, 不需要的源先屏蔽" — GFW 反代最慢,
  //   openai/deepmind 官方 RSS 与 blogs-deepmind 内容重叠, 可在 Settings 重新开启)
  enabledSources: Record<string, boolean>
  // v1.1.39: 周报 GitHub 板块 (language 占比饼图 + 万星 Top3), 关闭省 GitHub API 配额
  weeklyGithubEnabled: boolean
  // v1.1.18: 移除 defaultModel (审计 A3 拍板: 死配置, 路由已全切 glm-5.2 无选择必要; v2 账号系统时再支持)
}

const DEFAULTS: Config = {
  theme: 'auto',
  fetchIntervalHours: 'daily',
  importanceThreshold: 6.0,
  enabledSources: { github: true, 'llm-search': true, blogs: true, 'rss-mirror': false, tavily: true },
  weeklyGithubEnabled: true
}

function load(): Config {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<Config>
    // v1.1.16: enabledSources 嵌套 merge — 旧 LocalStorage (v1 源) 缺新源 key 时补默认 true,
    //   用户已有选择 (github 等) 保留
    const enabledSources = { ...DEFAULTS.enabledSources, ...(parsed.enabledSources ?? {}) }
    return { ...DEFAULTS, ...parsed, enabledSources }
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
  const weeklyGithubEnabled = ref(initial.weeklyGithubEnabled)

  function save() {
    const data: Config = {
      theme: theme.value,
      fetchIntervalHours: fetchIntervalHours.value,
      importanceThreshold: importanceThreshold.value,
      enabledSources: enabledSources.value,
      weeklyGithubEnabled: weeklyGithubEnabled.value
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    } catch {
      // quota 满, 静默
    }
  }

  watch([theme, fetchIntervalHours, importanceThreshold, enabledSources, weeklyGithubEnabled], save, {
    deep: true
  })

  return { theme, fetchIntervalHours, importanceThreshold, enabledSources, weeklyGithubEnabled }
})
