# 模块规格: M0-bootstrap (项目脚手架 + 调试基础设施)

> **模块**: M0-bootstrap
> **依赖**: 无 (从零开始)
> **预估工期**: 0.5 天
> **实施者**: AI 协作
> **关联文档**: PRD v1.4 §6 + §10.5 + §10.6 · `ai-workflow.md` §7 · `docs/templates/`

---

## 1. 输入依赖

**无**。这是项目第一个模块,从空目录开始。

---

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 PRD §10.11 接口变更协议。

### 2.1 调试基础设施 (强制交付,所有模块依赖)

```typescript
// === lib/debug-logger.ts ===
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export interface LogContext { module: string; traceId?: string; fn?: string; meta?: Record<string, unknown> }
export interface Logger {
  debug(msg: string, ctx?: Omit<LogContext, 'module'>): void
  info(msg: string, ctx?: Omit<LogContext, 'module'>): void
  warn(msg: string, ctx?: Omit<LogContext, 'module'>): void
  error(msg: string, ctx?: Omit<LogContext, 'module'>): void
}
export function createLogger(module: string): Logger

// === lib/debug-trace.ts ===
export function newTraceId(): string                            // 'tr-{ts}-{rand6}'
export function getCurrentTraceId(): string | undefined         // 从 AsyncLocalStorage 取 (Node) / 全局变量 (Browser)

// === lib/debug-error-boundary.ts ===
export async function safeCall<T>(
  module: string,
  fnName: string,
  fn: () => Promise<T>,
  fallback: T
): Promise<T>
```

### 2.2 URL 调试参数解析 (强制交付)

```typescript
// === lib/debug-url.ts ===
export interface DebugFlags {
  modules: string[]                        // ['*'] 或 ['M1a', 'M3']
  mocks: { llm?: boolean; sources?: boolean }  // true = 用 mock
  resetDb: boolean
  raw: URLSearchParams                     // 透传给需要更多参数的地方
}

export function parseDebugFlags(search: string): DebugFlags
export function shouldLog(module: string, flags: DebugFlags): boolean
```

### 2.3 包列表 (锁定,禁止新增)

```jsonc
// package.json (强制版本)
{
  "dependencies": {
    "vue": "^3.4.0",
    "vue-router": "^4.3.0",
    "pinia": "^2.1.0",
    "idb": "^8.0.0",
    "dayjs": "^1.11.0",
    "markdown-it": "^14.0.0",
    "@headlessui/vue": "^1.7.0"
  },
  "devDependencies": {
    "vite": "^5.0.0",
    "typescript": "^5.4.0",
    "vue-tsc": "^2.0.0",
    "tailwindcss": "^3.4.0",
    "postcss": "^8.4.0",
    "autoprefixer": "^10.4.0",
    "vitest": "^1.4.0",
    "@vue/test-utils": "^2.4.0",
    "happy-dom": "^14.0.0",
    "@playwright/test": "^1.43.0",
    "eslint": "^8.57.0",
    "@vue/eslint-config-typescript": "^13.0.0",
    "prettier": "^3.2.0"
  }
}
```

**禁止新增依赖**。所有模块只能用本列表的包。需要新依赖 → 走 PRD §10.11 协议。

---

## 3. 文件结构 (强制布局)

```
ai-hub/                                  # 项目根 (与 docs/ 平级,在 docs/../)
├── src/
│   ├── main.ts                          # 入口
│   ├── App.vue                          # 根组件
│   ├── router/
│   │   └── index.ts                     # 路由骨架 (M9 才完整)
│   ├── stores/
│   │   ├── config.store.ts             # 用户配置 (主题/刷新频率)
│   │   ├── ui.store.ts                 # UI 状态 (侧栏/调试面板开合)
│   │   └── debug.store.ts              # ⭐ 调试状态 (从 URL flags 同步)
│   ├── views/
│   │   └── HomeView.vue                 # 临时首页,显示 "AI Hub bootstrapped"
│   ├── components/
│   │   ├── layout/
│   │   │   └── AppHeader.vue
│   │   └── common/
│   │       └── DebugPanel.vue          # ⭐ 调试面板 (Settings 内可见)
│   ├── composables/
│   │   └── useDebug.ts                 # ⭐ 调试面板用
│   ├── lib/                             # 见 §3.1
│   ├── types/
│   │   ├── intel.ts                    # 初始 IntelItem + RawItem
│   │   ├── llm.ts                      # LLMProvider / ChatRequest 等
│   │   └── source.ts                   # Source 接口
│   ├── assets/
│   │   └── main.css                    # Tailwind 入口
│   └── env.d.ts                         # Vite 环境变量类型
├── public/
│   └── favicon.ico
├── tests/
│   ├── unit/
│   │   └── lib/
│   │       └── debug/                  # ⭐ debug-* 的单元测试
│   └── helpers/
│       └── mock-llm.ts                 # ⭐ Mock 模板 (PRD §10.7.3)
├── docs/                                # ⭐ 把 G:\ai-hub-docs\docs\ 关键部分软链/复制进来
│   ├── handoff/M0-bootstrap.md         # 本模块自己的 handoff
│   └── templates/                      # 复制 G:\ai-hub-docs\docs\templates\ 内容
├── .env.example                         # ⭐ 环境变量模板 (无 secret)
├── .env.local                           # ⭐ gitignore,但留 .example
├── .gitignore
├── .eslintrc.cjs
├── .prettierrc.json
├── index.html
├── package.json
├── postcss.config.js
├── README.md
├── tailwind.config.ts
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

### 3.1 lib/ 目录 (M0 部分)

```
src/lib/
├── debug-logger.ts          # ⭐ M0
├── debug-trace.ts           # ⭐ M0
├── debug-error-boundary.ts  # ⭐ M0
├── debug-url.ts             # ⭐ M0
└── utils/
    ├── index.ts             # 通用工具 (暂留空,M3 之后填)
    └── time.ts              # dayjs 包装
