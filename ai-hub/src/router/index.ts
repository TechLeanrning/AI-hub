// src/router/index.ts
// 路由骨架 (M0 阶段只有 Home, M9 阶段才完整)
// PRD v1.4 §3.1 + M0-bootstrap §4.11

import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('@/views/HomeView.vue') }
    // M5-M7 之后才加 /brief /weekly /infra /insight/:id /settings /about
  ]
})

router.afterEach((to) => {
  const baseTitle = 'AI Hub'
  document.title = to.name && to.name !== 'home' ? `${String(to.name)} · ${baseTitle}` : baseTitle
})
