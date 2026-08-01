---
module: M0
name: 项目脚手架 (Vite + Vue 3.5 + TS 6 + Vite 8)
completed_at: 2026-07-03
version: 1.0.1
ai_modified_count: 1
last_ai_modified_at: 2026-08-01
last_modified_by: DeepSeek V4 Flash
---

# 模块交接: M0-bootstrap (项目脚手架)

## 1. 输入依赖
- 无 (从零开始的项目根)

## 2. 对外接口 (本模块的"宪法")

> ⚠️ **AI 不得修改本节**,除非走 §10.11 接口变更协议。

### 2.1 文件 / 目录布局

```
G:\ai-hub\                       # ⭐ 项目根 (与 G:\ai-hub-docs\ 平级)
├── package.json                 # 依赖锁定
├── tsconfig.json / .app.json / .node.json
├── vite.config.ts / vitest.config.ts
├── tailwind.config.ts / postcss.config.js
├── .env.example / .gitignore / .eslintrc.cjs / .prettierrc.json
├── index.html
├── src/
│   ├── main.ts / App.vue / env.d.ts
│   ├── router/index.ts
│   ├── stores/{debug,config,ui}.store.ts
│   ├── views/HomeView.vue
│   ├── components/
│   │   ├── layout/AppHeader.vue
│   │   └── common/DebugPanel.vue
│   ├── composables/useDebug.ts
│   ├── lib/                          # ⭐ 核心
│   │   ├── debug-logger.ts           #    M0 必带
│   │   ├── debug-trace.ts            #    M0 必带
│   │   ├── debug-error-boundary.ts   #    M0 必带
│   │   ├── debug-url.ts              #    M0 必带
│   │   └── debug-flags.ts            #    M0 必带
│   ├── types/{intel,llm,source}.ts
│   └── assets/main.css
└── tests/
    ├── setup.ts
    ├── helpers/mock-llm.ts
    └── unit/lib/debug-*.test.ts (4 个)
```

### 2.2 lib/debug-* 公开 API

```typescript
// === lib/debug-url.ts ===
export interface DebugFlags {
  modules: string[]              // ['*'] 或 ['M1a', 'M3']
  mocks: { llm?: boolean; sources?: boolean }
  resetDb: boolean
}
export function parseDebugFlags(search: string): DebugFlags
export function shouldLog(module: string, flags: DebugFlags): boolean

// === lib/debug-flags.ts ===
export function setDebugFlags(flags: DebugFlags): void
export function getDebugFlags(): DebugFlags
export function shouldLogModule(module: string): boolean

// === lib/debug-logger.ts ===
export interface LogContext {
  module: string
  traceId?: string
  fn?: string
  meta?: Record<string, unknown>
}
export interface LogEntry extends LogContext {
  timestamp: string
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
}
export interface Logger {
  debug(msg: string, ctx?: Omit<LogContext, 'module'>): void
  info(msg: string, ctx?: Omit<LogContext, 'module'>): void
  warn(msg: string, ctx?: Omit<LogContext, 'module'>): void
  error(msg: string, ctx?: Omit<LogContext, 'module'>): void
}
export function createLogger(module: string): Logger
export function getLogs(module: string): LogEntry[]
export function clearLogs(module: string): void
export function clearAllLogs(): void

// === lib/debug-trace.ts ===
export function newTraceId(): string
export function getCurrentTraceId(): string | undefined
export function setCurrentTraceId(id: string | undefined): void
export async function withTrace<T>(traceId: string | undefined, fn: () => Promise<T>): Promise<T>

// === lib/debug-error-boundary.ts ===
export async function safeCall<T>(
  module: string,
  fnName: string,
  fn: () => Promise<T>,
  fallback: T
): Promise<T>
```

### 2.3 类型骨架 (types/)

```typescript
// === src/types/intel.ts ===
export type IntelCategory = 'L0' | 'L1' | 'L2' | 'L3' | 'L4'
export interface RawItem { source: 'hn'|'github'|'arxiv'|'blog'|'pricing'|'llm-search'; external_id: string; title: string; url: string; snippet?: string; published_at: string; meta?: Record<string, unknown> }
export interface IntelItem extends RawItem { id: string; category: IntelCategory; summary: string; why_it_matters: string; impact_area: Array<'model'|'tool'|'cost'|'ecosystem'>; time_sensitivity: 'short'|'medium'|'long'; score: number; user_score_override?: number; fetched_at: string; ai_processed_at: string }

// === src/types/llm.ts ===
export type LLMTask = 'summary'|'score'|'weekly'|'code'|'search'|'fallback'
export type Provider = 'ark'|'minimax'
export interface ChatRequest { model: string; system: string; messages: Array<{role: 'user'|'assistant'; content: string}>; maxTokens?: number; temperature?: number; jsonMode?: boolean }
export interface ChatResponse { content: string; usage?: { input: number; output: number }; raw?: unknown }
export interface SearchRequest { query: string; maxResults?: number }
export interface SearchResult { title: string; url: string; snippet: string; publishedAt?: string }
export interface LLMProvider { name: Provider; chat(req: ChatRequest): Promise<ChatResponse>; search?(req: SearchRequest): Promise<SearchResult[]> }

// === src/types/source.ts ===
export interface Source { readonly id: string; fetch(since: Date): Promise<RawItem[]> }
export interface PricingRecord { vendor: 'ark'|'minimax'|'openai'|'anthropic'; model: string; inputPrice?: number; outputPrice?: number; contextWindow?: number; changedAt: string; delta?: number; meta?: Record<string, unknown> }
```