```

### 3.2 tests/ 强制结构

```
tests/
├── unit/
│   └── lib/
│       ├── debug-logger.test.ts
│       ├── debug-trace.test.ts
│       ├── debug-error-boundary.test.ts
│       └── debug-url.test.ts
└── helpers/
    ├── mock-llm.ts          # ⭐ PRD §10.7.3 模板
    └── reset-db.ts          # ?reset=db 用的清理工具
```

---

## 4. 关键实现细节

### 4.1 lib/debug-logger.ts

**核心逻辑**:
- `createLogger('M1a')` → 返回 `Logger`
- 日志输出到 `console` + `localStorage['ai-hub:logs:M1a']`(数组,最多 200 条,环形)
- DEBUG 模式开关: `?debug=M1a` 或 `?debug=*`
- 没开 DEBUG 时,warn/error 仍输出到 console,debug/info 静默
- 输出格式: `[2026-07-15T10:30:00.000Z] [INFO] [M1a] [tr-xxx-yyy] msg {meta}`
- 导出 `getLogs(module: string): LogEntry[]` 给 DebugPanel 用
- 导出 `clearLogs(module: string): void` 给清空按钮用

**关键约束**:
- 任何模块不得直接 console.log (用本 logger)
- TypeScript strict
- 文件 ≤ 200 行

### 4.2 lib/debug-trace.ts

**核心逻辑**:
- `newTraceId()` → `'tr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)`
- `getCurrentTraceId()` → 浏览器用 `globalThis.__ai_hub_trace_id__`,Node 用 `AsyncLocalStorage`
- 提供 `withTrace(traceId, fn)` 高阶函数,自动 set + restore
- **重点**: traceId 必须能在 LLM client → parser → sources 全链路传递

### 4.3 lib/debug-error-boundary.ts

**核心逻辑**:
- `safeCall('M1a', 'fetchIntel', async () => {...}, fallback)` 包 try-catch
- 捕获错误后:
  - 调 `log.error(fnName + ' failed', { error, stack })`
  - 返回 fallback
- 不静默:必须记录

### 4.4 lib/debug-url.ts

**核心逻辑**:
- `parseDebugFlags('?debug=M1a,M3&mock=llm&reset=db')` → `{modules:['M1a','M3'], mocks:{llm:true}, resetDb:true}`
- `shouldLog('M1a', flags)` → `true` (因为 flags.modules 包含 'M1a')
- `shouldLog` 还支持 `'*'` 通配

### 4.5 stores/debug.store.ts

**Pinia store**:
```typescript
export const useDebugStore = defineStore('debug', () => {
  const flags = ref<DebugFlags>(parseDebugFlags(window.location.search))
  // 监听 popstate / pushstate,在 SPA 路由变化时重新 parse
  // 暴露给 DebugPanel 用
  return { flags, shouldLog: (m: string) => shouldLog(m, flags.value) }
})
```

### 4.6 components/common/DebugPanel.vue

**UI 要求**:
- 默认隐藏在 Settings 页面右上角"调试"折叠区
- 展开后显示:
  - 当前 URL flags
  - 所有模块最近 50 条日志 (按模块 tab 分组)
  - 一键"导出 logs.json" 按钮 → 下载文件
  - 一键"清空 IndexedDB" 按钮 → 弹确认
  - 一键"清空所有日志" 按钮
- 表格形式: 时间 | 级别 | 模块 | traceId | 消息

### 4.7 env.d.ts + .env.example

```typescript
// env.d.ts
/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_ARK_API_KEY: string
  readonly VITE_MINIMAX_API_KEY: string
  readonly VITE_DEBUG_DEFAULT: string  // 'M1a,M3' or '*'
}
```

