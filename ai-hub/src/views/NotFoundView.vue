<script setup lang="ts">
// src/views/NotFoundView.vue
// M9 404 兜底页: 大字 + 副文案 + 3 个回首页入口 (Daily Brief / Home / About)
</script>

<template>
  <section
    class="not-found-view mx-auto max-w-xl space-y-6 py-16 text-center"
    data-test="not-found-view"
  >
    <div
      class="text-7xl font-bold text-gray-300 dark:text-gray-600"
      data-test="404"
    >
      404
    </div>
    <h1 class="text-2xl font-semibold text-gray-700 dark:text-gray-200">
      页面不存在
    </h1>
    <p class="text-sm text-gray-500 dark:text-gray-400">
      你访问的路由不在 v1 范围 (圣经 K.4 拍板 5 路由 + InsightDetailView + About + 404)
    </p>

    <div class="flex flex-wrap justify-center gap-3 pt-4">
      <RouterLink
        to="/"
        class="rounded bg-blue-500 px-4 py-2 text-sm text-white hover:bg-blue-600"
        data-test="link-home"
      >
        ← 返回首页
      </RouterLink>
      <RouterLink
        to="/brief"
        class="rounded border border-gray-300 px-4 py-2 text-sm hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
        data-test="link-brief"
      >
        📅 Daily Brief
      </RouterLink>
      <RouterLink
        to="/about"
        class="rounded border border-gray-300 px-4 py-2 text-sm hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
        data-test="link-about"
      >
        关于
      </RouterLink>
    </div>
  </section>
</template>
