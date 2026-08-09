# AI-hub — AI 行业情报聚合

基于 **DeepSeek V4-Flash (Responses API + 联网搜索)** 的 AI 行业情报聚合应用。每日自动抓取多源信息 → 事件聚类 → LLM 评估排名 → 生成 Today's Pick / 周报 / 模型市场。

## 功能

| 模块 | 说明 |
|---|---|
| **Today's Pick** | 每日事件流: 抓取 → 实体抽取 → signature 聚类 → LLM 评估 (final_score) → 显示今日高于重要性阈值的全部事件 |
| **Weekly Insight** | 周报: 基于本周情报 + 联网搜索,LLM 生成 800-1500 字 markdown;v1.1.39 起带 GitHub 板块 (language 占比饼图 + 万星 Top3) |
| **Infra 模型市场** | 三区块: 模型多维排名 (8 维评分, 国内 7:3 海外) / 厂商活动与计划 / LLM API 价格 |
| **决策卡** | 每条事件带 AI 建议: recommendation + impact_level + 行动项 + 风险 + 时间窗口 |
| **管理员登录** | v1.1.41: 登录 (VITE_ADMIN_PASSWORD) 后 Daily/Weekly/Infra 刷新按钮才可用, 防止误触发 LLM 消耗 |
| **关于页** | v1.1.41: 免费开源声明 + 微信赞赏码 (/about, v1 免费开源, v2 再考虑商业化) |

## 技术栈

- Vue 3 + TypeScript + Vite + Pinia
- IndexedDB (idb) 本地存储, 7 天窗口
- 测试: Vitest (887 cases, v1.1.47 移除 minimax 死代码测试)

## LLM 链路 (v1.1.38+, v1.1.45 中转站, v1.1.46 旗舰识别)

- **唯一供应商**: DeepSeek V4-Flash — `POST /v1/responses` (浏览器直连, 无 proxy)
- **v1.1.45**: 默认走**中转站** `https://tokenrhythm.studio/v1` (VITE_DEEPSEEK_BASE_URL 可覆盖), 模型 **deepseek-v4-flash-0731**, key 填 VITE_DEEPSEEK_API_KEY
- **v1.1.46 旗舰识别**: `identifyFlagshipModels()` 先问 DeepSeek 联网搜索"当前各厂商最新旗舰模型" (缓存 24h), 注入 ranking/pricing prompt — 根治"榜单/价格不是最新模型"
- **v1.1.49 Infra 修复**: ① `deepseek-v4-flash(-0731)` 特判为官方旗舰 — 不再被 `/\bflash\b/i` 非旗舰黑名单误砍 (排名/价格里 DeepSeek 消失或显示 v4-pro 的根因) ② pricing merge 顺序 OpenRouter 真实 API 价优先于 DS 编造价 (kimi-k3 价不合理根因) ③ campaigns 过期活动过滤覆盖 stale 缓存路径 + fallback 精简为 3 条长期官方入口 ④ Infra 页加"数据新鲜度 + 配额"提示 (默认读缓存, 需手动刷新)
- **chat**: JSON 任务关 thinking (`reasoning: {effort:'none'}`) + 强制 `text.format json_object`; 周报保留 thinking
- **联网搜索** (v1.1.45 升级): `searchWeb` = **DeepSeek 原生优先** (`tools:[{type:'web_search'}]` + 时间点指令, 多轮搜索 + open_page 读真实内容, 输出真实 URL JSON) → **博查+Tavily fallback** (防挂起兜底)
- **搜索+抽取一步** (`deepseekWebSearch`): 价格市场等场景, 非 thinking + json_object, 模型直接输出 JSON
- **错误重试**: chatWithRetry (SERVER/NETWORK 退避重试, 2 次)
- **流式输出** (v1.1.43): 周报走 SSE (`stream:true`, `response.output_text.delta` 事件), 边生成边渲染, 告别 30-90s 白屏等待

## 成本优化 (v1.1.43)

- **Daily 跨日增量**: 每天 3AM 抓取时, 7 天窗口内已处理过的条目不再跑 LLM (getSeenRawUrls 按 URL 过滤), 只处理新增 — 每日 LLM 调用减 60-80%
- **服务端预抓取扩展周报**: scripts/prefetch.mjs 同时输出 weekly.json, 浏览器打开即见当周周报 (省浏览器端配额)
- **GitHub weekly 配额感知**: 无 GITHUB_TOKEN 时自动降级 (per_page 50→20, 兜底查询 4 topic→1, 8 req→5 req)
- **Daily 加载体验**: 今日已有数据时不闪骨架, 刷新中保留旧数据 + 局部徽章