```bash
# .env.example (无 secret,只占位)
VITE_ARK_API_KEY=your_ark_api_key_here
VITE_MINIMAX_API_KEY=your_minimax_api_key_here
VITE_DEBUG_DEFAULT=off
```

### 4.8 Tailwind 配置

- 启用 darkMode: 'class'
- content: ['./index.html', './src/**/*.{vue,ts}']
- 加 L0-L4 颜色 token (L0=紫,L1=蓝,L2=绿,L3=橙,L4=红)
- 主题切换支持系统 (`@media (prefers-color-scheme: dark)`)

### 4.9 TypeScript 配置 (tsconfig.json)

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,                   // ⭐ 强制
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": true,
    "noFallthroughCasesInSwitch": true,
    "useDefineForClassFields": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*", "tests/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

### 4.10 Vite 配置 (vite.config.ts)

```typescript
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: { port: 5173 },
  test: {
    environment: 'happy-dom',
    globals: true,
    coverage: { enabled: true, reporter: ['text', 'lcov'] }
  }
})
```

### 4.11 路由 (router/index.ts) — 临时骨架

```typescript
import { createRouter, createWebHistory } from 'vue-router'

const routes = [
  { path: '/', name: 'home', component: () => import('@/views/HomeView.vue') },
  // M5-M7 之后才加 /brief /weekly /infra
]

export const router = createRouter({
  history: createWebHistory(),
  routes
})
```

---

## 5. 测试要求

| 文件 | 测试点 |
|---|---|
| `debug-logger.test.ts` | createLogger 返回 4 个方法 / 写入 localStorage / 200 条环形覆盖 / DEBUG 开关 |
| `debug-trace.test.ts` | newTraceId 格式正确 / withTrace 设置并恢复 / 浏览器/Node 兼容 |
| `debug-error-boundary.test.ts` | 成功路径返回 / 失败路径返回 fallback + error 日志 / 不静默吞错误 |
| `debug-url.test.ts` | parseDebugFlags 解析各种组合 / shouldLog 支持通配 |

**覆盖目标**: 每个文件 ≥ 90% 行覆盖 (这是基础设施,质量要求高)

---

## 6. 已知坑 (AI 实施时务必读)

- **TS strict + exactOptionalPropertyTypes**: 严格到多余字段会报错,Linter 会大量 warning,**别慌,改对就好**
- **Vite env 变量**: 必须 `VITE_` 前缀,否则读不到
- **localStorage 在 Node 环境不可用**: logger 在测试环境需要 mock (happy-dom 内可用)
- **AsyncLocalStorage**: Node 22+ 自带,浏览器不需要 (用全局变量)
- **Tailwind content 路径**: 必须包含 `./src/**/*.{vue,ts}`,否则样式不上
- **happy-dom vs jsdom**: 用 happy-dom,更快,但部分 API 不全 (如 `structuredClone` 之前缺失)

---

## 7. 自检清单 (实施后必走)

```
□ npm create vite 项目后,目录结构和本规格 §3 一致
□ 所有 lib/debug-* 文件存在且通过单元测试 (覆盖率 ≥ 90%)
□ URL 加 ?debug=M1a 时,console 能看到 [DEBUG] [M1a] 输出
□ URL 加 ?debug=* 时,所有模块的 debug 输出
□ URL 加 ?reset=db 时,IndexedDB 被清空
□ tsconfig.json 严格按 §4.9 配置
□ .env.example 存在,.env.local 已 gitignore
□ npm run dev 启动后,首页显示 "AI Hub bootstrapped"
□ npm test 全部通过
□ npm run typecheck 0 error
□ npm run lint 0 error
□ handoff/M0-bootstrap.md 写完 (§6 至少 1 行)
```

---

## 8. 交付物清单

| 类型 | 路径 |
|---|---|
| 代码 | 整个 `ai-hub/` 项目骨架 |
| 测试 | `tests/unit/lib/debug-*.test.ts` (4 个) |
| Handoff | `docs/handoff/M0-bootstrap.md` |
| 临时首页 | `src/views/HomeView.vue` 显示 "AI Hub bootstrapped v0.1" |

---

## 9. 后续模块依赖 M0 提供的

| 后续模块 | 用 M0 的什么 |
|---|---|
| M1a / M1b | `createLogger`, `newTraceId`, `safeCall` |
| M2a / M2b | `parseDebugFlags`, `?mock=sources` |
| M3 | `safeCall` 包 LLM 调用 |
| M4 | `?reset=db`, `DebugPanel` |
| M5-M7 | `DebugPanel` 接入 Settings |
| M8 | `useDebugStore` |
| M9 | 路由 + ?debug=* 全链路贯通 |

---

> **本规格版本**: v1.0 (2026-07-03)
>
> **关联**: PRD v1.4 §6 §10.5 §10.6 · ai-workflow.md §3 §6
>
> **下一步**: 实施完 M0 后,写 `docs/handoff/M0-bootstrap.md`,才能开 M1a