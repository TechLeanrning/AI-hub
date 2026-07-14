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
    // v1.4: RSS 数据源 (arxiv + 4 官方博客) 直连受浏览器 CORS 阻止
    // 走 vite dev proxy 转发到源站, 生产环境 (vite build) 不需要 (Vercel/Netlify 自己配)
    proxy: {
      '/api/arxiv': {
        target: 'https://export.arxiv.org',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/arxiv/, '/rss')
      },
      '/api/blogs/openai': {
        target: 'https://openai.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/blogs\/openai/, '/blog/rss.xml')
      },
      // v1.5: 移除 /api/blogs/anthropic (Anthropic RSS 已下线, 见 M2a handoff §6)
      '/api/blogs/google': {
        target: 'http://blog.google',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/blogs\/google/, '/technology/ai/rss/')
      },
      '/api/blogs/deepmind': {
        target: 'https://deepmind.google',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/blogs\/deepmind/, '/blog/rss.xml')
      },
      '/api/blogs/mistral': {
        target: 'https://mistral.ai',
        changeOrigin: true,
        // v1.5: 改 /rss.xml (Part D 同步修, 原 /news/rss/ 实测 404)
        rewrite: (path) => path.replace(/^\/api\/blogs\/mistral/, '/rss.xml')
      },
      // v1.1.5: 豆包 web search 端点 (open.feedcoopapi.com) dev 也走 vite proxy
      //   - 必须在 /api/ark 之前声明! 否则 /api/ark 会先匹配上 /api/ark/search/...
      //     重写成 /search/search_api/web_search → ark.cn-beijing.volces.com/search/search_api/web_search → 404
      //   - 路径: /api/ark/search/search_api/web_search → https://open.feedcoopapi.com/search_api/web_search
      '/api/ark/search': {
        target: 'https://open.feedcoopapi.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ark\/search/, '')
      },
      // v1.5: 火山方舟 chat API 无 CORS 头, dev 走 vite proxy 中转
      // prod 需 Vercel/Netlify 配等价 proxy, baseUrl 在 import.meta.env.DEV 时走相对路径
      '/api/ark': {
        target: 'https://ark.cn-beijing.volces.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ark/, '')
      }
    }
  }
})
