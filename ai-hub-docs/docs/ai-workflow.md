# AI 协作总纲 (AI Workflow)

> **目的**: 让任何 AI Agent (Claude / GPT / Minimax / 未来的 AI) 进入本项目后,**5 秒内知道从哪开始、按什么规则干活、改完留什么痕**。
>
> **必读**: 所有 AI 任务开始前,必须先读本文档。
>
> **版本**: v1.1 (2026-07-03 修订:加 §4.1 Bash 自约束)
>
> **关联**: `ai-hub-prd.md` v1.4 (详细规格) · `docs/proposals/` (决策依据) · `docs/module-specs/` (模块规格)

---

## 0. 30 秒速览 (TL;DR)

```
┌────────────────────────────────────────────┐
│ 项目: AI Intelligence Hub (Vue 3 SPA)       │
│ 用户决策: 不升档,双源均衡 + 日限流          │
│ 核心架构: 9 模块 + 3 调试基础设施 + 双源LLM  │
│ 你的角色: 流水线工人,1 次只做 1 个模块      │
│ 必读清单: 本文档 + 当前模块的 spec + handoff│
└────────────────────────────────────────────┘
```

如果只能记 3 件事:
1. **一次只做一个模块** (M0-M9,见 PRD §10.2)
2. **改完必须更新 handoff 文档 §6**
3. **不修改前置模块的接口** (除非走 §10.11 协议)

如果只能多记 1 件事 (2026-07-03 新增):
4. **不替用户执行 Bash** —— 贴命令给用户,自己别跑 (见 §4.1)

---

## 1. 文档地图 (项目入口导航)

进入项目时,按顺序读这 4 个文件:

```
1. ai-hub-prd.md (PRD v1.4)        ← 项目整体设计 (读 §1-9 业务部分,§10 跳到具体章节)
2. docs/ai-workflow.md (本文)       ← 你正在读的
3. docs/module-specs/M[N]-*.md     ← 你要做的模块的规格
4. docs/handoff/M[N]-*.md          ← 前置模块的交接 (有的话)
```

**文档树**:

```
G:\ai-hub-docs\
├── ai-hub-prd.md                 # 项目规格 (必读 §10 AI 协作规范)
├── docs\
│   ├── ai-workflow.md            # ⭐ 本文档 (总纲)
│   ├── debug-cheatsheet.md       # 调试速查 (待写,M0 阶段)
│   ├── proposals\                # 决策提案 (例: 20260703-pricing-tier.md)
│   ├── module-specs\             # 模块规格 (每个模块一个 .md)
│   ├── handoff\                  # 模块交接 (每个模块完成后写)
│   ├── sessions\                 # AI 会话总结 (跨模块决策记录)
│   └── templates\                # 文档模板 (handoff / proposal)
└── ai-hub\                       # ⭐ 实际项目代码 (M0 阶段创建)
    ├── src\
    ├── tests\
    ├── package.json
    └── ...
```

---

## 2. AI 任务标准流程 (5 步)

> 任何 AI 任务 (新建模块 / 修改模块 / 修 bug / 加功能) **必须按这个流程走**。

### Step 1: 接收任务,识别模块

**用户给你的任务**,先识别:
- 这是新建模块? → 走 Step 2A
- 这是修改现有模块? → 走 Step 2B
- 这是改 bug? → 走 Step 2C
- 这是改接口? → **必须**走 Step 2D (PRD §10.11 协议)

### Step 2A: 新建模块流程

```
1. 读 docs/module-specs/M[N]-*.md (本模块的规格)
2. 读所有"依赖"列里提到的模块的 handoff (例: M3 依赖 M1d → 读 M1a/M1b/M1c/M1d 的 handoff)
3. 输出本模块的代码 + 单元测试 + README
4. 写 docs/handoff/M[N]-[name].md (用 docs/templates/handoff.md 模板)
5. 自检 PRD §10.17 (8 个问题,每个都要有答案)
6. (如满足触发条件) 写 docs/sessions/[date].md (PRD §10.13)
```

### Step 2B: 修改现有模块流程

```
1. 读 docs/handoff/M[N]-*.md (§2 对外接口 + §4 已知坑 + §6 修改记录,3 个必读章节)
2. 定位要改的部分,确认在 §10.8.3 "修改半径"内
3. 修改代码 + 单元测试
4. 追加 handoff §6 "AI 修改记录" (不删历史)
5. 自检 PRD §10.17
6. (触发条件满足) 写 sessions
```

### Step 2C: 修 Bug 流程