## 数据源 (v2 事件流)

| 源 | 说明 | 默认 |
|---|---|---|
| GitHub | Trending 4 个 AI 主题 (created: 7 天内) | ✅ |
| LLM 搜索 | 博查 + Tavily 双源搜索 (AI 新闻) | ✅ |
| Blogs | 雷锋网 / OSChina / 36kr / DeepMind RSS | ✅ |
| rss-mirror | OpenAI / DeepMind 官方 RSS (GFW 反代, 慢) | ❌ Settings 可开 |
| Tavily | AI 搜索 (事件补充) | ✅ |

抓取: 默认每天 1 次 (凌晨 3 点, Settings 可改 3/6/12h/manual), 窗口 7 天, 5 源并行拉取。

## 周报 GitHub 板块 (v1.1.39)

- 生成周报时并行抓取本周 GitHub 数据 (4 个 AI 主题拆分查询, created 本周内)
- 输出: language 占比 (top8 + 其余合并) + 万星 Top3 仓库 + 本周活跃 Top1 (fallback)
- 展示: `GitHubWeeklyCard.vue` 纯 SVG 饼图 (hover 高亮 + legend 点击展开 repo 列表 + Top3 链接卡片)
- 开关: Settings → `weeklyGithubEnabled` (默认 true, 关闭省 GitHub API 配额)

## Infra 数据链路 (价格市场)

```
优先级: 官方直连 (deepseek) > DS 联网搜索 (ds-search) > OpenRouter > 内置参考 (official-ref) > LLM 抽取 > 兜底
```

- DeepSeek 官方定价页直连解析 (v4-flash ¥1/2, v4-pro ¥3/6 元/百万)
- DS 联网搜索: 搜索旗舰模型 + 价格一步出 JSON (非 thinking)
- OpenRouter: 100+ 模型真实价 (美元/百万), 补充 DS 未覆盖厂商
- 单位统一: 元/百万 tokens (前端按 source 区分, USD 行显示 ≈¥ 换算)

## 服务端预抓取 (宝塔计划任务)

`scripts/prefetch.mjs` — 单文件零依赖 Node 脚本, 每天 03:00 服务端跑完整流水线 (采集 → 聚类 → 评估), 输出 `dist/prefetch/events.json`, 浏览器打开页面直接合并 (省 LLM 配额)。部署说明见 `scripts/README.md`。

## 开发

```bash
npm install
npm run dev        # 开发 (vite :5173)
npm test           # Vitest 全套
npm run typecheck  # vue-tsc
npm run build      # 产物 dist/
```

环境变量 (`.env`): `VITE_DEEPSEEK_API_KEY` (必填) / `VITE_BOCHA_API_KEY` / `VITE_TAVILY_API_KEY` / `VITE_GITHUB_TOKEN` / `VITE_ADMIN_PASSWORD` (管理员登录密码, 默认 `admin123`)。

## 目录结构

```
src/
├── lib/
│   ├── llm-deepseek/       # DeepSeek Responses API provider + 联网搜索 (webSearchJson)
│   ├── llm-client.ts       # LLM 统一入口 + 重试 + parseJSON (summary/score/weekly)
│   ├── web-search.ts       # 博查 + Tavily 双源搜索
│   ├── event-cluster.ts    # 实体抽取 + signature 聚类 + 晋升门槛
│   ├── event-ranker.ts     # LLM 事件评估 (impact/决策卡/final_score)
│   ├── sources-ranking-llm.ts       # Infra re-export 入口 (v1.1.44 拆分后)
│   ├── sources-ranking-llm-ranking.ts    # Infra: 模型排名源 (Top 10 × 8 维)
│   ├── sources-ranking-llm-campaigns.ts  # Infra: 厂商活动源
│   ├── sources-ranking-llm-pricing.ts    # Infra: API 价格源
│   ├── infra-llm-shared.ts               # Infra: 配额/缓存/搜索融合 (三源共享)
│   ├── sources-github-weekly.ts  # 周报 GitHub 统计 (4 topic 拆分 + language 聚合 + Top3)
│   ├── sources-pricing-*.ts    # OpenRouter / 官方定价页 / 内置参考价
│   ├── scheduler.ts        # 定时调度
│   └── storage-*.ts        # IndexedDB 缓存
├── stores/                 # Pinia (intel / infra / config / weekly / auth)
├── components/             # EventCard / PricingBoard / RankingList / CampaignList / GitHubWeeklyCard...
└── views/                  # Brief / Weekly / Infra / EventDetail...
scripts/
└── prefetch.mjs            # 服务端预抓取 (宝塔计划任务)
```
