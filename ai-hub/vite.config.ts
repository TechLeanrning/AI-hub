import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    port: 5173,
    // v1.1.6 (2026-07-20): RSS 数据源国内可达性重构
    // - 移除 arxiv/openai/google/mistral (移出 ALL_SOURCES 或 GFW 屏蔽)
    // - 加 leiphone/oschina/36kr (国内实测可达)
    // - deepmind 保留 (GFW 屏蔽, dev 通过 vite proxy 仍可达, prod 需 HK 中转)
    // 走 vite dev proxy 转发到源站, 生产环境 (vite build) 由 nginx 反代
    proxy: {
      '/api/blogs/leiphone': {
        target: 'https://www.leiphone.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/blogs\/leiphone/, '/feed/')
      },
      '/api/blogs/oschina': {
        target: 'https://www.oschina.net',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/blogs\/oschina/, '/news/rss')
      },
      '/api/blogs/36kr': {
        target: 'https://36kr.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/blogs\/36kr/, '/feed')
      },
      '/api/blogs/deepmind': {
        target: 'https://deepmind.google',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/blogs\/deepmind/, '/blog/rss.xml')
      },
      // v1.1.5: 豆包 web search 端点 (open.feedcoopapi.com) dev 也走 vite proxy
      //   - 必须在 /api/ark 之前声明! 否则 /api/ark 会先匹配上 /api/ark/search/...
      //     重写成 /search/search_api/web_search -> ark.cn-beijing.volces.com/search/search_api/web_search -> 404
      //   - 路径: /api/ark/search/search_api/web_search -> https://open.feedcoopapi.com/search_api/web_search
      '/api/ark/search': {
        target: 'https://open.feedcoopapi.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ark\/search/, '')
      },
      // v1.5: 火山方舟 chat API 无 CORS 头, dev 走 vite proxy 中转
      // prod 需 nginx 配等价 proxy (node_ai_hub.conf), baseUrl 在 import.meta.env.DEV 时走相对路径
      '/api/ark': {
        target: 'https://ark.cn-beijing.volces.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ark/, '')
      },
      // v2 (2026-07-21, proposal 2026-07-21-intelligence-pipeline-v2.md §3.3): 三源融合 dev proxy
      // - /api/tavily -> Tavily API (专为 AI agent 设计的搜索, 返回结构化结果 + score)
      // - /api/rss/* -> 4 个官方 RSS 镜像 (openai/deepmind/arxiv/hf, 解决 GFW 屏蔽)
      // prod 由 nginx 反代等价路径 (见 proposal §3.3 nginx 配置片段)
      '/api/tavily': {
        target: 'https://api.tavily.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/tavily/, '')
      },
      // v1.1.19: 博查 Bocha (国内 AI 搜索, Infra 双源融合) — /api/bocha/web-search → api.bochaai.com/v1/web-search
      '/api/bocha': {
        target: 'https://api.bochaai.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/bocha/, '/v1')
      },
      // v1.1.20: 官方定价页 (DeepSeek 起) — 无 CORS 头必须 proxy; /api/official/deepseek → api-docs.deepseek.com/zh-cn/quick_start/pricing
      '/api/official/deepseek': {
        target: 'https://api-docs.deepseek.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/official\/deepseek/, '/zh-cn/quick_start/pricing')
      },
      // v1.1.24: OpenRouter 模型+价格 (免费) — 国内直连 openrouter.ai 常失败, 走 proxy
      // /api/openrouter/api/v1/models -> openrouter.ai/api/v1/models
      '/api/openrouter': {
        target: 'https://openrouter.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/openrouter/, '')
      },
      // v1.1.20: 剔除 arxiv/hf (CORS 重定向拦截 / 500 不可达, 用户拍板) — 保留 openai + deepmind
      '/api/rss/openai': {
        target: 'https://openai.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/rss\/openai/, '/blog/rss.xml')
      },
      '/api/rss/deepmind': {
        target: 'https://deepmind.google',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/rss\/deepmind/, '/blog/rss.xml')
      }
    }
  }
})