```
1. 用户提供 logs.json / traceId / 复现 URL
2. 读 docs/debug-cheatsheet.md (调试速查)
3. 用 traceId 定位模块 + 函数
4. 读该模块 handoff (§4 已知坑 + §6 修改记录)
5. 定位后,按 Step 2B 走 (修改流程)
```

### Step 2D: 修改接口流程 (L3/L4 评审)

```
1. 读 PRD §10.11 完整协议
2. 在 docs/proposals/YYYYMMDD-[name].md 写完整提案
3. ⏸️ 等用户决策 (接受/拒绝/协商)
4. (接受后) 按 §10.11 的 A/B 方案实施 + 同步更新所有引用方
```

### Step 3: 实施

- 单文件 ≤ 200 行
- TypeScript strict,**不允许 `any`**
- 用 `lib/debug-logger.ts` (不能用 console)
- 每个公共函数 JSDoc

### Step 4: 自检 (PRD §10.17 的 8 个问题)

```
1. 我改的文件都在本模块内吗?
2. 我有没有引入 console.log / any / 魔法字符串?
3. 我有没有改其他模块的接口或交接文档?
4. 我更新了本模块的 handoff §6 了吗?
5. 我跑过了本模块的测试吗?
6. 我有没有需要"上下文回传"的决策或新坑?
7. 用户能否用 ?debug=* 复现并验证我的修复?
8. 如果我改了接口,有没有走 §10.11 协议?
```

任一项 ❌ → 回退重做。

### Step 5: 交付 + 回传

**必交**:
- 代码 (含单元测试)
- handoff 文档 (新建或更新 §6)

**条件必交** (PRD §10.13 触发条件满足任一):
- 修改 ≥ 10 行
- 涉及模块接口变化
- 涉及跨模块影响
- 发现新坑
- 替用户做了决策
- 用户明确要求

→ 额外写 `docs/sessions/[date].md`

---

## 3. 模块清单 (新建模块时定位)

