---
id: 20260708-ark-cors-vite-proxy
title: Ark Chat dev 环境 CORS 修复 (Vite proxy)
status: accepted
type: interface
created_at: 2026-07-08
decided_at: 2026-07-08
decided_by: Owner
related_prd_sections: ["§7.3", "§10.15"]
affected_modules: [M1a, M0]
---

## §1 背景

### 1.1 触发事件

2026-07-08 修复 baseUrl 后（`/api/v3` → `/api/plan/v3`），跑通真 chat 调用，但 dev 环境 `npx vitest run` 之外的浏览器端调用仍报：

```
M3: classify failed → "network error: Failed to fetch"
M1d: retry 1/2 → 2/2 → 最终失败
```

`Failed to fetch` 是浏览器原生错误（不是 HTTP 状态码），**根因 = CORS** — 浏览器从 `http://localhost:5173` 发请求到 `https://ark.cn-beijing.volces.com` 没有 CORS 头，被浏览器拦截。

### 1.2 为什么需要 proxy

- 火山方舟 chat API 是**服务端调用**设计（无 CORS 头）
- 浏览器直连永远会失败
- 生产环境（Vercel/Netlify）走服务端代理解决
- **dev 环境**（`npm run dev` 本地）需要 Vite dev proxy 中转

### 1.3 现有先例

M0 启动时 `vite.config.ts` 已加 6 个 RSS proxy（`/api/arxiv` + 5 个 blog），**本次只是同类追加**，不改 build 配置 / plugins / alias。

---

## §2 改动范围

### 2.1 vite.config.ts（追加 1 个 proxy 项）

```ts
proxy: {
  ...existing 6 RSS proxies,
  '/api/ark': {
    target: 'https://ark.cn-beijing.volces.com',
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/ark/, '')
  }
}
```

### 2.2 ARK_DEFAULTS.baseUrl 改造（dev/prod 双环境）

**当前**（`src/lib/llm-ark/adapters/types.ts:55`）：
```ts
baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3'
```

**改为**（保留 prod 行为，dev 走相对路径）：

```ts
// dev 走 vite proxy (/api/ark/* → https://ark.cn-beijing.volces.com/*)
// prod 走真实 URL (需 Vercel/Netlify 配等价 proxy)
baseUrl: import.meta.env.DEV ? '/api/ark/api/plan/v3' : 'https://ark.cn-beijing.volces.com/api/plan/v3'
```

### 2.3 影响面

```
**会被影响的文件**:
- vite.config.ts                          (L4 触发项, §10.15 行 1234)
- src/lib/llm-ark/adapters/types.ts       (L1 内部默认值变更)
- (无) types/                             (类型签名不变)
- (无) lib/llm-ark/index.ts               (ArkOptions.envKey 行为不变)
```

---

## §3 L 级别判定

**L4 触发项**（PRD §10.15 行 1234：改 `vite.config.ts`）。

但**实质风险 L1-L2**：
- 跟现有 6 个 RSS proxy 同样模式，不引入新依赖
- 不改 plugins / alias / build target
- 仅 dev 生效，prod 走真实 URL
- 不影响 LLMProvider 契约 / ROUTE_TABLE / 数据契约

**建议**：按 L4 走轻量 §10.11 流程（写本提案 → 用户决策 → 实施）。

---

## §4 风险评估

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| proxy 路径写错（rewrite 漏 `/`）| 低 | 中 | 实施后用 `npm run dev` + DebugPanel 看 `M1a` 实际请求 URL |
| prod 部署忘配等价 proxy | 中 | 中 | `baseUrl` 留 `import.meta.env.DEV` 分支；prod 报"Failed to fetch"时排查 Vercel 转发规则 |
| `import.meta.env.DEV` 在 vitest 跑时表现不一致 | 低 | 低 | vitest `environment: happy-dom` 走 dev 模式 → 走相对路径，Ark 单测用 mock fetchImpl 不受影响 |

---

## §5 决策记录

| 日期 | 状态变化 | 决策人 | 一句话理由 |
|---|---|---|---|
| 2026-07-08 | draft → proposed | AI 创建 | dev 环境 CORS 必须解决，proxy 是 dev-only 辅助 |
| 2026-07-08 | proposed → accepted | Owner (用户在 Claude Code 会话中回复 "A") | 接受方案：vite.config.ts 加 `/api/ark` proxy + ARK_DEFAULTS.baseUrl 改双环境 |

---

> **关联**：
> - sessions/2026-07-08.md（baseUrl 修复的根因 + 后续问题）
> - vite.config.ts 现有 RSS proxy（M0 启动时建立）
