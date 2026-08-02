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

  it('默认 enabledSources = v2 5 源 (github/llm-search/blogs/tavily 开, rss-mirror 关)', () => {
    // v1.1.33: rss-mirror 默认关 (GFW 反代最慢, 与 blogs 重叠, 用户可 Settings 开)
    const config = useConfigStore()
    expect(config.enabledSources).toEqual({
      github: true,
      'llm-search': true,
      blogs: true,
      'rss-mirror': false,
      tavily: true
    })
  })

  it('旧 LocalStorage (v1 源配置) → 缺新源 key 自动补默认, 已有选择保留', () => {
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
    // 缺新源 key 补默认
    expect(config.enabledSources['llm-search']).toBe(true)
    expect(config.enabledSources['rss-mirror']).toBe(false)  // v1.1.33: 新默认关
    expect(config.enabledSources['tavily']).toBe(true)
  })

  it('v1.1.39: weeklyGithubEnabled 默认 true', () => {
    const config = useConfigStore()
    expect(config.weeklyGithubEnabled).toBe(true)
  })

  it('v1.1.39: 旧 LocalStorage 缺 weeklyGithubEnabled → 补默认 true', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: 'dark' }))
    const config = useConfigStore()
    expect(config.weeklyGithubEnabled).toBe(true)
  })

  it('v1.1.39: 关闭开关 → 持久化, 重读保留', () => {
    const config = useConfigStore()
    config.weeklyGithubEnabled = false
    const reloaded = useConfigStore()
    expect(reloaded.weeklyGithubEnabled).toBe(false)
  })

  it('无 LocalStorage → 全默认', () => {
    const config = useConfigStore()
    expect(config.theme).toBe('auto')
    expect(config.importanceThreshold).toBe(6.0)
  })
})
