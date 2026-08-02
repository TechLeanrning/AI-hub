// src/main.ts
// 应用入口 (PRD v1.4 §6.2 + M0-bootstrap §7.1)
//
// v1.1.2 改造 (proposal 2026-07-13-infra-ranking-v2 §2.4 + §2.5.3):
//   - 装配 startDailyScheduler, 凌晨 3 点触发 infra.store.refreshAll()
//   - 用户首次进入 /infra 时也走 refreshAll (InfraView.onMounted)

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { toRef } from 'vue'
import App from './App.vue'
import { router } from './router'
import './assets/main.css'
import { startDailyScheduler } from './lib/scheduler'
import { createAutoFetchController } from './lib/auto-fetch'
import { useInfraStore } from './stores/infra.store'
import { useIntelStore } from './stores/intel.store'
import { useConfigStore } from './stores/config.store'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)
app.mount('#app')

// v1.1.2: 启动每日凌晨 3 点定时刷新 (排名 + 活动 + 价格 + LLM 抓取)
// v1.1.39 改造 (per 用户需求 "不要全部刷新, 每个刷新都是单独的"):
//   - 不再调 refreshAll (已删除), 拆成 3 个独立调度器
//   - 每个维度走 refreshXxxIfDue: 当天已刷过 → 跳过该维度 (不消耗配额)
//   - 任一维度失败/跳过不影响其他
// Pinia 必须在 useInfraStore() 之前 install, 已上面 app.use(pinia) 完成
const infraStore = useInfraStore()
startDailyScheduler(async () => {
  await infraStore.refreshRankingIfDue()
}, 3)
startDailyScheduler(async () => {
  await infraStore.refreshCampaignsIfDue()
}, 3)
startDailyScheduler(async () => {
  await infraStore.refreshLlmPricingIfDue()
}, 3)

// v1.1.16: Daily 自动抓取 — 默认每天 1 次 (凌晨 3 点, 用户拍板), Settings 可改 3/6/12h/manual
// - watch config.fetchIntervalHours 变化自动重启 (auto-fetch.ts 内部)
// - 浏览器必须保持打开 (v1 无 Service Worker; v2 Web Push 补推送触发)
// - toRef: Pinia setup store 访问 ref 时已 unwrap, 需包 toRef 才拿到 Ref
const intelStore = useIntelStore()
const configStore = useConfigStore()
createAutoFetchController(toRef(configStore, 'fetchIntervalHours'), async () => {
  await intelStore.triggerFetch()
})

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
