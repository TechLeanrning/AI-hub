// src/router/index.ts
// 路由注册 (M0 阶段只有 Home, M7 阶段加 /brief /weekly)
// PRD v1.4 §3.1 + M0-bootstrap §4.11 + M7-handoff (commit update__M7)
// 注: /infra /insight/:id /settings /about 仍待 M9 实装

import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('@/views/HomeView.vue') },
    { path: '/brief', name: 'brief', component: () => import('@/views/BriefView.vue') },
    { path: '/weekly', name: 'weekly', component: () => import('@/views/WeeklyView.vue') }
  ]
})

router.afterEach((to) => {
  const baseTitle = 'AI Hub'
  document.title = to.name && to.name !== 'home' ? `${String(to.name)} · ${baseTitle}` : baseTitle
})
