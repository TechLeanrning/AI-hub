<script setup lang="ts">
import { ref } from 'vue'
import { useDebugStore } from '@/stores/debug.store'
import { createLogger } from '@/lib/debug-logger'
import DebugPanel from '@/components/common/DebugPanel.vue'

const debug = useDebugStore()
const log = createLogger('M0-home')

const showDebug = ref(false)

function testLog() {
  log.info('Hello from HomeView', { fn: 'testLog', meta: { click: true } })
  log.warn('这是一条 warn 测试')
  log.error('这是一条 error 测试')
  alert('已写入 3 条日志 (info/warn/error)。\n\n- warn/error 始终在 console 可见\n- info 需 URL 加 ?debug=* 或 ?debug=M0-home')
}
</script>

<template>
  <section class="space-y-6 py-8">
    <header>
      <h1 class="text-3xl font-bold">
        🧠 AI Hub
      </h1>
      <p class="mt-2 text-gray-600 dark:text-gray-400">
        AI Intelligence Hub — v0.1 (M0 bootstrapped)
      </p>
    </header>

    <div class="rounded-lg border bg-green-50 p-4 dark:bg-green-900/30">
      <h2 class="mb-2 font-semibold">
        ✅ M0 基础设施已就绪
      </h2>
      <ul class="space-y-1 text-sm text-gray-700 dark:text-gray-300">
        <li>📝 5 个调试基础设施 (logger / trace / error-boundary / url / flags)</li>
        <li>🗃️ 3 个 Pinia store (debug / config / ui)</li>
        <li>🎨 Tailwind + L0-L4 分类色</li>
        <li>🧪 Vitest + happy-dom 测试环境</li>
        <li>📦 TypeScript strict 模式</li>
        <li>🔧 ESLint 9 flat config + Prettier</li>
      </ul>
    </div>

    <div
      v-if="debug.flags.modules.length > 0"
      class="border-l-4 border-yellow-500 bg-yellow-50 p-3 text-sm"
    >
      🐛 当前 DEBUG 模式:<strong>{{ debug.flags.modules.join(', ') }}</strong>
      (浏览器 console 可见 debug/info 日志)
    </div>

    <div class="flex flex-wrap gap-2">
      <button
        class="rounded bg-blue-500 px-4 py-2 text-sm text-white hover:bg-blue-600"
        @click="testLog"
      >
        📝 测试写 3 条日志
      </button>
      <button
        class="rounded bg-gray-200 px-4 py-2 text-sm hover:bg-gray-300 dark:bg-gray-700"
        @click="showDebug = !showDebug"
      >
        🐛 {{ showDebug ? '隐藏' : '显示' }} 调试面板
      </button>
    </div>

    <div
      v-if="showDebug"
      class="rounded-lg border bg-gray-50 p-4 dark:bg-gray-800"
    >
      <DebugPanel />
    </div>

    <div class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-200">
      <strong>调试技巧:</strong>
      <ul class="mt-1 space-y-0.5">
        <li>• URL 加 <code>?debug=*</code> 开启全部模块日志</li>
        <li>• URL 加 <code>?debug=M0-home</code> 只开 HomeView 日志</li>
        <li>• URL 加 <code>?reset=db</code> 清空 IndexedDB</li>
        <li>• console 里 warn/error 始终可见, debug/info 受开关控制</li>
      </ul>
    </div>

    <div class="text-xs text-gray-500">
      下一里程碑: M1 (LLM 双供应商) → M2 (数据源) → M3 (解析) → M4 (存储 + 队列)
    </div>
  </section>
</template>
