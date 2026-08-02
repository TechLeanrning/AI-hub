// tests/unit/router/routes.ts
// M9 router 路由表 (测试用副本, 跟 src/router/index.ts 保持一致)
// 用途: 隔离测试用 (避免 import 真实 router 触发 vue-router 全局副作用)

import type { RouteRecordRaw } from 'vue-router'

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: () => import('@/views/HomeView.vue') },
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
    path: '/infra',
    name: 'infra',
    component: () => import('@/views/InfraView.vue'),
    meta: { title: 'Infra Watch' }
  },
  {
    path: '/insight/:id',
    name: 'insight',
    component: () => import('@/views/InsightDetailView.vue'),
    meta: { title: '情报详情' }
  },
  {
    // v2 (2026-07-21): 事件详情 (BriefView 默认 v2 EventList 点击跳此路由)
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
    // v1.1.41: 管理员登录页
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
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundView.vue')
  }
]
