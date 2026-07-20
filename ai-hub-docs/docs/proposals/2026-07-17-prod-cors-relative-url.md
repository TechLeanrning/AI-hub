# 生产环境 CORS 修复 — 统一走相对路径代理 (arxiv + blogs + ark chat)

- status: accepted (用户 2026-07-17 拍板: "写正式 proposal + 改源码, 我自己 build")
- decided_by: Owner
- related: docs/proposals/20260708-ark-cors-vite-proxy.md (dev 走 vite proxy 的原始方案, 本提案是它的生产延伸)
- 触发: ai-hub-logs-2026-07-17.json (宝塔部署后 arxiv / 4 blogs / ark chat 全部 CORS 失败, 本地 dev 正常)

## 1. 问题诊断

### 1.1 现象

本地 `npm run dev` 一切正常, 宝塔 (Baota / Nginx) 部署 `dist/` 后:

| 数据源 | dev | prod | 日志证据 |
|---|---|---|---|
| M2a-hn (Algolia) | ✅ | ✅ | hn count>0 |
| M2a-github | ✅ | ✅ | github count>0 |
| M2a-arxiv | ✅ | ❌ CORS | `Failed to fetch` / net::ERR_FAILED |
| M2a-blogs (openai/google/deepmind/mistral) | ✅ | ❌ CORS | 4 源全 `Failed to fetch` |
| M1d/M3 ark chat (score/weekly) | ✅ | ❌ CORS | ark `Failed to fetch` |
| M1b minimax(minimax) chat | ✅ | ✅ | 正常 (api.minimaxi.com 自带 CORS 头) |

### 1.2 根因

**Vite dev proxy 是 dev-only 的**。`vite.config.ts` 里配的 7 条 `server.proxy` 规则只在 `npm run dev` 时由 Vite dev server 生效; `vite build` 产出的静态 `dist/` **不包含任何代理逻辑**。

生产代码走的是 `import.meta.env.DEV ? 相对路径 : 直连URL` 的三元分支:

- **dev**: `import.meta.env.DEV === true` → 走 `/api/arxiv/...` 相对路径 → Vite proxy 中转 → 无 CORS
- **prod**: `import.meta.env.DEV === false` → 走 `http://export.arxiv.org/...` 直连 → 浏览器跨域拦截 → **CORS 失败**

而 hn (Algolia) / github / minimax 三个源之所以 prod 也能用, 是因为它们的服务端**返回了 `Access-Control-Allow-Origin` 响应头**, 浏览器放行。arxiv / 官方博客 / 火山方舟 ark 三家**不返回 CORS 头**, 直连必被拦。

### 1.3 为什么"本地能用"是个假象

本地能用不是因为代码对, 而是因为 Vite dev server 恰好提供了代理层。这层在 prod 不存在, 所以 prod 代码里的"直连分支"从来没被真正验证过 —— 属于 M2a §4.3 / M1a §6 都留了 TODO 的已知坑 (R52 "生产环境需后端/CI 配对应 rewrite 规则")。

## 2. 方案

**核心**: 让生产代码也走相对路径, 由 **Nginx 反向代理**扮演 Vite dev proxy 在 prod 的等价角色。

### 2.1 源码改动 (3 文件, 去掉 `import.meta.env.DEV` 三元分支)

改造后 dev/prod 都发相对路径请求; dev 由 vite proxy 接, prod 由 nginx 接, 代码无需感知环境。

| 文件 | 行 | 旧 | 新 |
|---|---|---|---|
| `src/lib/sources-arxiv.ts` | 34 | `import.meta.env.DEV ? '/api/arxiv/cs.AI' : 'http://export.arxiv.org/rss/cs.AI'` | `'/api/arxiv/cs.AI'` |
| `src/lib/sources-blogs.ts` | 28-36 | `devUrl`/`prodUrl` 双函数 + 4 行三元 | 删 `prodUrl`, 4 源统一 `devUrl(id)` |
| `src/lib/llm-ark/adapters/types.ts` | 57 | `import.meta.env.DEV ? '/api/ark/api/plan/v3' : 'https://ark.cn-beijing.volces.com/api/plan/v3'` | `'/api/ark/api/plan/v3'` |

