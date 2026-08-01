# 服务端预抓取部署说明 (v1.1.17)

> 方案: 不新建服务 — 用**宝塔计划任务**定时跑脚本,42807 服务/nginx 完全不动。

## 架构

```
宝塔计划任务 (每天 03:00)
  └─ node scripts/prefetch.mjs
       ├─ 采集 4 源: github / 豆包搜索 / 国内 blogs (雷锋/开源中国/36氪) / tavily
       ├─ entity_extract (ark glm-5.2, prompt 与前端 event-cluster 同步)
       ├─ signature 聚类 (晋升门槛与前端 event-cluster 同步: 含官方/论文源 ≥2, 纯 media ≥3)
       ├─ event_rank (ark glm-5.2, prompt 与前端 event-ranker 同步)
       └─ 输出 dist/prefetch/events.json

浏览器打开 /brief
  └─ fetch /prefetch/events.json (42807 静态托管直接返回, 无需 nginx 改动)
       └─ upsertEventsBySignature 合并进 IndexedDB (同 signature 覆盖, 不重复)
            └─ 今天有新数据 → 跳过浏览器自动抓取 (省 LLM 配额)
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
> .env 已在项目根 (含 ARK_API_KEY/TAVILY_API_KEY/GITHUB_TOKEN/BOCHA_API_KEY),脚本自动读取。

### 2.1 nginx 反代清单 (v1.1.24 完整版)

前端浏览器所有外部 API 都走相对路径 `/api/*`,dev 由 vite proxy 接,**prod 必须在宝塔 nginx 逐个配反代**,否则对应数据源静默失败 (Infra 表现为"全是兜底数据"):

```nginx
# ① 火山方舟 LLM chat (Infra 排名/活动/价格 的 LLM 抓取 + 事件层) — 必须配, 否则 Infra 全兜底
location /api/ark/ {
    proxy_pass https://ark.cn-beijing.volces.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host ark.cn-beijing.volces.com;
    proxy_connect_timeout 15s;
    proxy_read_timeout    90s;
}

# ② 豆包 web search (三源搜索之一, /api/ark/search 前缀会被 ① 匹配, 无需单独 location,
#    但确认 rewrite 生效: /api/ark/search/search_api/web_search → open.feedcoopapi.com)

# ③ 博查 Bocha (国内 AI 搜索, Infra 三源融合) — v1.1.19
location /api/bocha/ {
    proxy_pass https://api.bochaai.com/v1/;
    proxy_ssl_server_name on;
    proxy_set_header Host api.bochaai.com;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}

# ④ Tavily (海外搜索, Infra 三源融合 + v1 事件层)
location /api/tavily/ {
    proxy_pass https://api.tavily.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host api.tavily.com;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}

# ⑤ OpenRouter 模型+价格 (LLM 价格市场海外数据) — v1.1.24
location /api/openrouter/ {
    proxy_pass https://openrouter.ai/;
    proxy_ssl_server_name on;
    proxy_set_header Host openrouter.ai;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}

# ⑥ DeepSeek 官方定价页 (价格市场 deepseek 官方价) — v1.1.20
location /api/official/deepseek/ {
    proxy_pass https://api-docs.deepseek.com/zh-cn/quick_start/pricing;
    proxy_ssl_server_name on;
    proxy_set_header Host api-docs.deepseek.com;
    proxy_connect_timeout 15s;
    proxy_read_timeout    30s;
}

# ⑦ RSS 镜像 (openai/deepmind) — v1.1.20 保留 2 源
location /api/rss/openai/ {
    proxy_pass https://openai.com/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host openai.com;
}
location /api/rss/deepmind/ {
    proxy_pass https://deepmind.google/blog/rss.xml;
    proxy_ssl_server_name on;
    proxy_set_header Host deepmind.google;
}
```

> 校验: 部署后 `curl https://ai.yimingtalk.online/api/ark/search/search_api/web_search` (带 key 参数) / `curl https://ai.yimingtalk.online/api/bocha/web-search` / `curl https://ai.yimingtalk.online/api/openrouter/api/v1/models` 应返回 JSON 而非 index.html。
> 若返回 HTML (SPA fallback) = location 未生效, Infra 对应数据源会静默失败 → 兜底。

### 3. 首次手动验证

```bash
cd /www/wwwroot/ai-hub

# 快速验证采集链路 (不调 LLM, ~10s)
node scripts/prefetch.mjs --dry-run

# 完整跑一次 (调 LLM, 1-3 分钟, 首次部署必做)
node scripts/prefetch.mjs

# 验证输出可访问
curl https://ai.yimingtalk.online/prefetch/events.json
```

### 4. 验证前端

- 打开 https://ai.yimingtalk.online/brief
- 控制台日志出现 `prefetch merged` → 合并成功
- 事件列表应显示预抓取的事件 (Today's Pick Top 1)

## 常见问题

| 问题 | 处理 |
|---|---|
| 脚本输出 `xxx failed: fetch failed` | 单源失败降级是**预期行为**, 不影响其他源; 检查日志确认至少 github/豆包搜索 成功 |
| events.json 404 | 确认 `npm run build` 后脚本输出到 `dist/prefetch/`; 42807 静态托管 root 是否为 dist (宝塔 Node 项目配置) |
| 浏览器打开没合并 | 控制台 `?debug=*` 看 `M8-prefetch` 日志: missing/stale/error 原因 |
| 每天 3 点没生成 | 计划任务日志 `/www/wwwlogs/ai-hub-prefetch.log`; 确认 node 路径正确 |

## 与前端抓取的关系

- 预抓取 = 今日基线 (每天 1 轮, 不占浏览器)
- 浏览器打开时若预抓数据新鲜 → **跳过**自动抓取 (省 1 轮 LLM)
- 用户手动点"抓取最新"仍可用 (浏览器侧完整 5 源, 含 rss-mirror/tavily)
- 同一事件预抓 + 手动抓 → `upsertEventsBySignature` 同 signature 覆盖, 不重复

## 源覆盖说明 (v1.1.17 修订)

| 源 | 预抓取 | 说明 |
|---|---|---|
| github | ✅ | 服务端稳定 |
| 豆包搜索 (llm-search) | ✅ | ark 官方 API |
| blogs (雷锋/开源中国/36氪) | ✅ | 国内可达 |
| tavily | ✅ | 尽力 (失败降级) |
| rss-mirror (openai/deepmind/arxiv/hf) | ❌ | 用户拍板剔除: arxiv/hf 服务端不稳定, openai/deepmind GFW 不可达 (浏览器手动抓补) |
