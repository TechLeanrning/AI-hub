// tests/unit/router/router.test.ts
// M9 router: 5 主路由 + insight + about + not-found + scrollBehavior + afterEach
// smoke 测试: 路由表 / 懒加载 / 404 兜底 / 全局标题
//
// 关键: 测试用 tests/unit/router/routes.ts 副本 (避免 import 真实 src/router/index.ts 触发副作用)
// afterEach 钩子在测试中手写, 跟 src/router/index.ts 保持一致

import { describe, it, expect, beforeEach } from 'vitest'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { routes } from './routes'

let router: Router
let baseTitle = 'AI Hub'

// 跟 src/router/index.ts afterEach 完全一致 (副本同步, 改动时两边都要改)
function applyAfterEach(r: Router): void {
  r.afterEach((to) => {
    document.title = to.meta.title ? `${to.meta.title} · ${baseTitle}` : baseTitle
  })
}

beforeEach(() => {
  baseTitle = 'AI Hub'
  document.title = ''
  router = createRouter({
    history: createMemoryHistory(),
    routes
  })
  applyAfterEach(router)
})

describe('M9 router', () => {
  it('路由表 10 条 (5 主 + insight + event + about + login + not-found)', () => {
    expect(router.getRoutes()).toHaveLength(10)
  })

  it('5 主路由 + insight + about + login 全部懒加载 (component 是函数)', () => {
    const mainRoutes = ['home', 'brief', 'weekly', 'infra', 'insight', 'settings', 'about', 'login']
    for (const name of mainRoutes) {
      const r = router.getRoutes().find((x) => x.name === name)
      expect(r, `route ${name} exists`).toBeDefined()
      expect(typeof r?.components?.default, `${name}.component 是函数`).toBe('function')
    }
  })

  it('catch-all /:pathMatch(.*)* 兜底 → not-found', async () => {
    await router.push('/not/exists/path')
    expect(router.currentRoute.value.name).toBe('not-found')
  })

  it('meta.title 触发全局 afterEach 设置 document.title', async () => {
    await router.push('/brief')
    await router.isReady()
    // afterEach 在 navigation 完成后触发
    expect(document.title).toBe(`Daily Brief · ${baseTitle}`)
  })

  it('不匹配 meta.title 时 (例如 /) → 仅显示 baseTitle', async () => {
    await router.push('/')
    await router.isReady()
    expect(document.title).toBe('AI Hub')
  })

  it('路由有 meta.title 时类型增强 (RouteMeta interface)', () => {
    const route = router.getRoutes().find((r) => r.name === 'brief')
    expect(route?.meta.title).toBe('Daily Brief')
  })
})
