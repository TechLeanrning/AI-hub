# 服务端预抓取部署说明 (v1.1.17)

> 方案: 不新建服务 — 用**宝塔计划任务**定时跑脚本,42807 服务/nginx 完全不动。

## 架构

```
宝塔计划任务 (每天 03:00)
  └─ node scripts/prefetch.mjs
       ├─ 采集 4 源: github / 博查 / 国内 blogs (雷锋/开源中国/36氪) / tavily
       ├─ entity_extract (deepseek-v4-flash, prompt 与前端 event-cluster 同步)
       ├─ signature 聚类 (晋升门槛与前端 event-cluster 同步: 含官方/论文源 ≥2, 纯 media ≥3)
       ├─ event_rank (deepseek-v4-flash, prompt 与前端 event-ranker 同步)
       ├─ 输出 dist/prefetch/events.json
       └─ 周报 (v1.1.43): 本周 Top 5 events (final_score 降序) → deepseek 生成 800-1500 字 markdown
            └─ 输出 dist/prefetch/weekly.json (无 events 则跳过, 不调 LLM)

浏览器打开 /brief
  └─ fetch /prefetch/events.json (42807 静态托管直接返回, 无需 nginx 改动)
       └─ upsertEventsBySignature 合并进 IndexedDB (同 signature 覆盖, 不重复)
            └─ 今天有新数据 → 跳过浏览器自动抓取 (省 LLM 配额)

浏览器打开 /weekly
  └─ fetch /prefetch/weekly.json (新鲜 24h 内且含 insight)
       └─ 写 meta store `weekly:${weekStart}__${weekEnd}` (与 cacheWeeklyInsight 同 key 约定)
            └─ WeeklyView 直接显示本周报, 省浏览器端周报 LLM 配额
```

## 宝塔配置步骤

### 1. 上传代码 + 构建

```bash
cd /www/wwwroot/ai-hub   # 宝塔 Node 项目实际目录
npm install
npm run build            # 生成 dist/ (events.json 会写到 dist/prefetch/)
```

### 2. 配置计划任务

宝塔面板 → **计划任务** → 添加任务:

| 项 | 值 |
|---|---|
| 类型 | Shell 脚本 |
| 执行周期 | 每天 03:00 |
| 任务名称 | ai-hub prefetch |
| 脚本内容 | `cd /www/wwwroot/ai-hub && node scripts/prefetch.mjs >> /www/wwwlogs/ai-hub-prefetch.log 2>&1` |

> node 路径: 宝塔 Node 版本管理器里查看,如 `/www/server/nodejs/v22.x/bin/node`。
> .env 已在项目根 (含 DEEPSEEK_API_KEY/TAVILY_API_KEY/GITHUB_TOKEN/BOCHA_API_KEY),脚本自动读取。

### 2.1 nginx 反代清单 (v1.1.40 修订)

前端浏览器所有外部 API 都走相对路径 `/api/*`,dev 由 vite proxy 接,**prod 必须在宝塔 nginx 逐个配反代**,否则对应数据源静默失败 (Infra 表现为"全是兜底数据")。

**完整 10 组 location** (与 vite.config.ts 一比一镜像; 完整可直接用的站点 conf 见仓库根 `node_ai_hub.conf`):

```nginx
# ① blogs: 国内 AI 资讯 RSS (v1.1.6) — 前端事件源
location /api/blogs/leiphone {
    proxy_pass https://www.leiphone.com/feed/;
    proxy_ssl_server_name on;
    proxy_set_header Host www.leiphone.com;
    proxy_connect_timeout 10s;
    proxy_read_timeout    20s;
}
location /api/blogs/oschina {
    proxy_pass https://www.oschina.net/news/rss;
    proxy_ssl_server_name on;
    proxy_set_header Host www.oschina.net;
    proxy_connect_timeout 10s;
    proxy_read_timeout    20s;
}
location /api/blogs/36kr {
    proxy_pass https://36kr.com/feed;
    proxy_ssl_server_name on;
    proxy_set_header Host 36kr.com;
    proxy_connect_timeout 10s;
    proxy_read_timeout    20s;
}
location /api/blogs/deepmind {
    proxy_pass https://deepmind.google/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host deepmind.google;
    proxy_connect_timeout 10s;
    proxy_read_timeout    20s;
}

# ② RSS 官方镜像 (v1.1.20, 4→2 源: arxiv/hf 剔除) — rss-mirror 源 (默认关, Settings 可开)
location /api/rss/openai/ {
    proxy_pass https://openai.com/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host openai.com;
    proxy_connect_timeout 10s;
    proxy_read_timeout    30s;
}
location /api/rss/deepmind/ {
    proxy_pass https://deepmind.google/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host deepmind.google;
    proxy_connect_timeout 10s;
    proxy_read_timeout    30s;
}

# ③ 博查 Bocha (国内 AI 搜索, Infra 三源 + 事件层) — v1.1.19
location /api/bocha/ {
    proxy_pass https://api.bochaai.com/v1/;
    proxy_ssl_server_name on;
    proxy_set_header Host api.bochaai.com;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}

# ④ Tavily (海外搜索, Infra 三源 + 事件层)
location /api/tavily/ {
    proxy_pass https://api.tavily.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host api.tavily.com;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}

# ⑤ DeepSeek 官方定价页 (价格市场 deepseek 官方价) — v1.1.20
location /api/official/deepseek/ {
    proxy_pass https://api-docs.deepseek.com/zh-cn/quick_start/pricing;
    proxy_ssl_server_name on;
    proxy_set_header Host api-docs.deepseek.com;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}

# ⑥ OpenRouter 模型+价格 (价格市场, DS 搜索补充未覆盖厂商) — v1.1.24
# ⚠️ 前端请求 /api/openrouter/api/v1/models (v1.1.34 修复: 缺后缀 → 重写后空路径 → 返回首页 HTML → JSON parse 失败)
location /api/openrouter/ {
    proxy_pass https://openrouter.ai/;
    proxy_ssl_server_name on;
    proxy_set_header Host openrouter.ai;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}
```