> 注: `src/lib/llm-minimax/adapters/types.ts` 的 `baseUrl: 'https://api.minimaxi.com'` **不改** —— minimax 自带 CORS 头, 直连即可, 无需代理。

### 2.2 Nginx 配置 (宝塔站点, 用户手动加)

在站点配置 `location /` (转发 Node 静态服务) **之上**, 追加 6 个代理块。每个 `proxy_pass` 的 rewrite 规则必须与 `vite.config.ts` 的 `server.proxy` **逐条对齐**:

```nginx
# === ai-hub 生产代理 (对齐 vite.config.ts server.proxy) ===
# 顺序要点: /api/ark/search 必须在 /api/ark 之前 (前缀更长者优先)

# arxiv RSS: /api/arxiv/cs.AI -> https://export.arxiv.org/rss/cs.AI
location /api/arxiv/ {
    proxy_pass https://export.arxiv.org/rss/;
    proxy_ssl_server_name on;
    proxy_set_header Host export.arxiv.org;
}

# openai blog: /api/blogs/openai -> https://openai.com/blog/rss.xml
location = /api/blogs/openai {
    proxy_pass https://openai.com/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host openai.com;
}

# google ai blog: /api/blogs/google -> http://blog.google/technology/ai/rss/
location = /api/blogs/google {
    proxy_pass http://blog.google/technology/ai/rss/;
    proxy_set_header Host blog.google;
}

# deepmind blog: /api/blogs/deepmind -> https://deepmind.google/blog/rss.xml
location = /api/blogs/deepmind {
    proxy_pass https://deepmind.google/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host deepmind.google;
}

# mistral blog: /api/blogs/mistral -> https://mistral.ai/rss.xml
location = /api/blogs/mistral {
    proxy_pass https://mistral.ai/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host mistral.ai;
}

# 火山方舟 web search: /api/ark/search/... -> https://open.feedcoopapi.com/...
#   (必须在 /api/ark 之前声明)
location /api/ark/search/ {
    proxy_pass https://open.feedcoopapi.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host open.feedcoopapi.com;
}

# 火山方舟 chat: /api/ark/... -> https://ark.cn-beijing.volces.com/...
location /api/ark/ {
    proxy_pass https://ark.cn-beijing.volces.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host ark.cn-beijing.volces.com;
}
```

**关键点**:
- `proxy_ssl_server_name on;` —— 上游是 https 且用 SNI (arxiv / openai / deepmind / mistral / ark / feedcoop 都需要), 缺了会握手失败。
- `proxy_set_header Host <上游域名>;` —— 等价 vite 的 `changeOrigin: true`, 否则上游按错误 Host 路由 (常见 403/404)。
- `location = /api/blogs/openai` 用**精确匹配** (`=`), 因为博客是单一路径映射到单一 rss.xml, 不带子路径。
- **块顺序**: nginx 前缀匹配是"最长前缀优先", 但为可读性把 `/api/ark/search/` 写在 `/api/ark/` 前面。

## 3. L 级别判定 (PRD §10.9)

| 改动 | L 级别 | 依据 |
|---|---|---|
| `sources-arxiv.ts` 去 DEV 三元 | **L1** | 内部常量, URL 字符串变化, export 签名不变 |
| `sources-blogs.ts` 删 `prodUrl` | **L1** | `prodUrl` 是模块内私有函数, 非 export; `BLOG_FEEDS` 结构不变 |
| `llm-ark/adapters/types.ts` baseUrl 去 DEV 三元 | **L1** | `ARK_DEFAULTS.baseUrl` 内部默认值, `ArkOptions` 签名不变 |
| Nginx 配置 | 非代码 | 部署基础设施, 不进 git (宝塔面板管理) |

全部 **L1 内部修复**, 不触发真提案协议 —— 但因涉及生产部署契约 (代码 ↔ nginx 对齐), 用户要求留正式 proposal 备案。

## 4. 风险评估

