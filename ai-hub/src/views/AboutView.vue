<script setup lang="ts">
// src/views/AboutView.vue
// M9 静态关于页 → v1.1.41 改造 (per 用户需求):
//   - 版本更新 + 保留「免费开源」「产品定位」, 下方改为功能介绍 (不暴露技术细节)
//   - 移除: PRD/圣经/模块状态/技术栈/数据源/LLM 供应商/架构原则 (内部信息)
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
        AI Intelligence Hub · 版本 v1.1.41
      </p>
    </header>

    <!-- 免费开源声明 (保留) -->
    <div
      class="rounded-lg border border-green-200 bg-green-50 p-4 dark:border-green-800 dark:bg-green-900/30"
      data-test="open-source"
    >
      <h2 class="mb-2 text-sm font-semibold text-green-900 dark:text-green-200">
        🆓 免费开源
      </h2>
      <p class="text-sm text-green-800 dark:text-green-300">
        本项目 <strong>免费开源</strong>, 欢迎大家使用、提出建议、参与改进。
        <br>
        如果你觉得它有帮助, 可以扫码赞赏支持一下 —— 每一份支持都是继续开发的动力 💚
      </p>
    </div>

    <!-- 赞赏码 -->
    <div
      class="rounded-lg border border-gray-200 bg-white p-4 text-center dark:border-gray-700 dark:bg-gray-800"
      data-test="reward"
    >
      <h2 class="mb-3 text-sm font-semibold text-gray-900 dark:text-gray-100">
        ☕ 赞赏支持
      </h2>
      <img
        src="/reward.jpg"
        alt="微信赞赏码"
        class="mx-auto h-48 w-48 rounded object-contain"
        data-test="reward-qr"
      >
      <p class="mt-3 text-xs text-gray-500 dark:text-gray-400">
        微信扫一扫, 赞赏一杯咖啡 ☕
      </p>
    </div>

    <!-- 产品定位 (保留) -->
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
    </div>

    <!-- v1.1.41: 功能介绍 (面向用户, 不暴露技术细节) -->
    <section data-test="features">
      <h2 class="mb-3 text-base font-semibold text-gray-900 dark:text-gray-100">
        ✨ 功能介绍
      </h2>
      <div class="space-y-3">
        <div
          class="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
          data-test="feature-daily"
        >
          <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
            ⭐ Today's Pick
          </h3>
          <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
            每天精选最重要的 AI 情报, 5 分钟掌握行业动态。汇集 GitHub 热点、AI 新闻、官方博客等多元信息源, 自动筛选出值得关注的内容。
          </p>
        </div>

        <div
          class="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
          data-test="feature-weekly"
        >
          <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
            📊 Weekly Insight
          </h3>
          <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
            每周趋势洞察与深度总结, 附 GitHub 本周 AI 趋势 (热门项目、技术方向占比), 帮你把握一周的行业脉络。
          </p>
        </div>

        <div
          class="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
          data-test="feature-infra"
        >
          <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
            💸 Infra 模型市场
          </h3>
          <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
            主流 AI 模型多维能力对比、厂商动态与活动、LLM API 价格参考 —— 选型、比价一目了然。
          </p>
        </div>

        <div
          class="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
          data-test="feature-decision"
        >
          <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
            🎯 决策卡
          </h3>
          <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
            每条情报附带 AI 行动建议: 影响等级、风险提示、具体行动项与时间窗口 —— 不止是看, 更是"该做什么"。
          </p>
        </div>

        <div
          class="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
          data-test="feature-admin"
        >
          <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
            🔐 管理员模式
          </h3>
          <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
            管理员登录后可按需手动刷新 Daily / Weekly / Infra 数据, 随时获取最新内容。
          </p>
        </div>
      </div>
    </section>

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
