<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { useDebugStore } from '@/stores/debug.store'

const debug = useDebugStore()
</script>

<template>
  <header class="border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
    <div class="container mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
      <div class="flex items-center gap-6">
        <RouterLink
          to="/"
          class="text-lg font-bold"
        >
          🧠 AI Hub
        </RouterLink>
        <nav
          class="flex gap-4 text-sm"
          data-test="main-nav"
        >
          <RouterLink
            to="/"
            class="hover:underline"
          >
            Home
          </RouterLink>
          <RouterLink
            to="/brief"
            class="hover:underline"
          >
            Brief
          </RouterLink>
          <RouterLink
            to="/weekly"
            class="hover:underline"
          >
            Weekly
          </RouterLink>
        </nav>
      </div>

      <div
        v-if="debug.flags.modules.length > 0"
        class="rounded bg-yellow-100 px-2 py-1 text-xs text-yellow-900"
      >
        DEBUG: {{ debug.flags.modules.join(', ') }}
      </div>
    </div>
  </header>
</template>
