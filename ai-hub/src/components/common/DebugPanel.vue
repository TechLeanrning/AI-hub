<script setup lang="ts">
import { ref } from 'vue'
import { useDebugStore } from '@/stores/debug.store'
import { getLogs, clearAllLogs, type LogEntry } from '@/lib/debug-logger'

const debug = useDebugStore()
const allLogs = ref<Record<string, LogEntry[]>>({})

function refreshLogs() {
  const result: Record<string, LogEntry[]> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith('ai-hub:logs:')) {
      const module = key.replace('ai-hub:logs:', '')
      result[module] = getLogs(module)
    }
  }
  allLogs.value = result
}

function exportLogs() {
  refreshLogs()
  const blob = new Blob([JSON.stringify(allLogs.value, null, 2)], {
    type: 'application/json'
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `ai-hub-logs-${new Date().toISOString().split('T')[0]}.json`
  a.click()
  URL.revokeObjectURL(url)
}

function clearLogs() {
  if (confirm('清空所有日志?')) {
    clearAllLogs()
    refreshLogs()
  }
}

function clearDb() {
  if (confirm('清空 IndexedDB? 这会删除所有情报数据!')) {
    indexedDB.deleteDatabase('ai-hub')
    location.reload()
  }
}

// 初始加载
refreshLogs()
</script>

<template>
  <div class="debug-panel space-y-3 text-sm">
    <div class="rounded bg-gray-100 p-3 dark:bg-gray-800">
      <strong>当前 URL flags:</strong>
      <pre class="mt-1 text-xs">{{ JSON.stringify(debug.flags, null, 2) }}</pre>
    </div>

    <div class="flex flex-wrap gap-2">
      <button
        class="rounded bg-blue-500 px-3 py-1 text-xs text-white hover:bg-blue-600"
        @click="exportLogs"
      >
        📥 导出 logs.json
      </button>
      <button
        class="rounded bg-yellow-500 px-3 py-1 text-xs text-white hover:bg-yellow-600"
        @click="clearLogs"
      >
        🧹 清空日志
      </button>
      <button
        class="rounded bg-red-500 px-3 py-1 text-xs text-white hover:bg-red-600"
        @click="clearDb"
      >
        🗑️ 清空 IndexedDB
      </button>
      <button
        class="rounded bg-gray-200 px-3 py-1 text-xs hover:bg-gray-300 dark:bg-gray-700"
        @click="refreshLogs"
      >
        🔄 刷新
      </button>
    </div>

    <details class="rounded border p-2">
      <summary class="cursor-pointer">
        📊 所有日志概览 ({{ Object.keys(allLogs).length }} 个模块)
      </summary>
      <div class="mt-2 max-h-96 space-y-1 overflow-auto text-xs">
        <div
          v-for="(logs, module) in allLogs"
          :key="module"
          class="border-b pb-1"
        >
          <strong>{{ module }}</strong>: {{ logs.length }} 条
          <span
            v-if="logs[0]"
            class="text-gray-500"
          >
            | 最新: [{{ logs[0].level }}] {{ logs[0].message }}
          </span>
        </div>
        <div
          v-if="Object.keys(allLogs).length === 0"
          class="text-gray-500"
        >
          (暂无日志, 点上方"测试写一条日志"生成)
        </div>
      </div>
    </details>
  </div>
</template>
