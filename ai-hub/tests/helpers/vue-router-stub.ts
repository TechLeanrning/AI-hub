// tests/helpers/vue-router-stub.ts
// M9 测试 helper: 统一给 view 测试加 RouterLink / RouterView stub
// 用途: 消除 "Failed to resolve component: RouterLink" warning + 让 .attributes('href') 可用
//
// 用法: import { routerStubs } from '@/../tests/helpers/vue-router-stub'
//       mount(MyView, { global: { stubs: routerStubs } })

import type { Component } from 'vue'

export const routerStubs: Record<string, Component> = {
  RouterLink: {
    name: 'RouterLink',
    props: ['to'],
    template: '<a :href="typeof to === \'string\' ? to : to?.path" data-test="router-link-stub"><slot /></a>'
  },
  RouterView: {
    name: 'RouterView',
    template: '<div data-test="router-view-stub" />'
  }
}