| # | 风险 | 缓解 |
|---|---|---|
| R1 | 源码改后 dev 也走相对路径 —— 但 vite proxy 一直都在, dev 无影响 | dev 行为完全不变 (本来 DEV 分支就走相对路径) |
| R2 | nginx rewrite 与 vite.config.ts 漂移 (未来改一处忘改另一处) | 本 proposal §2.2 表格锁定映射; 未来改 proxy 必须两处同步 (加入 §6 handoff 备忘) |
| R3 | 上游 RSS 地址变化 (openai/mistral 历史换过) | 与现状同风险, 不因本次引入; M2a §4.4 已跟踪 |
| R4 | `proxy_ssl_server_name` 漏配 → 502 | §2.2 已在每个 https 块显式加; curl 验证 |
| R5 | Node 静态服务 (40245) 未启动 → location / 502 | 与本次无关; 用 pm2/宝塔 Node 管理器确保常驻 |
| R6 | 单测里 `prodUrl` 相关断言 | 已确认 `sources-blogs.test.ts` 只 mock fetch 返回值, 同时处理 dev/prod URL, 删 prodUrl 后 prod 分支变 dead code 但测试仍绿 |

## 5. 验证方式

用户跑 (AI 不主动跑):

```bash
cd G:\ai-hub-project\ai-hub

# 1) 单测 (确认改动没破坏)
npx vitest run tests/unit/lib/sources-arxiv.test.ts
npx vitest run tests/unit/lib/sources-blogs.test.ts
npm test

# 2) lint + typecheck
npm run lint
npm run typecheck

# 3) build
npm run build

# 4) 部署后, 服务器上验证 nginx 代理 (期望 200 + RSS/XML body)
curl -i https://ai.yimingtalk.online/api/arxiv/cs.AI | head -20
curl -i https://ai.yimingtalk.online/api/blogs/openai | head -20
curl -i https://ai.yimingtalk.online/api/blogs/mistral | head -20
# ark chat 需 POST + api key, 浏览器端验证 score/weekly 任务不再 CORS
```

浏览器端 (部署后进 https://ai.yimingtalk.online):
- 情报采集: arxiv + 4 blogs 不再 `Failed to fetch`, count > 0
- score / weekly 任务: ark chat 200 OK, 不再 CORS
- Network 面板: `/api/arxiv/*` `/api/blogs/*` `/api/ark/*` 均 200, 走同域

## 6. 决策记录

| 决策 | 日期 | 选项 | 选定 | 理由 |
|---|---|---|---|---|
| prod CORS 解法 | 2026-07-17 | (a) 后端反代 (nginx 相对路径) (b) 前端加 CORS 代理服务 (c) 换支持 CORS 的镜像源 | (a) nginx 反代 | 与 dev vite proxy 同构, 代码统一相对路径, 最小改动; (b) 引入额外服务; (c) 镜像源不稳定 |
| 代码是否保留 DEV 分支 | 2026-07-17 | (a) 保留三元 (b) 统一相对路径 | (b) 统一相对路径 | dev/prod 都有代理层, 三元分支的 prod 直连从来跑不通, 是 bug 源头; 删掉更简单可靠 |
| minimax baseUrl | 2026-07-17 | (a) 也走 nginx (b) 保持直连 | (b) 直连 | minimax 自带 CORS 头, prod 实测正常, 无需代理 |
| nginx 配置是否进 git | 2026-07-17 | (a) 进仓库 (b) 宝塔面板管理 | (b) 面板管理 | 部署基础设施, 环境相关 (域名/端口), 不适合硬编码进代码仓库; proposal 留档即可 |

## 7. 关联

- dev 原始方案: `docs/proposals/20260708-ark-cors-vite-proxy.md` (vite proxy, 本提案生产延伸)
- 实施改动: 3 源码文件 (sources-arxiv.ts / sources-blogs.ts / llm-ark/adapters/types.ts) + nginx 配置 (宝塔手动)
- handoff 更新: M2a §6 (arxiv + blogs) / M1a §6 (ark baseUrl)
- 已知坑消解: M2a §4.3 "CORS 生产环境需后端代理 (v2 规划)" / §7 待办 "v2: arXiv CORS 走代理" —— 本次落地
