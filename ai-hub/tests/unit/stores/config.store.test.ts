// tests/unit/stores/config.store.test.ts
// v1.1.16 (2026-08-01): config.store 默认值 + 旧配置 merge 兜底测试
// 覆盖: v2 5 源默认 / fetchIntervalHours 默认 'daily' / 旧 LocalStorage 缺新源 key 补默认

import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useConfigStore } from '@/stores/config.store'

const STORAGE_KEY = 'ai-hub:config'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('v1.1.16 config.store', () => {
  it('默认 fetchIntervalHours = daily (用户拍板每天 1 次)', () => {
    const config = useConfigStore()
    expect(config.fetchIntervalHours).toBe('daily')
  })

  it('默认 enabledSources = v2 5 源全开 (github/llm-search/blogs/rss-mirror/tavily)', () => {
    const config = useConfigStore()
    expect(config.enabledSources).toEqual({
      github: true,
      'llm-search': true,
      blogs: true,
      'rss-mirror': true,
      tavily: true
    })
  })

  it('旧 LocalStorage (v1 源配置) → 缺新源 key 自动补默认 true, 已有选择保留', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      theme: 'dark',
      fetchIntervalHours: 3,
      enabledSources: { github: true, blogs: false }
    }))

    const config = useConfigStore()
    // 已有选择保留
    expect(config.theme).toBe('dark')
    expect(config.fetchIntervalHours).toBe(3)
    expect(config.enabledSources['github']).toBe(true)
    expect(config.enabledSources['blogs']).toBe(false)
    // 缺新源 key 补默认 true
    expect(config.enabledSources['llm-search']).toBe(true)
    expect(config.enabledSources['rss-mirror']).toBe(true)
    expect(config.enabledSources['tavily']).toBe(true)
  })

  it('无 LocalStorage → 全默认', () => {
    const config = useConfigStore()
    expect(config.theme).toBe('auto')
    expect(config.importanceThreshold).toBe(6.0)
  })
})
