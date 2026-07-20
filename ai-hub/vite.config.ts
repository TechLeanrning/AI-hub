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
      }
    }
  }
})