> **v1.1.25 已移除**: `/api/ark` + `/api/ark/search` (火山方舟全量迁移 → DeepSeek)。
> **无需 proxy**: DeepSeek LLM (chat + 联网搜索 `api.deepseek.com`) **CORS 实测浏览器直连** (v1.1.38 起 Infra DS 搜索同样直连)。

> 校验 (部署后逐个 curl, 应返回 JSON/XML 而非 index.html):
> ```
> curl https://ai.yimingtalk.online/api/bocha/web-search
> curl https://ai.yimingtalk.online/api/tavily/search
> curl https://ai.yimingtalk.online/api/openrouter/api/v1/models
> curl https://ai.yimingtalk.online/api/official/deepseek
> curl https://ai.yimingtalk.online/api/blogs/leiphone
> curl https://ai.yimingtalk.online/api/rss/openai/
> ```
> 若返回 HTML (SPA fallback) = location 未生效, 对应数据源静默失败 → 兜底。

> **SPA fallback 注意**: 若站点改为纯静态托管 `dist/` (非 42807 反代), 必须加 `try_files $uri $uri/ /index.html;`, 否则 `/brief` 等深层路由刷新 404; 42807 反代模式 (当前) 由 Node 服务处理, 无需 try_files。

### 3. 首次手动验证

```bash
cd /www/wwwroot/ai-hub

# 快速验证采集链路 (不调 LLM, ~10s)
node scripts/prefetch.mjs --dry-run

# 完整跑一次 (调 LLM, 1-3 分钟, 首次部署必做)
node scripts/prefetch.mjs

# 验证输出可访问
curl https://ai.yimingtalk.online/prefetch/events.json
curl https://ai.yimingtalk.online/prefetch/weekly.json
```

### 4. 验证前端

- 打开 https://ai.yimingtalk.online/brief
- 控制台日志出现 `prefetch merged` → 合并成功
- 事件列表应显示预抓取的事件 (Today's Pick Top 1)

## 常见问题

| 问题 | 处理 |
|---|---|
| 脚本输出 `xxx failed: fetch failed` | 单源失败降级是**预期行为**, 不影响其他源; 检查日志确认至少 github/博查 成功 |
| events.json 404 | 确认 `npm run build` 后脚本输出到 `dist/prefetch/`; 42807 静态托管 root 是否为 dist (宝塔 Node 项目配置) |
| weekly.json 404 | 周报是追加产物: events 为空 / `--dry-run` 时不写属正常; 完整跑一次后应生成 (见"预抓取周报"节) |
| 浏览器打开没合并 | 控制台 `?debug=*` 看 `M8-prefetch` 日志: missing/stale/error 原因 |
| 每天 3 点没生成 | 计划任务日志 `/www/wwwlogs/ai-hub-prefetch.log`; 确认 node 路径正确 |

## 与前端抓取的关系

- 预抓取 = 今日基线 (每天 1 轮, 不占浏览器)
- 浏览器打开时若预抓数据新鲜 → **跳过**自动抓取 (省 1 轮 LLM)
- 用户手动点"抓取最新"仍可用 (浏览器侧完整 5 源, 含 rss-mirror/tavily)
- 同一事件预抓 + 手动抓 → `upsertEventsBySignature` 同 signature 覆盖, 不重复

## 预抓取周报 (v1.1.43)

- `dist/prefetch/weekly.json` 契约: `{ generated_at, weekStart, weekEnd, insight: { id, weekStart, weekEnd, markdown, meta: { itemCount, byCategory, topItems }, generated_at } }` — 与前端 `WeeklyInsight` 兼容 (缺 traceId, 前端落 meta 时补默认值)
- 周范围 = **本周一 ~ 今天** (与前端 `parser-weekly` getCurrentWeekRange 同语义; 周一首次跑就是 1 天窗口)
- 输入 = 本周 events Top 5 (final_score 降序, 复用已采集数据, 不额外搜索)
- LLM: 同一 `deepseekChat`, **不强制 json_object** (markdown 长文本), 保留 thinking, maxTokens 60000
- 无 events (数据源全失败) → 跳过周报, 不写 weekly.json (log 提示); `--dry-run` 同样跳过

## 源覆盖说明 (v1.1.25 修订: 火山全量迁移 → DeepSeek)

| 源 | 预抓取 | 说明 |
|---|---|---|
| github | ✅ | 服务端稳定 |
| 博查 (bocha) | ✅ | 国内 AI 搜索 (v1.1.25 起承担原豆包搜索采集) |
| blogs (雷锋/开源中国/36氪) | ✅ | 国内可达 |
| tavily | ✅ | 尽力 (失败降级) |
| rss-mirror (openai/deepmind) | ❌ | 用户拍板剔除: 服务端不稳定/GFW 不可达 (浏览器手动抓补) |
| ~~豆包搜索~~ | ❌ | v1.1.25 移除 (火山方舟全量迁移, 预抓取 LLM 已换 deepseek-v4-flash) |