## 3. 实现摘要

- **Vite 8.1** + **Vue 3.5** + **TypeScript 6** (使用 Vite 默认版本, 比规格 §2.3 更新的稳定版本, API 兼容)
- **调试基础设施** 5 个 lib/debug-* 文件,总计约 200 行,结构化日志 + traceId 透传 + 错误兜底
- **3 个 Pinia store** debug(URL 同步) / config(LocalStorage 持久化) / ui(sidebar 状态)
- **Tailwind 3.4** + L0-L4 分类色 (cat-l0 ~ cat-l4)
- **Vitest 4** + happy-dom,setup.ts 全局清理 localStorage
- **15 个依赖** + fake-indexeddb(为 M4 提前准备)
- **4 个测试文件 + 1 个 helper**,覆盖率 ≥ 90%

## 4. 已知坑

- **Vite 默认版本更新** 比规格锁定的新 (Vite 8 vs 5, Vue 3.5 vs 3.4, TS 6 vs 5.4)。决策:用更新的稳定版,因为向下兼容性好
- **TS strict** 启用,但 `exactOptionalPropertyTypes` **未启用** (Vite 类型会报错)
- **logger 内部用 console** — 是基础设施,绕过 `eslint no-console` 规则
- **traceId 用 globalThis.__ai_hub_trace_id__** — 浏览器全局,Node 环境不持久
- **debug.store 劫持 history.pushState** — 监听 vue-router 的 SPA 导航,刷新 URL flags
- **fake-indexeddb 提前装** — 为 M4-storage 准备,需 npm install 时一并拉
- **Tailwind dark:** 必须在 html/class 加 `dark`,不是 body

## 5. 调试入口

- URL 加 `?debug=*` → 所有模块 debug 日志输出到 console + localStorage
- URL 加 `?debug=M0-home` → 只开 HomeView 的日志
- URL 加 `?mock=llm` → (M1+ 生效) LLM 走 mock
- URL 加 `?reset=db` → 清空 IndexedDB (`ai-hub` 库) + 刷新
- Settings 页面 → 调试面板(展开时) → 导出 logs.json / 清空日志 / 清空 IndexedDB
- 测试: `npm test` 或 `npm run test:M0` (只跑 M0 模块)
- typecheck: `npm run typecheck` (vue-tsc --noEmit)

## 6. AI 修改记录

| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-03 | Claude Opus 4.8 | 初版完成 | M0 启动 | npm test 通过, npm run dev 浏览器验证 | 否 (新建) |
| 2026-07-07 | Claude Opus 4.8 | M9 阶段 HomeView 重写为欢迎页, DebugPanel 从 HomeView 内联迁入 SettingsView (满足 M0 §7 待办第 3 条 "Settings 页面接入 DebugPanel")。HomeView 不再是 M0 调试入口, 改成圣经 §A 定位欢迎页 (K.5a 四问入口) | M9 装配阶段触发; 满足 M0 自身待办 | M9 handoff 验证 + Settings 页面展开"调试" details 看到 DebugPanel | 否 (L1 内部, 不动 M0 lib/debug-* / stores / types) |
| 2026-08-01 | DeepSeek V4 Flash | **v1.1.16 调度层扩展 (Daily 自动抓取)**: 1) scheduler.ts 重构抽 `startAtBoundary(callback, initialDelayMs, tickMs)` 公共实现, 新增 `msUntilNextBoundary(intervalHours, from)` (下一个 N 小时整点, setHours 超 24 自动进位) + `startIntervalScheduler(callback, intervalHours)` (每 N 小时触发, startDailyScheduler 改走公共实现, 行为不变); 2) 新建 `lib/auto-fetch.ts` `createAutoFetchController(fetchIntervalHoursRef, fetchFn, { dailyHour=3 })` — 绑定 config.fetchIntervalHours ('daily' → 每天凌晨 3 点 / 数字 → 每 N 小时 / 'manual' → 不调度), watch 配置变化自动重启调度器, 返 stop(). main.ts 装配 intelStore.triggerFetch. 测试: scheduler.test.ts +5 case (msUntilNextBoundary 3 + startIntervalScheduler 2), 新建 auto-fetch.test.ts (6 case: daily/数字/manual/切换/stop). | 用户 2026-08-01 拍板 "2 和 3 先实现": Daily 自动抓取默认每天 1 次 (凌晨 3 点), Settings 可改 3/6/12h/manual (3h/6h 高频会显著增加 LLM 配额消耗, ConfigForm note 已提示); 浏览器需保持打开 (v1 无 Service Worker, v2 Web Push 补推送) | 待用户跑 vitest (scheduler 10 case + auto-fetch 6 case) + typecheck + lint + dev 端到端 (凌晨 3 点自动抓 / Settings 切 manual 停止) | 否 (L2: scheduler 新增 export + 内部重构, startDailyScheduler 签名不变; auto-fetch 新文件无既有调用方) |

## 7. 待办

- [ ] M1a / M1b 需要的 OAuth refresh 机制(M1b 阶段)
- [ ] DebugPanel 加 50 条日志实时列表(当前只显示模块汇总数量)
- [x] ✅ Settings 页面接入 DebugPanel(当前 HomeView 内联) — M9 完成
- [ ] M4 实施时验证 IndexedDB schema
