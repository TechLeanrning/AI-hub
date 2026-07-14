// src/main.ts
// 应用入口 (PRD v1.4 §6.2 + M0-bootstrap §7.1)
//
// v1.1.2 改造 (proposal 2026-07-13-infra-ranking-v2 §2.4 + §2.5.3):
//   - 装配 startDailyScheduler, 凌晨 3 点触发 infra.store.refreshAll()
//   - 用户首次进入 /infra 时也走 refreshAll (InfraView.onMounted)

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import './assets/main.css'
import { startDailyScheduler } from './lib/scheduler'
import { useInfraStore } from './stores/infra.store'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)
app.mount('#app')

// v1.1.2: 启动每日凌晨 3 点定时刷新 (排名 + 活动 + 价格 + LLM 抓取)
// Pinia 必须在 useInfraStore() 之前 install, 已上面 app.use(pinia) 完成
const infraStore = useInfraStore()
startDailyScheduler(async () => {
  await infraStore.refreshAll()
}, 3)

// v1.1.3 dev-only: 浏览器 console 一键重置每日 LLM 配额
// 测试期间 quota 用完后, 在 DevTools console 执行:
//   __aiHubResetDailyQuota()        清零 dailyLlmCallCount + 推进 lastDailyReset
//   await __aiHubDailyQuotaStatus()  查看 {used, limit, resetAt}
if (import.meta.env.DEV) {
  import('./lib/sources-ranking-llm').then(({ resetDailyQuota, getDailyQuotaStatus }) => {
    ;(window as unknown as { __aiHubResetDailyQuota: typeof resetDailyQuota }).__aiHubResetDailyQuota = resetDailyQuota
    ;(window as unknown as { __aiHubDailyQuotaStatus: typeof getDailyQuotaStatus }).__aiHubDailyQuotaStatus = getDailyQuotaStatus
  })
}
