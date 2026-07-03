// src/stores/ui.store.ts
// UI 状态: 侧栏/调试面板开合 (PRD v1.4 §6.2 + M8-stores §2)

import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useUIStore = defineStore('ui', () => {
  const sidebarOpen = ref(false)
  const debugPanelOpen = ref(false)

  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value
  }

  function toggleDebugPanel(): void {
    debugPanelOpen.value = !debugPanelOpen.value
  }

  return { sidebarOpen, debugPanelOpen, toggleSidebar, toggleDebugPanel }
})
