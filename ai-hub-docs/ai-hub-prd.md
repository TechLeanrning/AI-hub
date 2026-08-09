# AI Intelligence Hub — 产品需求规格说明书 (PRD)

> 项目代号: **AI Intelligence Hub** (简称 `ai-hub`)
> 文档版本: v1.7 (2026-08-09 修订)
> 编制日期: 2026-07-03
> 编制: Claude Opus 4.8
> 关联原始构想: `G:\ai情报系统.md` (v0.1)
> 关联资源 (v1.7 更新):
> - **DeepSeek V4-Flash (Responses API)** — 唯一 LLM 供应商 (v1.1.25 全切), 默认中转站 `https://tokenrhythm.studio/v1` + 模型 `deepseek-v4-flash-0731` (v1.1.45/47, 用户拍板)
> - ~~火山方舟 Agent Plan / Minimax Plus~~ — **已废弃** (v1.1.25, 代码/测试已删, 见 v1.7 覆盖项清单)
>
> **v1.7 修订说明 (2026-08-09)**: 在 v1.6 基础上追加 DeepSeek 全量迁移覆盖项 (v1.1.25/45/47)。以下章节原文 (v1.5/v1.6) 仅作历史存档, 实施时以代码与「v1.7 覆盖项清单」为准。
>
> **v1.6 修订说明 (2026-08-01)**: 本版不重写章节原文 (宪法保留), 仅标注 2026-07-21 起 v2 决策对 §7/§9/§4/§6/§3/§12 的覆盖项, 防止后续 AI/协作者按过期路由表误解。详见下方「v1.6 覆盖项清单」。
>
> **v1.5 修订要点**:
> 1. 日处理量从 "1-2 条/天" 调整为 **10 条/天** (Minimax Plus 6 亿/月配额,远未到瓶颈)
> 2. §10 新增 §10.1.1 Bash 自约束 —— AI 不主动执行 npm/git/arkcli/mmx 等命令,贴给用户执行 (省上下文)

---

## v1.6 覆盖项清单 (2026-07-21 起 v2 决策, 以代码为准)

> ⚠️ 以下章节的原文 (v1.5) 已被后续决策**覆盖**, 实施时以代码/最新提案为准:

| 章节 | v1.5 原文 | v2 实际 (代码现状) | 决策来源 |
|---|---|---|---|
| §7.1 路由表 | 双源均衡 (summary/code/search → Minimax, score/weekly → Ark) | **全切 Ark glm-5.2** (含 entity_extract/event_rank/embedding), Minimax adapter 仅 fallback | 2026-07-21 v2 (llm-router.ts ROUTE_TABLE) |
| §9 成本 | 20k/月配额模型 + 日限 10 条 | 每天 1 轮服务端预抓取 (scripts/prefetch.mjs, 宝塔计划任务) + 浏览器手动; 配额按 Ark agent plan 实际 | 2026-08-01 v1.1.17 |
| §4.1 日处理量 | 10 条/天 + 待解析队列 | v2 事件流: 每轮 5 源 ≤8 条/源 → 聚类 → Top 10 事件 (storage-queue 仅 v1 legacy 用) | 2026-07-21 v2 事件层 |
| §6.2 目录结构 | 9 模块清单 | + sources-ranking-llm / event-cluster / event-ranker / sources-tavily / rss-mirror / auto-fetch / prefetch / DecisionCard 等 | 2026-07-21 ~ 08-01 |
| §3.1 路由 | 7 路由 | + /weekly/:id (07-07), + /event/:id (07-21), + /login (08-02 v1.1.41 管理员登录) | 各迭代 session |
| §12.2 IntelItem | 原字段 | + `decision?` (决策卡, 圣经 §E.2) | 2026-08-01 v1.1.15 |
| §12 类型 | — | + Event/EventCandidate/Entity (事件层) + ModelRanking/VendorCampaign (Infra) + GitHubWeeklyStat/GitHubTypeSlice/GitHubTopRepo (周报 GitHub 板块) | 2026-07-21 / 07-14 / 08-02 v1.1.39 |
| §4.5 用户配置 | 模型选择/数据源/频率/阈值/主题 | 模型选择已移除 (A3); 数据源/频率/阈值已真接入; + weeklyGithubEnabled (周报 GitHub 板块开关, v1.1.39) | 2026-08-01 v1.1.18 / 08-02 v1.1.39 |

**完整决策史**: `docs/sessions/2026-08-01.md` (v1.1.14 → v1.1.18 全部记录) · `docs/proposals/` (各提案)。

---

## v1.7 覆盖项清单 (2026-08-09, DeepSeek 全量迁移, 以代码为准)

> ⚠️ v1.6 覆盖项中 "全切 Ark glm-5.2" 已被 v1.1.25 起 DeepSeek 迁移**再次覆盖**, 以下项以代码/最新 session 为准:

| 章节 | v1.6 记录 | v1.7 实际 (代码现状) | 决策来源 |
|---|---|---|---|
| §7.1 路由表 | 全切 Ark glm-5.2, Minimax 仅 fallback | **全切 DeepSeek V4-Flash** (Responses API), 唯一 provider; ark/minimax 代码+测试已删 (v1.1.47) | v1.1.25 (proposal 2026-08-01-deepseek-migration.md) |
| §7.1 模型 | glm-5.2 / doubao / minimax-m2.7 | **deepseek-v4-flash-0731** (llm-router.ts ROUTE_TABLE 12 task 统一, v1.1.47) | v1.1.45/47 用户拍板 |
| §7.1 接入地址 | 火山方舟 endpoint | **默认中转站 `https://tokenrhythm.studio/v1`** (VITE_DEEPSEEK_BASE_URL 可覆盖官方 api.deepseek.com); 服务端 prefetch.mjs 同源 (v1.1.47) | v1.1.45 用户拍板 |
| §4.1.2 路径 B | LLM 联网搜索 (Minimax) | **DeepSeek 原生 web_search 优先** (tools 格式) → 博查/Tavily fallback; infra 三源走 deepseekWebSearch 一步出 JSON | v1.1.38/45/46 |
| §9 成本 | Ark agent plan 配额 | DeepSeek 按量付费, 无月度固定套餐; 每日配额守门 dailyLlmCallCount 保留 | v1.1.25 |
| §6.2 目录结构 | + sources-ranking-llm 等 | v1.1.44 拆分为 sources-ranking-llm-{ranking,campaigns,pricing}.ts + infra-llm-shared.ts; llm-ark/llm-minimax 目录已删 | v1.1.44/47 |

**决策史**: `docs/sessions/2026-08-09.md` (v1.1.45/46/47) · `docs/proposals/2026-08-01-deepseek-migration.md` (v1.1.25)。

---

## 目录

