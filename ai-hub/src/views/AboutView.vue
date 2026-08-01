<script setup lang="ts">
// src/views/AboutView.vue
// M9 静态关于页: 项目介绍 + 圣经 §A 定位 + PRD 版本 + 模块状态 + 双 LLM 供应商 + license
// 不引依赖, 不调 store, 纯静态
</script>

<template>
  <section
    class="about-view mx-auto max-w-2xl space-y-6 py-6"
    data-test="about-view"
  >
    <header>
      <h1 class="text-3xl font-bold text-gray-900 dark:text-gray-100">
        🧠 AI Hub
      </h1>
      <p class="mt-2 text-sm text-gray-600 dark:text-gray-400">
        AI Intelligence Hub · v0.1 · M0-M9 done
      </p>
    </header>

    <div
      class="rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-900/30"
      data-test="positioning"
    >
      <h2 class="mb-2 text-sm font-semibold text-blue-900 dark:text-blue-200">
        产品定位
      </h2>
      <p class="text-sm text-blue-800 dark:text-blue-300">
        <strong>AI 认知更新系统</strong> (Cognitive OS for AI)。<br>
        不是 AI 助手, 不是 AI 搜索, 不是 AI 资讯 ——
        而是<strong>帮你理解 AI 正在发生什么变化、哪些变化重要、该关注什么、该做什么</strong>。
      </p>
      <p class="mt-2 text-xs text-blue-700 dark:text-blue-400">
        —— 圣经 v1.2 §A 一句话定位
      </p>
    </div>

    <section data-test="specs">
      <h2 class="mb-2 text-base font-semibold text-gray-900 dark:text-gray-100">
        规格 & 文档
      </h2>
      <ul class="space-y-1 text-sm text-gray-700 dark:text-gray-300">
        <li>📘 <strong>PRD</strong>: v1.5 (2026-07-03) — 9.5/10 工程宪法</li>
        <li>📕 <strong>产品圣经</strong>: v1.2 (2026-07-07 修补) — 13/13 决策拍板</li>
        <li>🛠️ <strong>模块</strong>: M0-M9 全部 done (15 个模块)</li>
        <li>📦 <strong>技术栈</strong>: Vue 3.5 + TypeScript strict + Vite + Pinia + Tailwind + IndexedDB</li>
      </ul>
    </section>

    <section data-test="llm-providers">
      <h2 class="mb-2 text-base font-semibold text-gray-900 dark:text-gray-100">
        LLM 供应商
      </h2>
      <ul class="space-y-1 text-sm text-gray-700 dark:text-gray-300">
        <li>🔥 <strong>火山方舟 Agent Plan</strong>: 主力 (v2 全切 glm-5.2) — chat 推理 + 豆包联网搜索 + embedding</li>
        <li>🧪 <strong>Minimax Plus</strong>: 仅 fallback (adapter 保留, 路由表不引用)</li>
        <li>⭐ <strong>Today's Pick</strong>: 每天 1 条 Top Pick (Top 1 of the day, 5 分钟认知仪式)</li>
      </ul>
    </section>

    <section data-test="data-sources">
      <h2 class="mb-2 text-base font-semibold text-gray-900 dark:text-gray-100">
        数据采集 (v2 五源)
      </h2>
      <ul class="space-y-1 text-sm text-gray-700 dark:text-gray-300">
        <li>📡 <strong>直接抓取</strong>: GitHub Trending + 国内 RSS (雷锋/开源中国/36氪) + 官方镜像 (OpenAI/DeepMind/arXiv/HF)</li>
        <li>🤖 <strong>联网搜索</strong>: 豆包 web_search + Tavily (AI 搜索 API)</li>
        <li>⏰ <strong>服务端预抓取</strong>: 宝塔计划任务每天 03:00 跑 scripts/prefetch.mjs, 打开即见今日内容</li>
      </ul>
    </section>

    <section data-test="architecture">
      <h2 class="mb-2 text-base font-semibold text-gray-900 dark:text-gray-100">
        架构原则
      </h2>
      <ul class="space-y-1 text-sm text-gray-700 dark:text-gray-300">
        <li>🧩 <strong>解耦优先</strong>: 9 个 lib/* 模块独立可测、独立替换</li>
        <li>📐 <strong>上下文可控</strong>: 每模块规格 &lt; 30k tokens</li>
        <li>🤝 <strong>AI 友好协作</strong>: 标准化工作流 + 交接文档 + 单元测试强制</li>
        <li>💰 <strong>成本可控</strong>: Ark 单源路由 + 每天 1 轮预抓取 + 手动抓取</li>
        <li>🔒 <strong>隐私优先</strong>: 用户偏好存 LocalStorage, 不上传任何行为</li>
      </ul>
    </section>

    <div
      class="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
      data-test="license"
    >
      <strong>License</strong>: 私有项目 (圣经 K.12 拍板: 永远不公开源码, 商业化为唯一路线)。<br>
      1 人项目, 2026 Q3 上线 v1。
    </div>

    <footer class="text-center">
      <RouterLink
        to="/"
        class="text-sm text-blue-600 hover:underline"
      >
        ← 返回首页
      </RouterLink>
    </footer>
  </section>
</template>