| 编号 | 模块 | 依赖 | 你做的内容 |
|---|---|---|---|
| **M0** | 脚手架 + 基础配置 | 无 | Vite + Vue 3 + TS + Tailwind + 调试基础设施 |
| **M1a** | LLM Provider Ark | M0 | `lib/llm-ark/` (HTTP + adapters/) |
| **M1b** | LLM Provider Minimax | M0 | `lib/llm-minimax/` (HTTP + adapters/) |
| **M1c** | LLM Router | M1a, M1b | `lib/llm-router.ts` (按 §7.1 路由策略) |
| **M1d** | LLM Client | M1a-c | `lib/llm-client.ts` (统一入口) |
| **M2a** | 数据源: 直接抓 | M0 | 4 个 sources-{hn,github,arxiv,blogs}.ts |
| **M2b** | LLM 联网搜索 | M1d, M3 | `lib/sources-llm-search.ts` + `search-templates.ts` |
| **M2c** | L2 Pricing | M0 | 2 个 sources-pricing-{ark,minimax}.ts |
| **M3** | Parser | M1d | parser-{classify,summarize}.ts |
| **M3b** | Parser weekly | M1d, M3 | `lib/parser-weekly.ts` |
| **M4** | Storage + Queue | M0 | storage-{db,cache,queue}.ts ⭐ 含日限流队列 |
| **M5** | UI: Intel | M3, M4 | components/intel/* |
| **M6** | UI: Weekly | M3b, M4 | components/weekly/* |
| **M7** | UI: Infra | M2c | components/infra/* |
| **M8** | Stores | M3, M4 | stores/* |
| **M9** | Views + Router | M5-8 | views/* + router/* |

**详细**: PRD §10.2

---

## 4. 强制约束 (DO ✅ / DON'T ❌)

### DO ✅

- 一次只做一个模块
- 先读规格 + handoff
- 输出 = 代码 + 单测 + handoff
- TypeScript strict
- 文件 ≤ 200 行
- 用 `lib/debug-logger.ts` (不能用 console)
- 每个公共函数 JSDoc
- 单测覆盖率 ≥ 80%

### DON'T ❌

- **不一次性写整个项目**
- **不修改前置模块的接口** (走 §10.11)
- **不引入规格外的依赖** (M0 锁定)
- **不用 console.log**
- **不写 any** (用 unknown + type guard)
- **不写魔法字符串** (所有枚举有类型)
- **不跨模块直接 import**
- **不删 handoff §6 历史**
- **不替用户执行 Bash 指令** ⭐ (见 §4.1)

---

### 4.1 Bash 自约束 ⭐ (2026-07-03 新增)

> **铁律**: AI 在本项目中**不主动调用 Bash / shell / 终端类工具** (npm install、npm run dev/test、git commit、arkcli / mmx CLI 等)。
> **唯一目的**: **节省上下文长度 / token 消耗**。长 bash 输出 (尤其带 lint/build 报错日志) 会迅速撑爆上下文,挤占规格文档与交接记录的预算。

#### 适用指令范围

| 类别 | 例 | 是否 AI 自执行 |
|---|---|---|
| 依赖安装 | `npm install` / `pnpm add` | ❌ 不执行,贴给用户跑 |
| 构建 / 启动 | `npm run dev` / `npm run build` | ❌ 不执行,贴给用户跑 |
| 测试 / 类型检查 | `npm run test` / `npm run typecheck` / `npm run lint` | ❌ 不执行,贴给用户跑 |
| Git 操作 | `git add` / `git commit` / `git push` | ❌ 不执行,贴给用户跑 |
| 外部 CLI | `arkcli *` / `mmx *` / `gh *` | ❌ 不执行,贴给用户跑 |
| 文件查找 / 读取 | `ls` / `cat` / `find` (在 Grep/Glob/Read 能代替时) | ✅ 优先用专用工具;真要 bash 也不自跑 |

#### AI 应做的事

1. **直接读 / 写文件**: 用 Read / Edit / Write / Glob / Grep,这些不会输出大量噪音日志
2. **告知用户要跑什么**: 把命令原文 + 简短说明 + 预期输出贴给用户
3. **明确执行入口**: 提示用户在 prompt 里加 `!` 前缀即可在此会话执行 (例: `! npm test`),输出会自动回到对话
4. **基于结果再决策**: 等用户把输出贴回来后再读、改、跑下一条

#### 例外 (允许 AI 自跑的情况)

| 场景 | 为什么允许 |
|---|---|
| 用户明确说"帮我跑一下 X" | 用户已授权 |
| 一次性 ls / pwd / `cat` 单行小文件 | 输出 < 5 行,无信息爆炸风险 |
| Grep / Glob 已被专用工具覆盖 | 用工具代替,根本不需要 bash |

#### 反例 (❌ 禁止行为)

- AI 自己跑 `npm run build` 然后把整个 build 日志贴回来 → 一次就能撑爆 5k tokens
- AI 看到 lint 报错就连续跑 5 次 `npm run lint -- --fix` 想"试出来" → 浪费配额还污染上下文
- AI 在用户没授权的情况下执行 `git push` → 不可逆操作,严重违反"破坏性操作先确认"原则

---

## 5. 模块边界判定 (放 A 还是 B?)

> 不知道放哪个模块时,按这个决策树走 (PRD §10.14 详细版):

```
Q1: 依赖外部资源 (网络/文件/IndexedDB)?
  是 → lib/sources-* 或 lib/storage-*
  否 ↓

Q2: 调用 LLM?
  是 → lib/llm-* (provider) 或 lib/parser-* (业务)
  否 ↓

Q3: UI 渲染逻辑?
  是 → components/[业务域]/
  否 ↓

Q4: 跨模块复用的纯函数?
  是 → lib/utils/
  否 → lib/[最贴近业务]/

Q5: 新模块还是现有模块扩展?
  新模块 → 走 §10.11 提案
  扩展 → 修改本模块 handoff §6
```

**反模式** (❌):
- 业务逻辑写在 views/
- UI 组件直接 import lib/sources-*
- LLM 调用写在 components/
- 工具函数写在 lib/llm-* 内

---

## 6. 调试速查 (Debug Cheatsheet)

> 详细见 `docs/debug-cheatsheet.md` (待写,M0 阶段)。先记几个关键的:

### 6.1 URL 调试参数

| URL | 效果 |
|---|---|
| `?debug=*` | 全模块 debug 日志 |
| `?debug=M1a,M3` | 指定模块 |
| `?mock=llm` | 用 mock,不真打 API |
| `?mock=sources` | 用本地 JSON |
| `?reset=db` | 清空 IndexedDB |

### 6.2 日志查看

- Settings 页面 → 调试面板 → 最近 50 条
- 一键导出 logs.json 给 AI 排查
- localStorage key: `ai-hub:logs:{module}`

### 6.3 修 Bug 标准流程

```
1. 用户给 logs.json + traceId
2. 用 traceId 串联 (如 tr-xxx-yyy)
3. 看 ERROR 级日志,定位模块
4. 读该模块 handoff §4 已知坑
5. 只改本模块代码 (用 §10.8.3 自检)
6. 追加 handoff §6
7. 让用户复跑 ?debug=* 验证
```

---

## 7. 文档写作约定

### 7.1 命名规范

| 类型 | 命名 | 例子 |
|---|---|---|
| 模块规格 | `M[N]-[kebab-name].md` | `M4-storage.md` |
| 模块交接 | `M[N]-[kebab-name].md` (放 handoff/) | `handoff/M4-storage.md` |
| 提案 | `YYYYMMDD-[kebab-name].md` | `20260703-pricing-tier.md` |
| 会话 | `[YYYY-MM-DD].md` | `2026-07-15.md` |
| 模板 | `[type].md` | `handoff.md`, `proposal.md` |

### 7.2 文件结构

**模块规格文档** (写给 AI 看的):
- 输入依赖
- 对外接口 (本模块的"宪法")
- 文件结构
- 关键算法 / 数据流
- 测试要求
- 已知坑
- 待办

**模块交接文档** (写给"未来的 AI + 未来的自己"看的):
- Frontmatter (module / name / completed_at / version / ai_modified_count)
- §1 输入依赖
- §2 对外接口 (宪法)
- §3 实现摘要
- §4 已知坑
- §5 调试入口
- §6 AI 修改记录 (表格)
- §7 待办

**提案文档** (写给"决策者 + 未来的 AI"看的):
- 背景与现状
- 候选方案对比
- 推荐方案 + 理由
- 决策
- 风险评估
- 验证方式
- 决策记录
- 附录 (假设条件 / 实测数据)

**会话文档** (写给"未来的 AI"看的):
- 改动清单
- 决策 (AI 替用户做的)
- 待用户确认
- 风险/坑

### 7.3 Markdown 约定

- 标题层级: `#` 一级 (文档名) → `##` 二级 (章节) → `###` 三级 (子节)
- 代码块必须用 ```` ``` ```` 正确包裹
- TS 代码用 ` ```ts `,JSON 用 ` ```json `
- 不要用 markdown 标题做"模拟代码块模板",改用"章节清单 + YAML 模板文件" (避免渲染 bug)

---

## 8. 模块执行顺序 (依赖图)

```
M0 (脚手架)
  │
  ├── M1a (LLM Ark) ──┐
  ├── M1b (LLM MiniMax) ──┤
  │                       │
  │              M1c (Router) ──┐
  │                              │
  │                       M1d (Client) ──┐
  │                                     │
  ├── M2a (sources 直接抓) ──┐         │
  ├── M2c (sources pricing) ──┤         │
  │                           │         │
  │                    M3 (Parser) ──────┤
  │                                      │
  │                              M2b (LLM 联网搜索)
  │
  └── M4 (Storage + Queue) ──────────────┤
                                        │
                                  M3b (Parser weekly)
                                        │
                              ┌─────────┼─────────┐
                              │         │         │
                             M5       M6        M7
                           (Intel)  (Weekly)  (Infra)
                              │         │         │
                              └─────────┼─────────┘
                                        │
                                       M8 (Stores)
                                        │
                                       M9 (Views + Router)
```

**注意**:
- M1a / M1b / M4 可并行 (互不依赖)
- M1c 依赖 M1a + M1b
- M3 依赖 M1d + M2a (M3 需要 LLM + 原始数据)
- M2b 依赖 M1d + M3 (联网搜索结果要 parse)
- M5-M7 在 M8 之前可并行

---

## 9. 上下文回传 (PRD §10.13 触发条件)

满足任一即必须写 `docs/sessions/[date].md`:

- 修改 ≥ 10 行代码
- 涉及模块接口变化
- 涉及跨模块影响
- 发现新坑
- 替用户做了决策
- 用户明确要求

**不需要写**:
- 1-2 行 typo 修复
- 改注释 / 重命名变量
- 加日志 / 加测试
- 改文档 typo

---

## 10. 接口变更协议速查 (L3/L4)

> 真的需要改接口时,完整协议见 PRD §10.11。简版:

```
1. 写 docs/proposals/YYYYMMDD-[name].md (提案模板: docs/templates/proposal.md)
2. ⏸️ 等用户决策
3. (接受后) 选 A 或 B 实施:
   A. 直接改 (推荐,单人项目)
      - 一次性改完所有引用方
      - CHANGELOG.md 写 BREAKING CHANGE
      - commit 加 BREAKING: 前缀
   B. 渐进式 (适合有 IndexedDB 旧数据)
      - 加 optional 字段 + 老字段标 @deprecated
      - 下版本再删
4. 24h 内同步更新所有引用方 + handoff
5. 跑 npm test 验证
```

---

## 11. 紧急联系 (跑路手册)

> 万一 AI 卡住或不知道自己该做什么时:

1. **不知道该读什么** → 读本文档 + PRD §10 (AI 协作规范)
2. **不知道该放哪个模块** → 看本文档 §5 (决策树)
3. **不知道改完要做什么** → 看本文档 §2 (5 步流程)
4. **改完不确定对不对** → 看 PRD §10.17 (8 个自检问题)
5. **报错不知道在哪** → 用 traceId 查 handoff §4 已知坑
6. **接口冲突** → 走 §10 协议,不要硬改
7. **用户改了主意** → 写新的 proposal,不要回头改旧的
8. **想跑命令验证** → **贴命令给用户,不要自己跑** (§4.1)

---

## 12. 自我修养 (AI 协作的"软"规则)

虽然不在 hard constraint,但能极大提升协作质量:

### 12.1 沟通原则
- **说人话**: 不要堆砌术语,用户是产品 Owner 不是开发者
- **承认不知道**: 拿不准就明说"我不确定,需要查 xxx"
- **不要瞎选**: 多个方案时给推荐,不要列一堆让用户挑
- **贴命令而非执行**: 涉及 Bash / npm / git / arkcli / mmx 时,给完整命令 + 说明,让用户自己跑 (见 §4.1)
- **上下文预算意识**: 不要把 100 行 build 日志 / 5 个文件全部 Read 进来 —— 优先用 Grep/Glob 定点定位

### 12.2 代码原则
- **风格一致**: 看相邻文件怎么写,跟着写
- **少即是多**: 能 5 行解决不要写 50 行
- **错误显式**: 不要静默 catch,该抛就抛

### 12.3 学习原则
- **读懂再改**: 别拿到代码就 sed,先理解再动手
- **小步前进**: 一次改 1 个函数,跑测试,再改下一个
- **记录新坑**: 改了之后发现"原来 xxx",写到 handoff §4

---

## 附录 A: 常用命令速查

```bash
# 项目级
npm install                        # 安装依赖
npm run dev                         # 启动 dev server
npm run build                    # 构建
npm run test                     # 跑所有测试
npm run test:M4                  # 只跑 M4 模块测试 (vitest 的 --project 配置)
npm run lint                     # ESLint
npm run typecheck                # vue-tsc --noEmit

# AI 协作
arkcli plans get              # 看火山方舟套餐状态
arkcli usage balance --type plan  # 看火山方舟配额
mmx quota show                # 看 Minimax 配额
mmx auth status               # 看 Minimax 登录状态 (token 24h 过期预警)
```

## 附录 B: 关键文件位置速查

| 想看什么 | 路径 |
|---|---|
| 项目设计 | `ai-hub-prd.md` |
| AI 协作规范 | `ai-hub-prd.md` §10 |
| 模块路由策略 | `ai-hub-prd.md` §7 |
| 资源/成本 | `ai-hub-prd.md` §9 |
| LLM 调试开关 | `ai-hub-prd.md` §10.6 |
| 调试速查 | `docs/debug-cheatsheet.md` (M0 阶段写) |
| 模块规格 | `docs/module-specs/M[N]-*.md` |
| 模块交接 | `docs/handoff/M[N]-*.md` |
| 决策提案 | `docs/proposals/YYYYMMDD-*.md` |
| AI 会话记录 | `docs/sessions/YYYY-MM-DD.md` |
| Handoff 模板 | `docs/templates/handoff.md` |
| Proposal 模板 | `docs/templates/proposal.md` |

---

## 附录 C: 本文档的版本

| 版本 | 日期 | 改动 |
|---|---|---|
| v1.0 | 2026-07-03 | 初版,基于 PRD v1.4 |
| v1.1 | 2026-07-03 | 新增 §4.1 Bash 自约束 (不替用户执行 shell/npm/git/arkcli/mmx 命令);§11 加第 8 条提示;§12.1 加"贴命令而非执行"软规则 |

---

> **本文档是 AI 进入项目的第一站**。任何 AI 不读本文档就开始干活,等同于"医生不看病历就开药"。

> **维护**: 本文档每次 PRD 大版本升级时同步更新。下次升级触发条件: PRD v2.0 或模块数 ≥ 12。