1. [背景与目标](#1-背景与目标)
2. [产品定义](#2-产品定义)
3. [信息架构](#3-信息架构)
4. [功能需求](#4-功能需求)
5. [非功能需求](#5-非功能需求)
6. [技术架构](#6-技术架构)
7. [双供应商 LLM 路由](#7-双供应商-llm-路由)
8. [双路径数据采集](#8-双路径数据采集)
9. [资源与成本分析](#9-资源与成本分析)
10. [AI 协作开发规范 (v2 — AI 友好增强版)](#10-ai-协作开发规范-v2--ai-友好增强版)
11. [运行时数据流](#11-运行时数据流)
12. [接口契约 (TypeScript)](#12-接口契约-typescript)
13. [风险与缓解](#13-风险与缓解)
14. [验收标准 (v1)](#14-验收标准-v1)
15. [后续迭代 (v2+)](#15-后续迭代-v2)
16. [附录: 启动顺序](#16-附录-启动顺序)
12. [接口契约 (TypeScript)](#12-接口契约-typescript)
13. [风险与缓解](#13-风险与缓解)
14. [验收标准 (v1)](#14-验收标准-v1)
15. [后续迭代 (v2+)](#15-后续迭代-v2)
16. [附录: 启动顺序](#16-附录-启动顺序)

---

## 1. 背景与目标

### 1.1 背景

`ai情报系统.md` 提出:将全球 AI 信息转化为「可理解、可判断、可行动」的结构化情报。本项目将该构想落地为一个 **Vue 3 SPA 网站**,让用户获得每日 AI 动态简报、每周趋势洞察、成本/激励变化追踪。

### 1.2 目标

- **消除信息差**:自动抓取 → 结构化解析 → 按 L0–L4 分层呈现
- **认知升级**:Weekly Insight 给趋势结论,不给新闻堆叠
- **辅助决策**:Infra Watch 给成本变化,直接驱动技术选型

### 1.3 非目标 (v1 不做)

- ❌ 不做账号系统 / 多用户协作 (单人本地化)
- ❌ 不做原生移动端 (响应式 Web 即可)
- ❌ 不做付费内容订阅
- ❌ 不做新闻评论 / 社区互动
- ❌ 不做服务端持久化部署 (v1 静态化 + IndexedDB)

### 1.4 核心设计原则

| 原则 | 体现 |
|---|---|
| **解耦优先** | UI 与业务逻辑严格分离,`lib/*` 9 个模块可独立测试、独立替换 |
| **上下文可控** | 每个模块规格文档 < 30k tokens,AI 一次性任务不会超载 |
| **AI 友好协作** | 标准化工作流 + 交接文档 + 单元测试强制 |
| **成本可控** | 双源均衡路由:量大任务走 Minimax Plus,关键任务走火山方舟 small,日限 10 条 |
| **隐私优先** | 用户偏好存 LocalStorage,不上传任何用户行为 |

---

## 2. 产品定义

> 👉 **「AI 认知更新系统」**
>
> 它不是给你信息,而是帮你理解 AI 正在发生什么变化、哪些变化重要、该关注什么。

### 2.1 5 层内容结构 (继承自 `ai情报系统.md`)

| 层级 | 名称 | 关键内容 |
|---|---|---|
| **L0** | AI 核心范式变化 | 模型能力跃迁、Agent 范式变化、AI 开发范式变化 |
| **L1** | AI 工程与工具 | 开发工具、开源项目、API/SDK 更新 |
| **L2** | AI 成本与激励 | API 价格、免费额度、开发者激励、企业优惠 |
| **L3** | AI 产品与生态 | 产品发布、公司动态、开源生态 |
| **L4** | AI 趋势与洞察 | 周期性趋势、技术路径演进、机会判断 |

### 2.2 不做什么

- 不做泛资讯流
- 不做时间线新闻堆叠
- 不做无结构 RSS 聚合
- 不提供娱乐化内容

---

## 3. 信息架构

### 3.1 页面结构 (Sitemap)

```
/                    Home (Daily Brief, 默认页)
/brief               Daily Brief 完整列表(可按日期浏览)
/weekly              Weekly Insight 周报
/infra               Infra Watch 成本监控
/insight/:id         单条情报详情
/trend/:id           单个趋势深度分析
/settings            配置中心
/about               系统说明
```

### 3.2 路由与首页默认行为

- 默认首页 = `/brief`(Daily Brief)
- 顶部 Tab 导航: Daily / Weekly / Infra / Settings
- 单条情报可分享(URL: `/insight/{uuid}`)

---

## 4. 功能需求

### 4.1 FR-1 情报采集 (Ingestion)

**采集策略 = 双路径**(详细见 §8)

#### v1.3 重要约束: 日处理上限

由于火山方舟 small 配额限制,**每天最多解析 10 条新情报** (其余暂存待解析队列,见 §4.1.4)。

| 维度 | 数值 | 原因 |
|---|---|---|
| 每日新情报解析上限 | **10 条/天** | Minimax Plus 配额约 6 亿 token/月,10 条/天 × 30 × ~600 token = ~180k/月,远未到 Minimax 瓶颈 |
| 待解析队列 | **≤ 30 条** | 临时缓存等待日配额恢复 |
| 队列策略 | FIFO | 先入先出,保证不积压 |

> **2026-07-03 修订**: 由原"1-2 条/天"调整为"10 条/天"。详见 `docs/proposals/20260703-pricing-tier.md`。

#### 4.1.1 路径 A: 直接抓取 (无需 LLM)

| 数据源 | 接口 | 频率 |
|---|---|---|
| Hacker News | Algolia API (`https://hn.algolia.com/api/v1/search?tags=story&query=AI`) | 3h |
| GitHub Trending | `https://api.github.com/search/repositories?sort=updated&q=AI` | 6h |
| arXiv AI 分类 | RSS (`http://export.arxiv.org/rss/cs.AI`) | 6h |
| OpenAI / Anthropic / Google 博客 | RSS | 12h |

#### 4.1.2 路径 B: LLM + 联网搜索 (Minimax Plus)

| 触发场景 | 查询模板示例 |
|---|---|
| L2 价格变化追踪 | "Anthropic Claude API price change 2026" |
| 官方公告兜底 | "OpenAI official blog latest announcements" |
| 跨源综合 (产品情报) | "this week AI product launches" |

#### 4.1.3 降级策略

- 任一数据源失败 → 仅丢弃该源,不影响其他源
- 所有源失败 → 显示空状态 + 重试按钮 + 时间戳
- 联网搜索失败 → 仅返回路径 A 的结果,不阻塞其他功能

#### 4.1.4 待解析队列 (v1.3 新增)

由于"日限流"约束,**路径 A/B 抓到的新情报先入队**,由后台任务按日限额消费:

```ts
// lib/storage-queue.ts (M4 一部分)
interface QueueItem {
  raw: RawItem
  enqueued_at: string
  priority: number             // 0-10,分数越高越先消费
  attempts: number
  status: 'pending' | 'processing' | 'done' | 'failed'
}
```

**消费规则**:
- 每天累计消费上限 **10 条** (2026-07-03 修订:原"0:00 / 12:00 两窗口各 1 条"改为统一上限)
- 按 priority 倒序,score 高优先解析
- 解析失败重试 3 次,再失败转人工 review
- 队列长度超 30 条时丢弃最旧

### 4.2 FR-2 情报解析 (LLM Processing)

**输入**: 一条原始情报 (`title + url + snippet + source`)
**输出**: `IntelItem` JSON 结构

```json
{
  "category": "L0",
  "summary": "Anthropic 发布 Claude 5.0,在 SWE-bench 上达到 78%,支持 1M context",
  "why_it_matters": "代表推理能力的新上限,直接影响 agentic coding 的可行性边界",
  "impact_area": ["model"],
  "time_sensitivity": "long",
  "score": 9.2
}
```

**严格约束**:

- LLM 输出必须是合法 JSON
- 所有字段缺失 → 降级默认值 (category=L3, score=5)
- 解析失败 → retry 1 次 + JSON repair,仍失败则丢弃

### 4.3 FR-3 重要性评分

```
score = 0.4*技术影响 + 0.3*开发影响 + 0.2*成本影响 + 0.1*生态影响
```

- 每个维度由 LLM 输出 1-10 分
- 最终 score 四舍五入保留 1 位小数
- 用户可在前端 override,override 写回 LocalStorage
- 阈值默认 6.0,可在 Settings 调整

### 4.4 FR-4 信息展示

| 页面 | 关键 UI 元素 |
|---|---|
| **Daily Brief** | Top 10 + 「展开全部」,按 score 降序,带 L0–L4 颜色徽章 |
| **Weekly Insight** | 倒序周报列表,每篇 800-1500 字,带 SVG 趋势图 |
| **Infra Watch** | 时间线 + 数字对比卡片(原价/现价/Δ%) |
| **单条详情** | 完整 why_it_matters + 元信息 + 跳转源 |

### 4.5 FR-5 用户配置

- 模型选择 (auto / explicit)
- 数据源开关 (每个源独立)
- 抓取频率 (1h / 3h / 6h / 12h / manual)
- 重要性阈值 (slider 1-10)
- 主题 (light / dark / auto)

---

## 5. 非功能需求

### 5.1 NFR-1 性能

- 首屏 LCP < 2.5s (本地缓存命中时 < 1s)
- LLM 解析期间:骨架屏 + 流式输出
- IndexedDB 单库 < 50MB,旧数据自动清理,保留 30 天

### 5.2 NFR-2 成本控制

- **批量调用**:每次「解析」调用必须合并输入,多条原文打包为 1 次 LLM 调用
- **单次 batch 限制**: ≤ 10 条原文 / 1 次
- **路由分层**:日常 summary 用 mini,只有评分用 pro,周报用 glm-5-2
- **联网搜索 budget**:每周 ≤ 20 次 (避免耗尽 Minimax Plus)

### 5.3 NFR-3 可维护性

- 所有 LLM 调用集中在 `lib/llm-*`(详见 §6.2)
- 所有数据源集中在 `lib/sources-*`
- 切换数据源 / 切换模型,**不需要改 UI 代码**
- 所有公共函数必须有 JSDoc

### 5.4 NFR-4 隐私

- 所有用户偏好存 LocalStorage
- 不上传任何用户行为数据
- LLM 调用只发「情报原文 + 系统 prompt」,不发用户标识

### 5.5 NFR-5 可测试性

- 每个 `lib/*` 模块必须有单元测试 (Vitest)
- 关键路径必须有 E2E 测试 (Playwright)
- 数据源和 LLM 调用必须支持 mock 注入

---

## 6. 技术架构

### 6.1 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| **框架** | Vue 3 (Composition API + `<script setup>`) | 题目要求 |
| **语言** | TypeScript (strict) | AI 生成代码必备类型约束 |
| **构建** | Vite 5 | 快, AI 友好 |
| **路由** | Vue Router 4 | 标准 |
| **状态** | Pinia | 比 Vuex 简洁 |
| **样式** | Tailwind CSS 3 | AI 生成代码风格统一 |
| **UI 组件** | Headless UI + 自写 | 避免组件库锁死 |
| **存储** | IndexedDB (via `idb` 库) | 比 LocalStorage 大 |
| **HTTP** | 原生 fetch + AbortController | 不引入 axios |
| **日期** | dayjs | 轻量 |
| **Markdown** | `markdown-it` | Weekly Insight 渲染 |
| **图表** | 自写 SVG | 避免引入 chart.js |
| **测试** | Vitest (单元) + Playwright (E2E) | 标准 |
| **LLM 调用** | 火山方舟 HTTP API + Minimax HTTP API | 双供应商 |

### 6.2 目录结构

> **v1.2 调整**: 由"嵌套目录 `lib/llm/providers/ark/`"改为"扁平化 `lib/llm-ark/`" — 路径短,AI 写起来不易飘,模块边界靠**文件名**区分。
>
> 唯一例外: M1 (LLM provider) 内部用 `adapters/` 子目录,因为需要适配第三方 API (见 §10.8.2)。其他模块全部单层。

```
ai-hub/
├── src/
│   ├── main.ts
│   ├── App.vue
│   ├── router/
│   │   └── index.ts
│   ├── stores/                  # Pinia stores
│   │   ├── intel.store.ts
│   │   ├── config.store.ts
│   │   └── ui.store.ts
│   ├── views/                   # 页面 (薄)
│   │   ├── HomeView.vue
│   │   ├── BriefView.vue
│   │   ├── WeeklyView.vue
│   │   ├── InfraView.vue
│   │   ├── InsightDetailView.vue
│   │   └── SettingsView.vue
│   ├── components/              # 组件 (按业务域分目录)
│   │   ├── intel/
│   │   ├── weekly/
│   │   ├── infra/
│   │   ├── common/
│   │   └── layout/
│   ├── composables/             # 组合式函数
│   │   ├── useIntel.ts
│   │   ├── useLLM.ts
│   │   └── useFetch.ts
│   ├── lib/                     # 核心库 (可独立测试) ⭐
│   │   ├── llm-ark/             #   M1a 火山方舟 (扁平,无嵌套) ⭐
│   │   │   ├── index.ts         #      对外接口 (模块宪法)
│   │   │   ├── client.ts        #      HTTP 客户端
│   │   │   └── adapters/        #      适配层 (AI 主要改这里)
│   │   │       ├── request.ts
│   │   │       ├── response.ts
│   │   │       └── errors.ts
│   │   ├── llm-minimax/         #   M1b Minimax (结构同上)
│   │   ├── llm-router.ts        #   M1c 模型路由 (单文件)
│   │   ├── llm-client.ts        #   M1d LLM 总入口
│   │   ├── llm-prompts.ts       #      系统 prompt 模板
│   │   ├── llm-schemas.ts       #      输出 JSON Schema
│   │   ├── sources-hn.ts        #   M2a.1 HN 直接抓
│   │   ├── sources-github.ts    #   M2a.2 GitHub 直接抓
│   │   ├── sources-arxiv.ts     #   M2a.3 arXiv 直接抓
│   │   ├── sources-blogs.ts     #   M2a.4 官方博客
│   │   ├── sources-llm-search.ts#   M2b LLM 联网搜索 ⭐
│   │   ├── sources-search-templates.ts
│   │   ├── sources-pricing-ark.ts    # M2c.1
│   │   ├── sources-pricing-minimax.ts# M2c.2
│   │   ├── parser-classify.ts   #   M3
│   │   ├── parser-summarize.ts  #   M3
│   │   ├── parser-weekly.ts     #   M3b
│   │   ├── storage-db.ts        #   M4 IndexedDB
│   │   ├── storage-cache.ts     #   M4 缓存策略 (TTL/LRU)
│   │   ├── storage-queue.ts     #   M4 待解析队列 (v1.3 新增,日限流用)
│   │   ├── debug-logger.ts      #   M-debug 集中日志
│   │   ├── debug-trace.ts       #   M-debug Trace ID
│   │   ├── debug-error-boundary.ts # M-debug 错误边界
│   │   └── utils/
│   ├── types/                   # 全局类型
│   │   ├── intel.ts
│   │   ├── llm.ts
│   │   └── source.ts
│   └── assets/
├── public/
├── tests/
│   ├── unit/                    # Vitest
│   └── e2e/                     # Playwright
├── docs/                        # 项目文档
│   ├── ai-workflow.md           #   ⭐ AI 协作规范
│   ├── architecture.md          #   架构图 + 数据流
│   └── module-specs/            #   ⭐ 每个模块独立规格
│       ├── M0-bootstrap.md
│       ├── M1a-llm-ark.md
│       ├── M1b-llm-minimax.md
│       ├── M1c-llm-router.md
│       ├── M2a-sources-direct.md
│       ├── M2b-sources-llm-search.md
│       ├── M2c-sources-pricing.md
│       ├── M3-parser-classify.md
│       ├── M3b-parser-weekly.md
│       ├── M4-storage.md
│       ├── M5-ui-intel.md
│       ├── M6-ui-weekly.md
│       └── M7-ui-infra.md
│   └── handoff/                 #   ⭐ AI 上下文交接
├── .claude/                     # AI 协作专用
├── package.json
├── tsconfig.json
├── vite.config.ts
└── tailwind.config.ts
```

### 6.3 模块依赖图 (解耦核心)

```
                ┌─────────────────┐
                │   views/* (薄)   │
                └────────┬────────┘
                         │
                ┌────────▼────────┐
                │  components/*   │
                └────────┬────────┘
                         │
                ┌────────▼────────┐
                │  composables/*  │
                └────────┬────────┘
                         │
        ┌────────────────┼────────────────┐
        │                │                │
┌───────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐
│ stores/*     │  │ lib/parser  │  │ lib/storage │
└──────────────┘  └──────┬──────┘  └─────────────┘
                         │
                  ┌──────▼──────┐
                  │  lib/llm-*  │  ← 唯一对外 LLM 接口
                  └──────┬──────┘
                         │
                  ┌──────▼──────┐
                  │ lib/sources │
                  └─────────────┘
```

**约束 (硬性)**:

- `views/` 不直接 import `lib/*`,必须经 `composables/`
- `lib/llm-ark/` 不直接 import `lib/sources-*`
- `lib/sources-*` 不直接 import `lib/llm-*`
- `lib/parser-*` 是唯一同时引用 `lib/llm-*` 和 `lib/sources-*` 的层

---

## 7. 双供应商 LLM 路由

### 7.1 路由策略总览 (v1.3 双源均衡版)

> **v1.3 调整**: 用户决定**不升档**火山方舟 Plan,所以路由策略从"以火山方舟为主"改为"双源均衡" — 把日常任务(量大)分给 Minimax Plus,关键任务(质高)留给火山方舟 small。

| 任务 | Provider | Model | 理由 |
|---|---|---|---|
| **summary** 摘要/分类(日常,量大) | **Minimax Plus** | `MiniMax-M2.7` | Minimax Plus 配额宽裕,跑日常分类不挤占火山方舟 |
| **score** 评分+why_it_matters(质高) | 火山方舟 | `doubao-seed-2-0-pro` | 关键路径,质量优先 |
| **weekly** Weekly Insight 综合创造 | 火山方舟 | `doubao-seed-2-0-pro` | 关键路径,质量优先 |
| **code** 代码相关情报解析 | **Minimax Plus** | `MiniMax-M2.7` | Minimax 编程能力足够,分担火山方舟 |
| **search** 联网搜索抓取 | **Minimax Plus** | `mmx search` | 火山方舟 Plan 内无搜索,Minimax 原生支持 |
| **fallback** 兜底/不确定 | 火山方舟 | `auto` | 智能调度 |

**任务-Provider 分配原则** (v1.3 新增):

| 任务类型 | 走谁 | 原因 |
|---|---|---|
| 量大、低单价、可接受偶尔失败 | **Minimax Plus** | 配额更宽,留出火山方舟做关键 |
| 量小、要求高质量 | 火山方舟 small | 关键路径不能挂 |
| 需要联网 | **Minimax Plus** | 火山方舟无搜索 |
| 编程代码相关 | **Minimax Plus** | Minimax 编程能力强,分担 |

**v1.2 → v1.3 路由变化**:
- summary: 火山方舟 `doubao-seed-2-0-mini` → **Minimax Plus `MiniMax-M2.7`** (量大迁移)
- code: 火山方舟 `doubao-seed-2-0-code-preview` → **Minimax Plus `MiniMax-M2.7`** (分担)
- search / score / weekly / fallback: 不变

**v1.1 → v1.3 weekly 路由变化**:
- v1.1: glm-5-2 (1M 上下文) — **已废止**
- v1.3: doubao-seed-2-0-pro — reasoning 强,综合创造更合适
- 保留 glm-5-2 在 v3 路径 (如需分析大量历史情报时再用)

### 7.2 路由文件: `lib/llm-router.ts`

```ts
type LLMTask = 'summary' | 'score' | 'weekly' | 'code' | 'search' | 'fallback'
type Provider = 'ark' | 'minimax'

interface RouteDecision {
  provider: Provider
  model: string
  reasoning?: string
}

export function pickRoute(task: LLMTask, opts?: {
  forceProvider?: Provider
  forceModel?: string
}): RouteDecision {
  if (opts?.forceProvider && opts?.forceModel) {
    return { provider: opts.forceProvider, model: opts.forceModel }
  }

  const table: Record<LLMTask, RouteDecision> = {
    summary: { provider: 'minimax', model: 'MiniMax-M2.7' },     // v1.3: 量大,迁到 Minimax
    score:   { provider: 'ark', model: 'doubao-seed-2-0-pro' },
    weekly:  { provider: 'ark', model: 'doubao-seed-2-0-pro' },     // v1.2: 改用 pro,理由见 §7.1
    code:    { provider: 'minimax', model: 'MiniMax-M2.7' },         // v1.3: 迁到 Minimax
    search:  { provider: 'minimax', model: 'MiniMax-M2.7' },
    fallback:{ provider: 'ark', model: 'auto' },
  }
  return table[task]
}
```

### 7.3 Provider 抽象

```ts
// lib/llm-ark/adapters/types.ts
export interface LLMProvider {
  name: 'ark' | 'minimax'
  chat(req: ChatRequest): Promise<ChatResponse>
  search?(req: SearchRequest): Promise<SearchResponse>  // 仅 minimax
}

export interface ChatRequest {
  model: string
  system: string
  messages: { role: 'user' | 'assistant'; content: string }[]
  maxTokens?: number
  temperature?: number
  jsonMode?: boolean
}

export interface ChatResponse {
  content: string
  usage?: { input: number; output: number }
  raw?: unknown
}
```

---

## 8. 双路径数据采集

### 8.1 路径 A: 直接抓取 (无需 LLM)

| 数据源 | File | API/RSS | 频率 |
|---|---|---|---|
| HN | `lib/sources-hn.ts` | `https://hn.algolia.com/api/v1/search?tags=story&query=AI&numericFilters=created_at_i>...` | 3h |
| GitHub | `lib/sources-github.ts` | `https://api.github.com/search/repositories?sort=updated&q=topic:ai` | 6h |
| arXiv | `lib/sources-arxiv.ts` | `http://export.arxiv.org/rss/cs.AI` (XML 解析) | 6h |
| 官方博客 | `lib/sources-blogs.ts` | RSS 聚合 | 12h |

### 8.2 路径 B: LLM + 联网搜索 (Minimax)

| 触发场景 | 查询模板 | 输出处理 |
|---|---|---|
| L2 价格变化 | `"{vendor} {model} price change {date}"` | 调用 Minimax 搜索 → m2.7 抽取结构化 |
| 官方公告兜底 | `"{vendor} latest official announcements"` | 同上 |
| 周报综合 | `"this week AI product launches"` | 综合多源 |

**文件**: `lib/sources-llm-search.ts` + `lib/sources-search-templates.ts`

**实现要点**:

1. 调用 `mmx search query --q "..."` 获取原始结果
2. 将结果喂给 `parser/summarize.ts`,要求输出标准 `RawItem` 数组
3. 与路径 A 的结果合并去重,再统一交给 `parser/classify.ts`

### 8.3 L2 (Infra Watch) 专用抓取

`lib/sources-pricing-{ark,minimax}.ts` 单独维护,直接抓火山方舟 / Minimax 公开价格页:

```ts
// lib/sources-pricing-ark.ts
// 直接 HTML 解析或调用 arkcli pricing 命令(可选)
```

输出格式:

```ts
interface PricingRecord {
  vendor: 'ark' | 'minimax' | 'openai' | 'anthropic'
  model: string
  inputPrice?: number      // 元/千 token
  outputPrice?: number
  contextWindow?: number
  changedAt: string
  delta?: number           // 与上次相比
}
```

---

## 9. 资源与成本分析

### 9.1 资源总览 (实测,2026-07-03)

| Provider | 类型 | 配额机制 | 实际计费单位 | 当前已用 | v1.3 适用场景 |
|---|---|---|---|---|---|
| **火山方舟 Agent Plan (small)** | 包月 ¥40 | 20,000 单位/月,7天 7000,5h 2000 | **1 token = 1 单位 (Plan 内免费)** | 7.29% (本周期 20.84%) | **关键路径**: score + weekly |
| **Minimax Plus** | 订阅 | 5h + 7天双窗口 (general) | **Plan 内免费** | 5h 69% / 7天 37% | **主力**: summary + code + search |

**v1.3 重要策略**:
- **不升档**,保持双源现有配额
- 日常量大任务迁移到 Minimax Plus,腾出火山方舟 small 给关键路径
- 日处理量硬限制 10 条 (见 §9.4)
- 火山方舟配额利用率刻意卡满 (~80-100%),余量为 0

### 9.2 各模型 token 单价表 (Plan 外调用参考,2026-07-03 实测)

> Plan 内调用不计费,本表仅供"如果未来升级到按量"或"双供应商 fallback 时"参考。

| 模型 | Input 元/千tokens | Output 元/千tokens | 适用任务 |
|---|---|---|---|
| `doubao-seed-2-0-mini` | 0.0002 | 0.002 | summary (日常分类) |
| `doubao-seed-2-0-lite` | 0.0006 | 0.0036 | 备选 summary |
| `doubao-seed-2-0-pro` | 0.0032 | 0.016 | score + weekly |
| `deepseek-v4-flash` | 0.001 | 0.002 | 备选 score |
| `deepseek-v4-pro` | 0.012 | 0.024 | 备选 weekly |
| `glm-5-2` | 0.008 | 0.028 | v3 长文分析 (v1 不用) |

### 9.3 预估 v1 月用量 (双源均衡后,v1.4 重算)

> **v1.4 调整 (2026-07-03)**: 引入 Minimax Plus 作为主供应商后,把量大任务(分类、code、search)都迁到 Minimax,只留关键任务(score、weekly)给火山方舟 small。同时日处理量上调为 **10 条/天** —— Minimax Plus 月配额约 6 亿 token,容量完全够。火山方舟 small 仅承担 score + weekly,合计月用量 ≤ 20k token,**刚好打满 small 配额**。

| 操作 | Provider | 频率 | 单次消耗 (token) | 月度 token | 火山方舟用量 | Minimax Plus 用量 |
|---|---|---|---|---|---|---|
| 路径 A 直接抓 | — | 4 源 × 3-12h | 0 (无 LLM) | 0 | 0 | 0 |
| 路径 B 联网搜索 | Minimax | 2-3 次/周 | ~3,000 (含摘要) | ~36,000 | 0 | ~36,000 |
| 日常分类 (summary) | **Minimax** ⭐ | 10 条/天 × 30 = 300 | ~150 (in+out) | ~45,000 | 0 | ~45,000 |
| 代码相关解析 (code) | **Minimax** ⭐ | ~1 条/天 × 30 = 30 | ~300 (in+out) | ~9,000 | 0 | ~9,000 |
| 重要性评分 (score) | 火山方舟 | 10 条/天 × 30 = 300 | ~300 (in+out) | ~90,000 → **限到 10 条/天** | **~16-20k** | 0 |
| Weekly Insight (weekly) | 火山方舟 | 1 篇/周 × 4 | ~4,000 (in+out) | ~16,000 | **~4-5k** | 0 |
| **总计** | | | | ~106-110,000 | **~20k** | **~90k** |
| **占月度配额** | | | | — | **~100%** ✅ (打满) | **~0.015%** ✅ (远未满) |

**结论**: 在 10 条/天的硬限流下,火山方舟 small 配额恰好打满 (≤ 20k token),Minimax Plus 仅占月配额 0.015% 量级,两端均健康。

#### 限流决策依据 (v1.4 决策)

用户决定**不升档** + Minimax 配额足以支撑 10 条/天,因此 v1 阶段把"日处理量"卡在 10 条:

| 维度 | 数值 | 说明 |
|---|---|---|
| 火山方舟月配额 | 20,000 token | hard limit |
| score + weekly 必要占用 | ~20k token/月 | score 10 条/天 + weekly 1 篇/周 |
| Minimax 月配额 | ~6 亿 token | Plus 套餐 (公布值) |
| **日处理量** | **10 条新情报/天** | Minimax 配额 × ~600 token/条 ≈ 180k/月,占 Minimax 月配额 0.003% |

#### Minimax Plus 配额分析

实测 (2026-07-03):
- general 5h 配额: 剩余 69% (本周期)
- general 7天配额: 剩余 37% (本周)
- 视频配额: 100% 不用
- **月配额公布值**: ~6 亿 token (Plus 套餐)

**关键发现**: Minimax Plus `mmx quota show` 接口**只返回剩余百分比,不返回总配额数**。但 Plus 套餐公布额度约 6 亿 token/月,按 10 条/天用量 (≈ 180k/月) 算仅占 0.003%,**配额绝对充足**。

### 9.4 v1 成本结论 (v1.4 双源均衡版)

#### 最终方案: **不升档,日限 10 条**

| 决策 | 内容 |
|---|---|
| **火山方舟档位** | **保持 small (¥40/月)** |
| **Minimax Plus 档位** | **保持 Plus 订阅 (已有)** |
| **日处理量上限** | **每天 10 条新情报 (硬限制)** |
| **Minimax 配额预警** | 5h 剩余 < 20% 或 7天剩余 < 20% 时降级 (只摘要不评分) |
| **火山方舟配额预警** | 本月剩余 < 20% 时降级 (只缓存不解析) |

#### 配额分配 (v1 30 天)

| 维度 | 火山方舟 (small) | Minimax Plus |
|---|---|---|
| 月配额 | 20,000 token | ~6 亿 token |
| v1 实际用量 | **~20k token** (score 300 条 + weekly 4 篇) | **~90k token** (summary + code + search) |
| 利用率 | **~100%** (刻意卡满) | **~0.015%** (海量余量) |
| 余量 | **0** (满负荷) | **充足** |
| 风险 | **中** (任何超额都降级) | **极低** |

#### 这个方案的现实意义

**10 条/天 = "少而精"**:
- v1 阶段本来就不应该用情报洪水淹没用户
- 每天 10 条 **精选** 情报(分数 ≥ 8.0)→ 质量远高于"每天 30 条全量"
- 完美匹配 `ai情报系统.md` 原始定义: **"可理解、可判断、可行动"** 而不是 "信息多"

**Minimax Plus 反而是主力**:
- 日常分类、code 解析、联网搜索都跑在 Minimax 上
- 火山方舟 small 退到"评分 + 周报"的关键路径
- 双源配合 = **既不升档又能跑得起来**

#### 备选 (v1 上线后视情况决定)

| 触发条件 | 升级方案 |
|---|---|
| 日 10 条不够用 | 升火山方舟 medium 档 |
| Minimax Plus 配额成瓶颈 (月用 > 1 亿) | 升 Minimax Pro 档 / 加配按量 |
| 都不够 | 升双源 + 按量混合 |

详细数据见 `docs/proposals/20260703-pricing-tier.md`。

**v1 暂行方案**: 
- 每天 10 条情报 (硬上限 10 条/天)
- 配 router 改造: 引入"日配额计数器",接近上限时降级到只做 summary 不做 score
- Settings 页面加"今日已用 / 今日上限"展示
- 详细数据见 `docs/proposals/20260703-pricing-tier.md`

### 9.5 配额预警

- Settings 页面显示:今日 / 本周 / 本月 配额使用百分比
- 触发阈值 (剩余 < 20%) 时显示黄色提示
- Settings 调试面板可手动 `arkcli usage balance --type plan` 查看精确数据

---

## 10. AI 协作开发规范 (v2 — AI 友好增强版)

> 本章是整个项目的「开发宪法」。**AI 协作的所有行为都必须遵守本规范**。
>
> v2.1 在 v2 基础上做了 4 项 review-driven 调整 (用户 review 后):
> 1. **目录扁平化** (§6.2 + §10.8.2): `lib/llm/providers/ark/` → `lib/llm-ark/`,路径更短
> 2. **weekly 路由改 pro** (§7.1): 实际用不到 1M 上下文,reasoning 任务 pro 更合适
> 3. **成本预估重算** (§9.3-9.4): 之前"单位"含义搞错,真实用量是配额的 9.35 倍,需要"小量处理"或"升档"
> 4. **协议放宽** (§10.11 + §10.13): 单人项目不需要兼容期,允许直接改;回传加触发门槛

### 10.1 为什么必须做规范

- ❌ 默认 AI 一次性输出整个项目 → 上下文溢出 → 幻觉 / 漏边界 / 风格漂移
- ❌ 默认 AI 自行决定目录结构 → 每次都不一样 → 难以维护
- ❌ 默认 AI 混写业务代码和工具函数 → 难以测试 / 难以替换
- ❌ 默认 AI 改一个文件会"顺手"改其他文件 → 模块边界崩塌
- ❌ 默认 AI 用 `console.log` 调试 → 生产代码污染 + 无追踪能力
- ❌ 默认 AI 改完不写文档 → 下一个 AI 接手时一脸懵
- ❌ 默认 AI 自己跑 `npm test` / `git commit` → 长 bash 日志撑爆上下文 + 不可逆操作未经授权 (2026-07-03 新增)

#### 10.1.1 Bash 自约束 (开发宪法级硬约束) ⭐ 2026-07-03 新增

**铁律**: AI 在本项目中**不主动调用 Bash / shell / 终端类工具**。所有依赖 Bash 的动作 (npm install / dev / build / test / typecheck / lint / git commit / arkcli / mmx 等),**必须贴命令给用户,由用户执行**。

**根本原因**: **节省上下文长度 / token 消耗**。Minimax Plus 配额虽然约 6 亿 token/月,但单次会话的"上下文窗口"是稀缺资源 —— 一次 `npm run build` 的报错日志可以轻松撑到 5k tokens,把规格文档 / 交接记录挤出上下文,直接导致后续 AI 失去判断依据。

**AI 应做的事**:

1. **直接读 / 写文件**: 用 Read / Edit / Write / Glob / Grep,这些工具输出可控
2. **贴命令给用户**: 把完整命令 + 简短说明 + 预期输出贴出来,提示用户在 prompt 里加 `!` 前缀即可在当前会话执行 (输出自动回到对话)
3. **等用户贴回结果** 再判断下一步

**适用指令清单**:

| 类别 | 例 | 是否 AI 自执行 |
|---|---|---|
| 依赖安装 | `npm install` | ❌ |
| 构建 / 启动 | `npm run dev` / `npm run build` | ❌ |
| 测试 / 类型检查 | `npm test` / `npm run typecheck` / `npm run lint` | ❌ |
| Git 操作 | `git add` / `git commit` / `git push` | ❌ |
| 外部 CLI | `arkcli *` / `mmx *` / `gh *` | ❌ |

**例外**:
- 用户明确说"帮我跑一下 X" → 用户已授权,可以执行
- 一次性 `ls` / `pwd` / `cat` 单行小文件 (输出 < 5 行) → 风险低
- 已被专用工具 (Read/Glob/Grep) 覆盖的事 → 用工具代替,根本不需要 bash

**反例 (❌)**:
- AI 自己跑 `npm run build` 然后把整个 build 日志贴回来
- AI 看到 lint 报错就连跑 5 次 `npm run lint -- --fix` 想"试出来"
- AI 在用户没授权的情况下执行 `git push` (不可逆 + 破坏性)

> **完整说明见 `docs/ai-workflow.md` §4.1**。本节为宪法级摘要,所有 AI 进入项目必读。

### 10.2 模块拆解 (按上下游依赖排序)

| 编号 | 模块 | 依赖 | 输入文档 | 输出物 |
|---|---|---|---|---|
| **M0** | 脚手架 + 基础配置 | 无 | (无) | 完整可运行项目骨架 + `package.json` + 文档结构 |
| **M1a** | LLM Provider: Ark | M0 | `M1a-llm-ark.md` | `lib/llm-ark/` + 单元测试 |
| **M1b** | LLM Provider: Minimax | M0 | `M1b-llm-minimax.md` | `lib/llm-minimax/` + 单元测试 |
| **M1c** | LLM Router | M1a, M1b | `M1c-llm-router.md` | `lib/llm-router.ts` + 单元测试 |
| **M1d** | LLM Client 主入口 | M1a, M1b, M1c | (综合) | `lib/llm-client.ts` |
| **M2a** | 数据源: 直接抓 (HN/GH/arXiv/Blog) | M0 | `M2a-sources-direct.md` | `lib/sources-{hn,github,arxiv,blogs}.ts` + 单元测试 |
| **M2b** | 数据源: LLM 联网搜索 | M1d, M3 | `M2b-sources-llm-search.md` | `lib/sources-llm-search.ts` + `search-templates.ts` |
| **M2c** | 数据源: L2 Pricing | M0 | `M2c-sources-pricing.md` | `lib/sources-pricing-{ark,minimax}.ts` |
| **M3** | Parser: classify + score | M1d | `M3-parser-classify.md` | `lib/parser-{classify,summarize}.ts` |
| **M3b** | Parser: weekly | M1d, M3 | `M3b-parser-weekly.md` | `lib/parser-weekly.ts` |
| **M4** | Storage: IndexedDB + Queue | M0 | `M4-storage.md` | `lib/storage-{db,cache,queue}.ts` |
| **M5** | UI: Intel (Daily Brief) | M3, M4 | `M5-ui-intel.md` | `components/intel/*` |
| **M6** | UI: Weekly | M3b, M4 | `M6-ui-weekly.md` | `components/weekly/*` |
| **M7** | UI: Infra | M2c | `M7-ui-infra.md` | `components/infra/*` |
| **M8** | Stores (Pinia) | M3, M4 | (综合) | `stores/*` |
| **M9** | Views & Router | M5-M7, M8 | (综合) | `views/*` + `router/*` |

**执行顺序**: M0 → M4 + M1a + M1b (可并行) → M1c → M1d → M2a + M2c (可并行) → M3 → M2b → M3b → M5-M7(可并行) → M8 → M9

### 10.3 AI 协作硬性规则

#### DO ✅

- 一次只做一个模块
- 先读 `docs/module-specs/M[n]-*.md` + `docs/handoff/` 下前置模块的交接文档
- 输出必须包含: 代码 + 单元测试 + 模块 README
- TypeScript 必须 `strict: true`,**不允许 `any`**(必要时用 `unknown` + type guard)
- 每个公共函数必须有 JSDoc(含 `@param` `@returns` `@throws` `@example`)
- 错误必须显式处理,不允许 `catch {}` 空块
- 文件长度 ≤ 200 行(超过则拆分)
- 任何外部调用必须用 `lib/debug/logger.ts`,**禁止 console**

#### DON'T ❌

- **不一次性写整个项目**
- **不修改前置模块的接口**(只可扩展,不可改签名 — 见 §10.11 例外协议)
- **不引入规格外的依赖**(依赖列表由 M0 锁定)
- **不写跨模块的直接 import**(模块边界必须严守 — 见 §10.14)
- **不写魔法字符串**(所有枚举、key 必须有类型)
- **不使用 `any`**(必要时用 `unknown` + type guard)
- **不在交接文档之外写决策**(决策必须沉淀到 `docs/handoff/`)

---

### 10.4 交接文档规范 (每个模块完成后必须产出)

文件: `docs/handoff/M[n]-[name].md`

固定章节 (AI 必须按此骨架):

- **Frontmatter**: module / name / completed_at / version / ai_modified_count / last_ai_modified_at
- **§1 输入依赖**: 列出本模块依赖的所有上游模块及版本要求
- **§2 对外接口**: 列出本模块 export 的所有公共符号 (本模块的"宪法",任何 AI 不得修改)
- **§3 实现摘要**: 3-10 行,概述实现的关键技术决策
- **§4 已知坑**: 调用本模块时容易踩的坑 (例:`Agent Plan 必须用 model_id 列表中的值`)
- **§5 调试入口**: 开启 DEBUG 模式后的日志输出位置,以及对应的测试文件路径
- **§6 AI 修改记录**: 表格,字段: 日期 / AI 模型 / 改动摘要 / 原因 / 验证方式 / 是否破坏接口。每次修改追加一行,严禁删除历史
- **§7 待办**: 不在本版本解决的问题

完整 YAML 模板存放在 `docs/templates/handoff.md` (M0 创建),AI 改模块时复制此模板填入。

---

### 10.5 调试基础设施 (M-debug,内置到 M0)

**目的**: 任何模块出问题,都能在浏览器/Node 环境定位到具体模块 + 具体调用。

#### 10.5.1 集中日志器 `lib/debug/logger.ts`

```ts
// lib/debug/logger.ts (在 M0 阶段创建)
type LogLevel = 'debug' | 'info' | 'warn' | 'error'

interface LogContext {
  module: string         // 如 'M1a-ark' / 'M3-parser'
  traceId?: string       // 单次请求唯一 ID
  fn?: string            // 函数名
  durationMs?: number
  meta?: Record<string, unknown>
}

export function createLogger(module: string) {
  return {
    debug(msg: string, ctx?: Omit<LogContext, 'module'>) { /* ... */ },
    info(msg: string, ctx?: Omit<LogContext, 'module'>) { /* ... */ },
    warn(msg: string, ctx?: Omit<LogContext, 'module'>) { /* ... */ },
    error(msg: string, ctx?: Omit<LogContext, 'module'>) { /* ... */ },
  }
}
```

**强制约定**:
- ❌ 任何模块不得直接调用 `console.log/info/warn/error`
- ✅ 必须用 `const log = createLogger('M[n]-[name]')` 然后 `log.info(...)`
- 输出到 localStorage (key: `ai-hub:logs:{module}`) + console (开发期)
- DEBUG 模式开关在 Settings 页面: `?debug=M1a,M3` 或全开 `?debug=*`

#### 10.5.2 Trace ID 机制

```ts
// lib/debug/trace.ts
export function newTraceId(): string {
  return `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

// 用法 (在 M1d client.ts 入口处)
const traceId = newTraceId()
log.info('classify start', { traceId, count: items.length })
// 透传到下游 parser → LLM provider,所有日志共享 traceId
```

**价值**: 用户反馈"刚才抓取失败了",AI 可以让用户从 `?debug=*` 复现并提供 traceId,直接定位到具体模块。

#### 10.5.3 错误边界 `lib/debug/error-boundary.ts`

**目的**: 单个模块崩溃**不影响其他模块和 UI**。

```ts
// lib/debug/error-boundary.ts
export async function safeCall<T>(
  module: string,
  fnName: string,
  fn: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    log.error(`${fnName} failed`, { module, fn: fnName, error: err })
    return fallback
  }
}
```

**使用规则**:
- 任何"非关键路径"的调用必须包 `safeCall` (如: 第三方数据源抓取、可选功能)
- "关键路径"(如: IndexedDB 写入)直接抛错,不静默吞
- 吞掉的错误必须**记录到日志**,而不是 `catch {}` 静默

---

### 10.6 调试开关 (用户友好 + AI 友好)

#### 10.6.1 URL 参数调试

| URL | 效果 |
|---|---|
| `https://ai-hub/?debug=*` | 打开所有模块的 debug 日志 |
| `https://ai-hub/?debug=M1a,M3` | 只打开 M1a 和 M3 的日志 |
| `https://ai-hub/?mock=llm` | 用 mock LLM,不真打 API |
| `https://ai-hub/?mock=sources` | 用本地 JSON 文件,不走外部网络 |
| `https://ai-hub/?reset=db` | 清空 IndexedDB |

#### 10.6.2 Settings 页面调试面板

- 显示当前所有模块的最近 50 条日志
- 一键导出日志为 JSON (用于贴给 AI 排查)
- 一键清空 IndexedDB / LocalStorage
- 显示当前 LLM 调用次数 / token 用量

---

### 10.7 测试规范 (AI 必须按此写测试)

#### 10.7.1 单元测试强制范围

每个 `lib/*` 模块必须覆盖:

| 测试类型 | 强制? | 说明 |
|---|---|---|
| **正常路径** | ✅ | 主流程 happy path |
| **边界 case** | ✅ | 空数组、null、超长字符串、unicode |
| **错误处理** | ✅ | 网络超时、API 返回 500、JSON 解析失败 |
| **Mock 外部依赖** | ✅ | LLM 调用必须可 mock (不真打 API) |
| **接口契约** | ✅ | 输出类型严格匹配 (用 `expectTypeOf` from vitest) |

#### 10.7.2 测试文件命名

```
src/lib/llm-ark/index.ts            →  tests/unit/lib/llm-ark/index.test.ts
src/lib/sources-hn.ts                →  tests/unit/lib/sources-hn.test.ts
```

#### 10.7.3 Mock 模板 (M0 阶段创建)

```ts
// tests/helpers/mock-llm.ts
export function createMockLLMProvider(responses: ChatResponse[]): LLMProvider {
  let i = 0
  return {
    name: 'mock',
    async chat() {
      if (i >= responses.length) throw new Error('No more mock responses')
      return responses[i++]
    },
    async search() { return [] }
  }
}
```

#### 10.7.4 集成测试 (可选,但鼓励)

```ts
// tests/integration/fetch-and-classify.test.ts
// 真打 HN + 真打 Ark (用 test key),验证整条管道
```

**CI 要求**: `npm test` 必须 0 失败才能合并。

---

### 10.8 模块独立修改协议 (核心!)

> **目的**: 让 AI 修改 M3 时,不需要读 M1a/M1b 的代码就能完成。

#### 10.8.1 模块的"宪法" = §10.4 交接文档的 §2「对外接口」

**AI 协作铁律**:
- 改一个模块前,先读自己的交接文档 §2「对外接口」
- 只修改 §2 以外的部分
- 修改后,**只在交接文档 §6「AI 修改记录」追加一行,不改其他章节**
- 严禁修改其他模块的交接文档

#### 10.8.2 「内核 + 适配器」分层 (M1 LLM provider 专用)

> **v1.2 调整**: 之前 v1.1 写的是"所有模块通用",**已废止**。该分层只对 M1 (LLM provider) 有价值,因为需要适配多个第三方 API。其他模块 (parser / storage / sources) 不强制。

**适用模块**: `lib/llm-ark/`、`lib/llm-minimax/` (因为需要适配不同 LLM API)

**不适用模块**: `lib/parser-*`、`lib/storage-*`、`lib/sources-*` (内部不需要适配第三方)

**结构** (仅 M1 用):

```
src/lib/llm-ark/
├── index.ts              ← 对外接口 (AI 不轻易动)
├── client.ts             ← HTTP 客户端骨架 (AI 不轻易动)
├── adapters/             ← AI 主要修改这里 ⭐
│   ├── request.ts        ← 请求构造
│   ├── response.ts       ← 响应解析
│   └── errors.ts         ← 错误映射
└── README.md             ← 模块说明
```

**好处**: 如果 Ark API 改了字段名,AI 只改 `adapters/response.ts`,不动 `client.ts`,blast radius 极小。

**其他模块的"修改半径"约束**: 仍按 §10.8.3 通用自检清单,只是不需要"内核-适配器"双层目录。

#### 10.8.3 "修改半径" 自检 (AI 修改完必须做)

每次 AI 改完一个模块,自检清单:

```
□ 我修改的文件,全部位于本模块目录内
□ 我没有改 package.json / tsconfig / vite.config 等"全局"文件
□ 我没有改其他模块的目录
□ 我没有改 types/ 下的全局类型 (如果改了,见 §10.11 接口变更协议)
□ 我没有改 stores/ views/ 之外的公共组件
□ 我更新了本模块的 handoff 文档 §6「AI 修改记录」
□ 我跑过了本模块的单元测试
```

如果任何一项 ❌,必须向用户报告,并解释为什么需要越界。

---

### 10.9 接口稳定性分级 (重要!)

把接口变更的破坏程度分成 3 级,不同级别有不同流程:

| 级别 | 例子 | 是否需要用户确认 |
|---|---|---|
| **L1: 内部重构** | 改函数实现、变量重命名、文件内调整 | ❌ 不需要 |
| **L2: 模块内扩展** | 模块内新增导出、加可选参数 | ❌ 不需要 |
| **L3: 跨模块影响** | 改 types/ 全局类型、改其他模块的接口 | ✅ **必须用户确认** |
| **L4: 框架级变更** | 改 Vite 配置、TS 配置、package.json | ✅ **必须用户确认 + 重新评估依赖图** |

**铁律**:
- AI 自主权 = L1 + L2
- L3 触发 §10.11 接口变更协议
- L4 触发 §10.11 + §10.15 全局评审

---

### 10.10 调试时的工作流 (用户向 AI 反馈 bug)

#### 用户标准动作 (把这个存到 `docs/debug-cheatsheet.md`):

1. **复现**: 在 URL 加 `?debug=*&mock=off` 重现
2. **抓取日志**: Settings → 调试面板 → 一键导出 logs.json
3. **告知 AI**:
   ```
   Bug 描述: [一句话]
   复现 URL: [...]
   logs.json: [附件]
   traceId: [如果知道]
   ```
4. **AI 排查流程**: 见 §10.10.2

#### AI 排查流程 (§10.10.2)

收到用户 bug 报告,AI 必须按这个顺序排查:

```
1. 读 logs.json,找 ERROR 级别日志
2. 按 traceId 串联,定位是哪个模块抛错
3. 读该模块的交接文档 (§2 对外接口,§4 已知坑,§6 修改记录)
4. 只读该模块目录的代码,不要读其他模块
5. 定位后,按 §10.8.3 "修改半径" 自检,做最小修改
6. 追加交接文档 §6「AI 修改记录」
7. 让用户复跑 `npm run test:[module]` 验证
8. ❌ 禁止"顺手"改其他无关代码
```

---

### 10.11 接口变更协议 (L3/L4 破坏性升级)

> **真的需要改接口时**(比如 M3 觉得现有 `IntelItem` 类型不够用),必须走这个协议。
>
> **v1.2 调整**: 由于是单人项目,迭代很快,放宽"渐进式废弃"要求 → 允许直接改,但强制走"同步更新 + 留痕"流程。

#### 协议流程 (单人项目优化版)

```
1. AI 提议: 在 docs/proposals/ 创建 YYYYMMDD-[name].md
   内容:
   - 现状 (哪个接口,为什么不够)
   - 提议改动 (具体新签名)
   - 影响面 (哪些模块/文件需要同步改)
   - 替代方案 (能否不破坏向后兼容)
   - 风险评估

2. 用户决策: 接受 / 拒绝 / 协商

3. (如接受) 实施 (任选一种):
   A. 直接改 (推荐,适合"还没正式发布"的接口)
      - 一次性改完所有引用方
      - 在 CHANGELOG.md 顶层写 BREAKING CHANGE
      - 在 commit message 加 `BREAKING:` 前缀

   B. 渐进式 (适合"已在 IndexedDB 有旧数据"的接口)
      - 先扩展 (加 optional 字段) + 老字段标 @deprecated
      - 下个版本再删除老字段
      - 至少保留 1 个版本的兼容期
      - 更新所有受影响的 handoff 文档
      - 在 CHANGELOG.md 记录

4. (任一方式) 必须:
   - 当天 (24h 内) 同步更新所有受影响的引用方
   - 同步更新所有受影响的 handoff 文档 §6
   - 同步更新类型定义文件
   - 跑 `npm test` 全量验证
```

#### 文档模板 (章节清单,完整 YAML 放 docs/templates/proposal.md)

Proposal 文件 = `docs/proposals/YYYYMMDD-[name].md`,固定章节:

- **标题**: `Proposal: YYYYMMDD 简要描述`
- **现状**: 当前接口定义文件 + 问题描述 (例:`src/types/intel.ts` 的 `impact_area` 只有 4 个枚举)
- **提议改动**: TS 代码块 (用 ```ts 包裹),展示新签名
- **影响面**: 列出受影响的模块/文件 (M3 parser 输出 / M5 UI 渲染 / M8 stores filter / 已有 IndexedDB 数据兼容)
- **替代方案**: 至少列 2 个 (A 加 optional 字段 / B 改主字段 + 迁移)
- **风险评估**: 影响程度 + 是否会污染历史数据
- **决策** (实施时填): 选 A/B、预计改动文件、预计改动行数、CHANGELOG 条目

---

### 10.12 AI 修改记录 (交接文档 §6)

**目的**: 让下一个 AI 接手时,5 秒内知道"这个模块被改过几次、为什么"。

**格式** (固定):

```markdown
| 日期 | AI 模型 | 改动摘要 | 原因/背景 | 验证方式 | 是否破坏接口 |
|---|---|---|---|---|---|
| 2026-07-10 | Sonnet 4.6 | 新增 streaming 支持 | 业务需要 | 单测 + 手动 | 否 |
| 2026-07-15 | Opus 4.8 | 修复 token 计数 bug | 用户报告 #12 | 复现 + 单测 | 否 |
```

**铁律**:
- AI 修改完,必须追加一行,**不能删除历史**
- "原因/背景" 必须填,不能写 "N/A"
- "验证方式" 必须填 (单测 / 手动 / e2e)
- "是否破坏接口" 必须填 (L1/L2 = 否,L3 = 是)

---

### 10.13 上下文回传 (AI 会话结束前必做)

> 一次 AI 会话结束(无论是修 bug、加功能还是写新模块),**必须做一次上下文回传**。
>
> **v1.2 调整**: 加触发门槛,避免"小改动也要写大文档"的负担。

#### 触发条件 (满足任一即必须写)

| 触发条件 | 例子 |
|---|---|
| 修改 ≥ 10 行代码 | 改了一个核心函数 |
| 涉及模块接口变化 | 加了导出、改了签名 |
| 涉及跨模块影响 | 改了 types/ 或全局 store |
| 发现了新坑 | "原来 Ark API 限制 100k context,文档没写" |
| 替用户做了决策 | 选了方案 A 而不是 B |
| 用户在 prompt 里明确要求 | "改完写个总结" |

#### 不需要写的情况 (可跳过)

- 1-2 行的 typo 修复
- 改注释 / 改格式 / 重命名变量
- 加日志 / 加测试 case
- 改文档 typo

#### 回传位置

- 写到对应模块的 handoff 文档 §6「AI 修改记录」(永远)
- 如果有跨模块决策或新坑,**额外**写到 `docs/sessions/[date].md`

#### docs/sessions/[date].md 必填项 (章节清单)

- **改动**: 列出本会话修改的所有文件 + 一句话说明
- **决策 (AI 替用户做的)**: 列出 AI 主动选择的设计方案 + 选择理由
- **待用户确认**: 本会话里 AI 没有 100% 把握、想等用户拍板的事项
- **风险/坑**: 本会话发现的新问题,可能影响后续模块

例:`M3/classify.ts: 修复 LLM 输出嵌套 JSON bug;选 regex 方案而不是重试(理由: 省 token);待确认: 是否需要 jsonrepair 库依赖`

**铁律**:
- AI 主动做的"小决策"必须写下来 (替用户决定的事)
- "等用户拍板" 的事项必须明确标出
- 新发现的坑必须写到 handoff §4

---

### 10.14 模块边界判定 (解决"放 A 还是 B")

> 写新功能时,AI 必须按这个决策树判断放哪个模块。

```
Q1: 这段代码是否依赖外部资源(网络/文件/IndexedDB)?
  是 → 放 lib/sources-* 或 lib/storage-*
  否 ↓

Q2: 这段代码是否调用 LLM?
  是 → 放 lib/llm-ark/lib/llm-minimax/lib/parser-* (业务)
  否 ↓

Q3: 这段代码是 UI 渲染逻辑?
  是 → 放 components/
  否 ↓

Q4: 这段代码是跨模块复用的纯函数?
  是 → 放 lib/utils/
  否 → 放 lib/[最贴近业务的模块]/(如 parser-* / sources-*)

Q5: 这个功能是新模块还是现有模块扩展?
  新模块 → 必须先在 proposal 提案
  扩展 → 修改本模块 handoff §6 即可
```

**反模式 (❌ 禁止)**:
- 业务逻辑写在 `views/`
- UI 组件直接 import `lib/sources-*`
- LLM 调用写在 `components/`
- 工具函数写在 `lib/llm-ark/` 内 (provider 内部不放业务工具)

---

### 10.15 全局评审协议 (L4 触发条件)

触发条件 (满足任一):

- 改 `package.json` / `tsconfig.json` / `vite.config.ts` / `tailwind.config.ts`
- 新增跨 3+ 模块的公共类型
- 改模块依赖图 (M 表里的"依赖"列)
- 改路由表 (新增/删除路由)
- 改 Pinia store 结构

**流程**:
```
1. AI 必须在 docs/proposals/ 写完整提案
2. 用户必须明确同意
3. 实施前,AI 必须先画出新依赖图 (ASCII 即可)
4. 实施后,所有受影响的 handoff 文档必须更新
5. CHANGELOG.md 顶层记录 BREAKING CHANGE
```

---

### 10.16 文档速查表 (AI 必读清单)

**开始一个任务前**,AI 必须读:

| 任务类型 | 必读文档 |
|---|---|
| 新建模块 | `docs/ai-workflow.md` + `docs/module-specs/M[n]-*.md` + 所有前置模块的 handoff |
| 修改现有模块 | `docs/handoff/M[n]-*.md` (§2 接口 / §4 坑 / §6 历史) |
| 改 bug | `docs/debug-cheatsheet.md` + bug 报告的 logs.json + 该模块 handoff |
| 改接口 | `docs/proposals/` (看是否已有相关提案) + §10.11 协议 |
| 全局改 | §10.15 全局评审协议 |

**AI 不知道读什么时,默认读**:
- `docs/ai-workflow.md` (总纲)
- `PRD` (本文件 §10 整章)
- 当前模块的 handoff 文档

---

### 10.17 给 AI 的"自检 Prompt" (每个任务结束前自问)

> 写完代码后,AI 必须把以下问题答完,才能视为任务完成:

```
1. 我改的文件都在本模块内吗?(对照 §10.8.3)
2. 我有没有引入 console.log / any / 魔法字符串?
3. 我有没有改其他模块的接口或交接文档?
4. 我更新了本模块的 handoff §6「AI 修改记录」吗?
5. 我跑过了本模块的测试吗?
6. 我有没有需要"上下文回传"的决策或新坑?
7. 用户能否用 `?debug=*` 复现并验证我的修复?
8. 如果我改了接口,有没有走 §10.11 协议?
```

如果任何一项 ❌,**回退修改,补齐再做**。

---

## 11. 运行时数据流

```
[定时触发 / 手动触发] (用户打开 / Service Worker / setInterval)
        │
        ▼
┌─────────────────────────────────────────┐
│  sources/direct/*  +  llm-search/*      │  ← §8 双路径
│           + pricing/*                    │
└─────────────────┬───────────────────────┘
                  │ RawItem[]
                  ▼
┌─────────────────────────────────────────┐
│  parser/classify.ts                      │  ← 调用 lib/llm (双供应商路由)
│  输出: IntelItem[]                        │
└─────────────────┬───────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────┐
│  storage/* (IndexedDB 去重 + 缓存)       │  ← 30 天滚动
└─────────────────┬───────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────┐
│  Pinia stores (intel / config / ui)      │  ← 响应式
└─────────────────┬───────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────┐
│  components/* → views/*                 │
└─────────────────────────────────────────┘
```

---

## 12. 接口契约 (TypeScript)

### 12.1 `RawItem` (数据源输出)

```ts
export interface RawItem {
  source: 'hn' | 'github' | 'arxiv' | 'blog' | 'pricing' | 'llm-search'
  external_id: string         // 数据源侧唯一标识
  title: string
  url: string
  snippet?: string
  published_at: string         // ISO 8601
  meta?: Record<string, unknown>
}
```

### 12.2 `IntelItem` (LLM 解析输出)

```ts
import type { RawItem } from './source'

export type IntelCategory = 'L0' | 'L1' | 'L2' | 'L3' | 'L4'

export interface IntelItem extends RawItem {
  id: string                   // UUID, 本地生成
  category: IntelCategory
  summary: string              // 80-150 字
  why_it_matters: string       // 100-200 字
  impact_area: Array<'model' | 'tool' | 'cost' | 'ecosystem'>
  time_sensitivity: 'short' | 'medium' | 'long'
  score: number                // 1-10, 1 位小数
  user_score_override?: number
  fetched_at: string
  ai_processed_at: string
}
```

### 12.3 LLM 类型

```ts
export type LLMTask =
  | 'summary'    // 分类/摘要
  | 'score'      // 评分
  | 'weekly'     // 周报生成
  | 'code'       // 代码相关解析
  | 'search'     // 联网搜索
  | 'fallback'   // 兜底

export type Provider = 'ark' | 'minimax'

export interface ChatRequest {
  model: string
  system: string
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
  maxTokens?: number
  temperature?: number
  jsonMode?: boolean
}

export interface ChatResponse {
  content: string
  usage?: { input: number; output: number }
  raw?: unknown
}

export interface SearchRequest {
  query: string
  maxResults?: number
}

export interface SearchResult {
  title: string
  url: string
  snippet: string
  publishedAt?: string
}

export interface LLMProvider {
  name: Provider
  chat(req: ChatRequest): Promise<ChatResponse>
  search?(req: SearchRequest): Promise<SearchResult[]>
}
```

### 12.4 Source 类型

```ts
export interface Source {
  readonly id: string
  fetch(since: Date): Promise<RawItem[]>
}

export interface LLMSearchSource extends Source {
  queryTemplate(): string
  extractResults(raw: SearchResult[]): Promise<RawItem[]>
}
```

---

## 13. 风险与缓解

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 火山方舟配额耗尽(月 20k) | 低 | 高 | 路由策略集中;summary 用 mini |
| Minimax Plus token 过期(剩 ~24h) | 高 | 中 | 用前 `mmx auth status` 检查,过期触发 re-auth 提示 |
| Minimax 搜索结果格式不稳定 | 中 | 中 | `llm-search/` 层 normalize + retry |
| 双供应商 LLM 行为差异 | 中 | 高 | `parser/` 统一 schema 校验 + retry + JSON repair |
| 联网搜索返回过期信息 | 中 | 中 | 每条结果强制 timestamp,过期丢弃 |
| AI 一次性写整个项目导致上下文爆炸 | 高 | 高 | 模块化严格执行 + 交接文档 |
| 数据源被反爬 (HN / GitHub rate-limit) | 低 | 中 | User-Agent + cache 5min + retry |
| IndexedDB quota 满 | 低 | 中 | 30 天 TTL + LRU |
| LLM 输出非法 JSON | 中 | 中 | retry 1 次 + 简单 repair(regex 替换),仍失败则丢弃 |

---

## 14. 验收标准 (v1)

### 14.1 功能验收

- [ ] 能拉取过去 24h 的 HN/GitHub/arXiv/官方博客情报
- [ ] 路径 B 联网搜索能至少 1 个触发场景可用
- [ ] 每条情报都有 L0–L4 分类 + 1-10 评分 + why_it_matters
- [ ] Weekly Insight 能生成 ≥ 800 字的趋势报告
- [ ] Infra Watch 能显示最近 7 天的价格变化
- [ ] 所有设置持久化到 LocalStorage
- [ ] 数据持久化到 IndexedDB,刷新不丢
- [ ] 单条情报详情页可读 + 可分享 URL

### 14.2 工程验收

- [ ] TypeScript 编译 0 error (`vue-tsc --noEmit`)
- [ ] ESLint 0 error (`eslint .`)
- [ ] 每个 `lib/*` 模块单元测试覆盖率 ≥ 80%
- [ ] 关键路径 E2E 测试覆盖 (打开首页、抓取、查看简报)
- [ ] 双供应商 LLM 调用都有 mock 化的单元测试

### 14.3 成本验收 (v1.3 调整为"日限流 + 双源均衡")

- [ ] **日处理量硬上限**: 每天最多解析 2 条新情报 (火山方舟 small 配额约束)
- [ ] **火山方舟配额**: 月度用量 ≤ 20k token (刻意卡满,余量 = 0)
- [ ] **Minimax Plus 配额**: 5h 剩余 < 20% 触发降级 / 7天剩余 < 20% 触发降级
- [ ] **联网搜索 weekly 触发 ≤ 20 次**
- [ ] **路由比例**: summary/code/search 100% 走 Minimax,score/weekly 100% 走火山方舟
- [ ] **Settings 页面** 显示双源实时配额百分比

---

## 15. 后续迭代 (v2+)

- **v2**: 用户账号 / 云端同步
- **v2**: 推送通知 (Web Push)
- **v2**: 多语言 (中/英)
- **v3**: 自定义 RSS 源
- **v3**: 协作过滤 (团队共享白名单)
- **v3**: 接入更多模型 (Doubao-1.6 / Claude / GPT / 自定义 endpoint)
- **v3**: Minimax 语音摘要播报情报
- **v3**: 视频情报(arXiv 视频 + Minimax video 生成摘要动画)

---

## 16. 附录: 启动顺序

| 步骤 | 动作 | 谁来做 | 工期预估 |
|---|---|---|---|
| 1 | 创建项目骨架 + `package.json` + Tailwind + TS config | 人工 或 AI一次性 | 0.5 天 |
| 2 | 写 `docs/ai-workflow.md` | 人工 + AI协作 | 0.5 天 |
| 3 | 写 `docs/module-specs/M0-bootstrap.md` + 其他模块规格文档骨架 | AI协作 | 1 天 |
| 4 | 实现 M4 (storage) | AI协作 | 0.5 天 |
| 5 | 实现 M1a + M1b + M1c (双供应商 + router) | AI协作 | 1 天 |
| 6 | 实现 M2a + M2c (直接抓 + L2 pricing) | AI协作 | 1 天 |
| 7 | 实现 M3 (parser) | AI协作 | 0.5 天 |
| 8 | 实现 M5 + M6 + M7 (UI 三层) | AI协作 | 2 天 |
| 9 | 实现 M8 + M9 (stores + views) | AI协作 | 1 天 |
| 10 | 接入 M2b (LLM 联网搜索) | AI协作 | 0.5 天 |
| 11 | E2E + 性能调优 | 人工 + AI协作 | 1 天 |
| **总计** | | | **~10 天** |

---

## 附录: 关键文件入口速查

| 想了解什么 | 看哪里 |
|---|---|
| 项目整体设计 | 当前文档 |
| AI 协作怎么走 | `docs/ai-workflow.md`(待写) |
| 调试时怎么用 | `docs/debug-cheatsheet.md`(待写) |
| M1a 详细实现 | `docs/module-specs/M1a-llm-ark.md`(待写) |
| LLM 数据流 | `docs/architecture.md`(待写) |
| M1 的完成情况 | `docs/handoff/M1a-llm-ark.md`(完成时写) |
| 路由策略 | `src/lib/llm-router.ts` |
| LLM provider | `src/lib/llm-ark/index.ts` `src/lib/llm-minimax/index.ts` |
| 集中日志器 | `src/lib/debug/logger.ts` |
| 错误边界 | `src/lib/debug/error-boundary.ts` |
| Trace ID | `src/lib/debug/trace.ts` |
| 接口变更提案 | `docs/proposals/YYYYMMDD-[name].md` |
| AI 会话记录 | `docs/sessions/[date].md` |
| 全局变更日志 | `CHANGELOG.md` |

---

> **结语 (v1.4)**: 本规格已对齐你的双 AI 资源(Agent Plan small + Minimax Plus),将 `ai情报系统.md` 的构想工程化、可协作化、可解耦化、**可调试**、**双源均衡**。
>
> **v1.4 相比 v1.3 的核心变更 (用户决策驱动)**:
>
> **核心决策**: **不升档**,保持火山方舟 small + Minimax Plus 现有配额
>
> 1. **路由策略重构** (§7.1): summary/code/search 全部迁到 Minimax Plus,score/weekly 留在火山方舟 small
> 2. **日处理量硬限流** (§4.1): 每天最多解析 2 条新情报,加入待解析队列 (storage-queue)
> 3. **Minimax Plus 提升为主力** (§9.1): 从"补充能力"升级为"日常主力"
> 4. **配额预警双线并行** (§9.4): 两个供应商各自的预警阈值
> 5. **新模块 storage-queue** (§6.2): M4 拆为 db/cache/queue 三件
>
> **v1.3 相比 v1.2 的核心变更 (回顾)**:
> 1. **目录扁平化** (§6.2 + §10.8.2): `lib/llm/providers/ark/` → `lib/llm-ark/`
> 2. **weekly 路由改 pro** (§7.1)
> 3. **成本预估重算** (§9.3-9.4)
> 4. **协议放宽** (§10.11 + §10.13)
>
> **⚠️ 重要待办 (v1.4 仍生效)**:
> - 待写文档: `docs/proposals/20260703-pricing-tier.md` → **可降级为"v1 上线后视情况升档"备忘**
> - 待写文档: `docs/debug-cheatsheet.md`
> - 待写文档: `docs/ai-workflow.md`
> - 待写文档: `docs/templates/handoff.md` 和 `docs/templates/proposal.md`
> - 待写文档: `docs/module-specs/M4-storage.md` (现涵盖 db + cache + queue 三个文件)
>
> **最大设计选择**: 双源均衡 + 模块化 + 交接文档 + 日限流 = 在不升档的前提下,既能跑起来又保持质量。
>
> **次大设计选择**: 待解析队列 (storage-queue) 让"少而精"成为可能 —— 每天选分数最高的 2 条优先处理。
>
> 后续步骤: 1) 写 docs/ai-workflow.md → 2) 项目骨架 → 3) 从 M4-storage(含 queue) 开始流水线生成模块。
