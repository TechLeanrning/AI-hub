/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

// 用于 lib/debug-trace.ts 的 traceId 存储 (浏览器全局)
declare global {
  var __ai_hub_trace_id__: string | undefined
}

export {}
