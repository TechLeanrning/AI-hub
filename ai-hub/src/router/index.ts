// src/router/index.ts
// M9: 5 主路由 + insight + about + not-found + meta.title + scrollBehavior
// 圣经 K.4 拍板 (v1.2) + PRD v1.5 §3.1 + M9 spec §4.1
//
// 严守 K.4: 不加 /radar /opportunity /timeline /research /future 占位
// 全部路由懒加载 (() => import()) — M9 spec §6 已知坑明确要求

import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

// RouteMeta 类型增强 (让 to.meta.title 类型安全)
declare module 'vue-router' {
  interface RouteMeta {
    title?: string
  }
}

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('@/views/HomeView.vue')
  },
  {
    path: '/brief',
    name: 'brief',
    component: () => import('@/views/BriefView.vue'),
    meta: { title: 'Daily Brief' }
  },
  {
    path: '/weekly',
    name: 'weekly',
    component: () => import('@/views/WeeklyView.vue'),
    meta: { title: 'Weekly Insight' }
  },
  {
    // v1.1.1 新增: 周报详情 (M9 spec only 提前实装, 修复 WeeklyView.onOpen 是 no-op 的 UX bug)
    path: '/weekly/:id',
    name: 'weekly-detail',
    component: () => import('@/views/WeeklyDetailView.vue'),
    meta: { title: 'Weekly 详情' }
  },
  {
    // v1.1.2 改 title (proposal 子决策 7): 'Infra Watch' → 'AI 模型决策'
    path: '/infra',
    name: 'infra',
    component: () => import('@/views/InfraView.vue'),
    meta: { title: 'AI 模型决策' }
  },
  {
    path: '/insight/:id',
    name: 'insight',
    component: () => import('@/views/InsightDetailView.vue'),
    meta: { title: '情报详情' }
  },
  {
    // v2 (2026-07-21): 事件详情 (BriefView 默认走 v2 EventList, 点击跳此路由)
    // 与 /insight/:id 共存: /insight 查 IntelItem (v1 文章级), /event 查 Event (v2 事件级)
    path: '/event/:id',
    name: 'event-detail',
    component: () => import('@/views/EventDetailView.vue'),
    meta: { title: '事件详情' }
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/views/SettingsView.vue'),
    meta: { title: '设置' }
  },
  {
    // v1.1.41: 管理员登录页 (登录后刷新按钮才可用)
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { title: '管理员登录' }
  },
  {
    path: '/about',
    name: 'about',
    component: () => import('@/views/AboutView.vue'),
    meta: { title: '关于' }
  },
  {
    // catch-all 404 (圣经 K.4 范围外, 但 PRD §10.15 推荐兜底)
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundView.vue')
  }
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(_to, _from, savedPosition) {
    if (savedPosition) return savedPosition
    return { top: 0 }
  }
})

// 全局标题更新
router.afterEach((to) => {
  const baseTitle = 'AI Hub'
  document.title = to.meta.title ? `${to.meta.title} · ${baseTitle}` : baseTitle
})
