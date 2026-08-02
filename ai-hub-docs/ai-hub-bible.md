# AI Intelligence Hub — 产品圣经 (Product Bible)

> 项目代号: **AI Intelligence Hub** (简称 `ai-hub`)
> 文档版本: **v1.3** (2026-08-02 修订)
> 编制: Claude Opus 4.8
> 适用阶段: v1 → v3
> 关系: 本文档是 `ai-hub-prd.md` 的 **第 0 章 (产品章)** 补充,**不修改、不替换、不废弃** PRD 中已冻结的工程章 (L1–L16);所有工程实现继续以 PRD §6/§10 为宪法,所有模块 (M0–M9) 继续按 `docs/module-specs/` 执行。
>
> **v1.2 → v1.3 修订 (2026-08-02, 用户拍板 v1 免费开源)**:
> 1. **K.12 翻转**: 「永远不公开源码, 商业化为唯一路线」→ **v1 免费开源 + 赞赏码**; v2 再评估商业化
> 2. 代码侧同步: AboutView 定位改「免费开源」+ 赞赏码区块 (`public/reward.jpg`); LICENSE 段移除
> 3. 决策沉淀: `docs/sessions/2026-08-02.md` (v1.1.41)
>
> **v1.1 → v1.2 决策拍板 (2026-07-03, 13/13 接受)**:
> 1. **§K 决策清单** 全部 13 条标 [x] 接受 (K.1:7 + K.2:3 + K.3:3)
> 2. **K.6 推迟**: Future Watch 从 v1.5 → **v2 启动** (§I.3 路线图 v1.5 段删除, §O 头部加 v2 启动标记)
> 3. **K.11 推翻**: PRD §1.3「v1 不做账号」v2 引入账号系统 (走 §10.15 全局评审)
> 4. **K.13 推迟**: 企业版 B2B v3 路线图中移除 (暂时不做)
> 5. 完整决策沉淀: `docs/proposals/20260703-bible-v11-decisions.md`
>
> **v1.0 → v1.1 战略层升级 (用户 review 驱动)**:
> 1. **§A 三层结构** → **四问结构**(今天 / 关注 / 行动 / 未来)
> 2. 新增 **§B.4 Habit Loop** —— 用户为什么明天还回来
> 3. 新增 **§N Competitive Positioning** —— ChatGPT / Perplexity / X 为什么不能替代
> 4. **§H Opportunity Center** 升级为 **Opportunity Intelligence** —— 从「机会列表」升级为「机会判断」
> 5. 新增 **§O Future Watch** —— 6/12 个月趋势预判
> 6. 新增 **§P Personal Intelligence** —— 重新定义护城河
> 7. **§I 护城河路线图** 重写,Personal Intelligence 升为终极护城河,知识图谱降为过渡资产
>
> **v1.1 → v1.2 战略层修补 (2026-07-03, 13/13 决策拍板)**:
> 1. **§A.1 四问结构** 加 K.5 拍板引用 (Q1/Q2/Q3/Q4 四问接受)
> 2. **§I.3 路线图** 删 v1.5 段 (K.6 推迟) + 在 v2 段顶部加 K.6 注释
> 3. **§O Future Watch** 头部加 "v2 启动" 标记 (K.6 推迟)
> 4. **§M 版本日志** 升 v1.2 + 记录本次 5 项修订
> 5. **§L 索引表** 标注 K.11 推翻 PRD §1.3 (v2 引入账号系统)
> 6. **本次 5 项改动 0 个改动** 进入 §K 决策清单 (13/13 已拍板, 拍板本身在 proposal 沉淀)
>
> **核心定位**: PRD 写的是「怎么造」,这份圣经写的是「为什么用户会每天打开、为什么有人愿意付费、为什么别人抄不走」。

---

## 0. 写在最前面: 为什么需要这份圣经

PRD v1.5 已经把工程设计做到了 9.5/10 的水准 —— 模块化、双源路由、日限流、Mock、Debug、交接协议都齐了,接近中大型项目规格。

但 PRD 几乎全部是**工程师视角**:
- 目录是「采集 → 解析 → 评分 → 展示」
- 第一章就是「背景与目标」
- 没有「为什么用户要每天打开」
- 没有「用户是谁」
- 没有「为什么有人愿意为这个付费」

这份圣经是 PRD 缺失的**产品章**,专门回答 4 个问题:

```
1. 用户为什么打开 AI Hub?
2. 用户打开 AI Hub 之后,获得什么?
3. 哪些东西用户愿意付费?
4. 这个产品的护城河到底在哪里?
```

**它和 PRD 的边界**(铁律):

| 维度 | PRD (工程宪法) | 圣经 (产品宪法) |
|---|---|---|
| 关注点 | 怎么造 | 为什么造、谁会用 |
| 章节 | §1–§16 (技术架构、模块、协议) | §0 + §A–§H (用户、价值、决策、护城河) |
| 改动流程 | 走 §10.11 协议 | 走产品决策流程 (用户 review) |
| 谁改 | AI 协作严格按规 | 产品负责人 (用户) 拍板 |
| 影响 | 直接修改代码/模块 | 修改需求、新增模块、调整 IA |

**架构影响原则**: 本圣经提出的一切产品改动,必须可映射到 PRD 现有的 M0–M9 模块体系,**不允许引入新的全局类型、新的工程依赖、新的目录结构**。M0 已完成,所有 M1–M9 已在 handoff 流程中;产品迭代只能:
- 扩展现有模块的接口(在 `proposals/` 提案)
- 复用现有 lib/* 的能力
- 调整 IA/前端展示(在 M5–M7 + M9 范围)
- 调整数据流(在 M3 parser 范围)

---

## 目录 (圣经部分)

- [A. 一句话产品定位](#a-一句话产品定位)
- [B. 用户价值: 为什么每天打开](#b-用户价值-为什么每天打开)
- [C. 用户画像 (Persona)](#c-用户画像-persona)
- [D. 商业化逻辑: 为什么订阅](#d-商业化逻辑-为什么订阅)
- [E. 决策情报 (Decision Intelligence)](#e-决策情报-decision-intelligence)
- [F. 情报生命周期 (Intel Lifecycle)](#f-情报生命周期-intel-lifecycle)
- [G. 前台四层 × 后台 L0–L4 映射](#g-前台四层--后台-l0l4-映射)
- [H. Opportunity Intelligence (机会情报,v1.1 战略层升级)](#h-opportunity-intelligence-机会情报v11-战略层升级)
- [I. 护城河与演进路线 (v1 → v3, v1.1 重写)](#i-护城河与演进路线-v1--v3-v11-重写)
- [J. 圣经 → 工程落地的对接规则](#j-圣经--工程落地的对接规则)
- [K. 待用户拍板的决策清单](#k-待用户拍板的决策清单)
- [N. Competitive Positioning (竞争定位,v1.1 战略层核心)](#n-competitive-positioning-竞争定位v11-战略层核心) ⭐ v1.1 新增
- [O. Future Watch (未来观察,v1.1 战略层核心)](#o-future-watch-未来观察v11-战略层核心) ⭐ v1.1 新增
- [P. Personal Intelligence (个人化情报,v1.1 战略层终极护城河)](#p-personal-intelligence-个人化情报v11-战略层终极护城河) ⭐ v1.1 新增

---

## A. 一句话产品定位

> **AI 认知更新系统** (Cognitive OS for AI)
>
> 不是「AI 助手」、不是「AI 搜索」、不是「AI 资讯」——
> 而是**帮你理解 AI 正在发生什么变化、哪些变化重要、该关注什么、该做什么、该提前布局什么**。

### A.1 产品回答的「四问」结构 (v1.1 升级)

v1.0 提出「三层」(看到 / 判断 / 行动),v1.1 升级为「四问」—— **把「未来」单独成轴**:

```
Q1. 今天发生了什么?    →    Daily       (信息: 发生了什么)
Q2. 我应该关注什么?    →    Radar       (过滤: 什么对我重要)
Q3. 我现在该做什么?    →    Decision    (行动: 今天能做什么)
Q4. 我未来该布局什么?  →    Future Watch (预判: 6/12 个月走向)
```

**为什么加 Q4**: v1.0 的三层止步于「现在」,但用户真正依赖一个产品的关键时刻是「**我比你更早知道未来**」。当 AI Hub 能告诉用户「未来 6 个月你应该布局 Agent 工程化」,且事后被验证,信任链就建立了 —— 这才是 v3 的「Personal Intelligence」(§P)的起点。

**四问的依赖关系**(信息层 → 行动层 → 时间层):

```
        ┌─ 短期: Q1 知道 ──┐
用户层: ─┼─ 中期: Q2 关注 ──┤── 时间维度 (Q1/Q2 是「现在」)
        └─ 行动: Q3 决策 ──┘

        ┌─ 长期: Q4 未来 ──┐── 时间维度 (Q4 是「未来」,独立轴)
```

**v1.2 拍板引用** ([K.5a](#k-待用户拍板的决策清单) 接受四问结构):
- Q1/Q2/Q3 在 v1 实施 ([M5](#g-前台四层--后台-l0l4-映射) Daily Brief / [M7](#h-opportunity-intelligence-机会情报v11-战略层升级) Opportunity)
- Q4 Future Watch 推迟到 v2 ([K.6](#k1-v11-启动前-建议-1-周内决定--v12-已拍板)), 详见 §O 头部 v2 启动标记

### A.2 一句话产品定义的三层结构 (保留 v1.0)

(下面是 v1.0 已有的三层,作为「信息层」的内部展开,与 §A.1 的「四问」正交。)

```
[最外层]  看到什么    →    Daily Brief (发生了什么)
[中间层]  判断什么    →    Radar + Decision (哪些重要、意味着什么)
[最里层]  行动什么    →    Opportunity + Timeline (现在该做什么、未来会怎样)
```

**这一句话决定了整个产品的所有后续决策**:
- 它**不是新闻客户端** —— 新闻只解决「看到什么」
- 它**不是搜索引擎** —— 搜索只解决「找什么」
- 它**不是 RSS 聚合** —— 聚合只解决「多来源」
- 它是**判断 + 决策 + 预判** —— 这才有付费价值

### A.3 这个定位排除了什么

| 排除项 | 理由 |
|---|---|
| 不做泛资讯流 | 与「今日头条」类 App 重叠,无差异化 |
| 不做时间线新闻堆叠 | 信息焦虑,反人性 |
| 不做无结构 RSS 聚合 | Hacker News / RSS Reader 已经饱和 |
| 不做娱乐化内容 | 目标用户是生产者,不是消费者 |
| 不做社交 / 评论 | 1 人项目不维护社区 |
| 不做新闻原文转载 | 不做内容农场,只做加工与判断 |

### A.3 这个定位保留了 PRD 中的所有工程决策

**重要**: 这份圣经**不要求**重写 PRD §6 技术架构、§7 双供应商、§8 双路径采集、§9 成本方案、§10 AI 协作规范 —— 那些已经验证过且 M0 已完成。圣经的引入是**叠加在工程层之上的产品层**,让工程产出能转化为用户价值。

---

## B. 用户价值: 为什么每天打开

### B.1 打开 AI Hub, 用户**立刻**得到什么

PRD §2 写到「帮你理解 AI 正在发生什么变化」,但太抽象。用户每天打开 AI Hub,**30 秒内**能看到的「今天值得知道的事」,必须长这样 (v1.2 Daily Pick Top 1 改造):

```
┌──────────────────────────────────────────────────┐
│  ⭐ 2026-07-10  ·  Today's Pick                   │
├──────────────────────────────────────────────────┤
│                                                  │
│  ★★★★★  Claude 5.0 正式发布                       │
│  ├─ 影响: 模型能力                              │
│  ├─ 建议: 未来 Agent 项目可升级                  │
│  └─ 依据: SWE-bench 78% + 1M context             │
│                                                  │
│  [原文]  [详情]                                  │
│                                                  │
└──────────────────────────────────────────────────┘
```

**v1.2 改动说明**:
- v1.1 Daily Brief Top 10 → v1.2 Today's Pick **Top 1 of the day**
- 5 张卡片减为 1 张卡片 (Bible §B.4 大改)
- 1 条决策卡 + 原文/详情 = 5 分钟看完, 5 秒做决策
- **降级路径**: 当 Top 1 score < 6 时, 卡片顶部加灰色"低优先级 · 今日最高分 X.X"徽章, 永远显示 (避免"今天没东西"的空状态)
- 详见 §B.4 v1.2 注释 + M5/M8 handoff

**这个界面和 PRD 原版 Info Brief 的关键差异**:

| 维度 | PRD 原版 | 圣经 v1.2 | 圣经 v1.1 |
|---|---|---|---|
| 形式 | 「摘要 + L0–L4 分类 + score」 | **影响 + 建议 + 依据** | **影响 + 建议 + 依据** |
| 决策导向 | ❌ 用户自己判断重要不重要 | ✅ AI 直接给「建议行动」 | ✅ AI 直接给「建议行动」 |
| 可执行性 | 看完了事 | 用户可以**马上做一件事** | 用户可以**马上做一件事** |
| 价值密度 | 10 条新闻 | **1 条决策** (Top 1) | 10 条**决策** |

### B.2 用户价值的四个支柱 (4 Pillars)

围绕「为什么每天打开」,AI Hub 必须**同时满足 4 个**价值,缺一个都会失去日活:

| 支柱 | 含义 | 失败症状 (产品经理自检) |
|---|---|---|
| **P1. 知道发生了什么** (Awareness) | 看到重大模型/产品/价格变化 | 用户第二天说「这个我不知道」 |
| **P2. 判断什么重要** (Decision) | 知道哪些事对**自己**重要 | 用户说「这些都是新闻啊」 |
| **P3. 决定该做什么** (Action) | 给出**具体的下一步** | 用户看完没有行动 |
| **P4. 不重复打扰** (Calm) | **一天 1 条** (v1.2 改), 质量远高于数量 | 用户开始「明天再开」 |

**v1.2 改动说明**: 「日限 10 条」→「**日限 1 条 Top Pick**」。5 分钟认知仪式从「扫 10 条」变成「想清楚 1 条」, 更符合 P4 (Calm) 定位。10 条/天 5 分钟看完 → 1 条/天 5 分钟看完 + 决策 + Opportunity 链接 → 用户认知负担降到最低。**1 条/天是产品决策,不是工程约束** —— v2 配额缓解 (`proposals/20260710-quota-mitigation.md` 待写) 之前, 用户接受 32 条/轮触发火山方舟 10x 超配额上限风险。

### B.3 反价值 (Anti-Value): 哪些**不要**做

写完正面价值,更要明确反价值:

| 反价值 | 为什么不要 | 对应反例 |
|---|---|---|
| 信息量越大越好 | 反而制造焦虑,违反 P4 | 「今天 50 条 AI 新闻」类聚合站 |
| 来源越多越好 | 重复信息稀释信号 | 50 个 RSS 源同时显示 |
| 越快越好 | 反而失去判断空间 | 「实时 AI 推送」类工具 |
| 越详细越好 | 决策疲劳 | 每条 3000 字深度分析 |
| 评论越多越好 | 1 人项目维护不起,质量参差 | Hacker News 式评论 |

**反价值也是定位的一部分**: 不做这些事,本身就是 AI Hub 的产品价值。

### B.4 Habit Loop: 用户为什么明天还回来 (v1.1 战略层核心, v1.2 改 Daily Pick)

P1–P4 回答了「用户**打开**时得到什么」,但**没有回答「用户为什么**明天还回来**」**。

单纯靠「有 10 条新资讯」是无法形成日活的 —— Hacker News、Twitter、RSS Reader 都有「10 条新东西」,为什么用户要回到 AI Hub?

**答案: AI Hub 是一个「每天 5 分钟的认知仪式」(Daily Cognitive Ritual)。**

> **v1.2 修订 (2026-07-10)**: "Daily Brief Top 10" → **"Today's Pick Top 1 of the day"**。
> 根因: v1.0 现状是 4 数据源每轮每源最多 30 条,但 M8 store 每次 fetch 只消费 1 条入队分类 (避免单次阻塞 + 配额限制),导致 HN/arXiv/blogs 入队但不被消费,FIFO 顺序下用户看到的第一条往往只是 GitHub。v1.2 改造: 1) 每源每轮 5-8 条 + AI 全部打分 (M2a); 2) 显示**今日得分最高 1 条** (M5/M8); 3) 分数 ≥ 6 高亮显示,< 6 降级显示并加灰色徽章 (D3 决策)。产品层意义: 从"扫一遍"变成"看 1 条想清楚",更符合 P4 (Calm) 定位。

#### B.4.1 完整的 Daily Loop (用户的一天)

```
08:30  起床后, 通勤路上 (5 分钟)
  │
  ├─ 触发 (Trigger): 推送提醒 / 习惯时间到
  │
  ├─ 动作 (Action): 打开 AI Hub
  │
  ├─ 完成 (Completion): 看完 Today's Pick Top 1
  │
  ├─ 奖励 (Reward):
  │   ├─ Variable Reward ① 「今天有 1 条 ★★★★★ 决策」
  │   ├─ Variable Reward ② 「我看到 1 个 Opportunity 截止 3 天内」
  │   └─ 投资 (Investment): 收藏 2-3 条决策卡, 标记我的关注领域
  │
  └─ 21:00  晚上 (2 分钟)
      │
      └─ 回访 (Return): 「我的 Opportunity 截止时间没变?」「今天 Daily 更新了哪几条?」
```

#### B.4.2 习惯触发机制设计 (Variable Reward)

Nir Eyal Hook Model 改造版,适应 AI Hub:

| Hook 元素 | AI Hub 实现 | 为什么有效 |
|---|---|---|
| **外部触发 (External)** | 浏览器 push (v2) / 用户主动收藏后 24h 通知 | 早期拉新用 |
| **内部触发 (Internal)** | 「今天会不会有 Claude 5.0 级别的新闻?」「我的 Opportunity 过期了吗?」 | 形成「错过焦虑」(FOMO) |
| **动作 (Action)** | 5 分钟内看完 Top 1 + 决策卡 (v1.2 改) | **必须 5 分钟内**,超时就成负担 |
| **可变奖励 (Variable Reward)** | 不是每天都有 ★★★★★ 决策;不是每天都有新 Opportunity | 赌博机原理,稀缺才有期待 |
| **投资 (Investment)** | 收藏 / 标记关注 / 提交 feedback / 设置 Persona | 投入越多,沉没成本越大,越难离开 |

#### B.4.3 「5 分钟仪式」是产品约束,不是 bug

**5 分钟内必须完成** —— 这是产品定位的硬约束,不是体验优化:

- 超出 5 分钟 → 用户认为「信息量太大」,违反 P4 (Calm)
- 不足 5 分钟 → 用户认为「没价值」,违反 P1 (Awareness)
- **5 分钟是 Sweet Spot**: 既能让用户有「看完的成就感」,又不会形成负担

**配套约束 (v1.2 改)**:
- **Today's Pick 硬上限 1 条** (v1.2 改; v1.1 是 10 条) — 1 条 + 决策卡 + Opportunity 链接 = 5 分钟看完
- 每条 Decision Card **3 个 action_items** (圣经 §E.4 已有) — 5 秒能扫完
- Top 1 **永远显示** (即使 score < 6 也降级显示, 加灰色"低优先级"徽章提示用户) — 不滚动用户也能看到,产品价值: 永远有"今天的信息基线",不出现"今天没东西"
- **不引入「无限滚动」** — 看完即止,明天的明天再说
- v1.1.0 副作用: 每轮 4 源 × 8 条 × AI 全部打分 = 32 次 classify,触发火山方舟配额 200k/月 ≈ 10x 超 20k 配额上限 — 用户已接受, v2 走配额缓解 (`proposals/20260710-quota-mitigation.md` 待写)

#### B.4.4 晚上回访的设计意图 (双接触点)

**为什么需要晚上再回来一次?**

不是「刷信息焦虑」,而是「**确认自己今天没错过重要机会**」:

```
早上:  收集 (collect)
  └─ 看完 Daily, 形成今天的「信息基线」

晚上:  确认 (verify)
  └─ 检查 Opportunity 截止时间 / 自己的关注领域有没有新更新
```

**回访率指标 (v1 关键)**:
- DAU/MAU ≥ 25% (健康日活产品)
- 早上 + 晚上双接触 ≥ 30% 的用户
- **Opportunity 截止前 3 天回访率** ≥ 50% (这一项是最强粘性指标)

#### B.4.5 Habit Loop 与产品功能的对接

| Loop 阶段 | 触发的产品功能 | 实施位置 |
|---|---|---|
| 触发 (外部) | 浏览器 push (v2) | M12 提案 |
| 触发 (内部) | Opportunity 倒计时 / 关注领域新更新 | M7 扩展 |
| 动作 | Today's Pick 5 分钟看完 (v1.2 改) | M5 已有 |
| 可变奖励 | 决策卡 ★ / Opportunity 出现 | M5 + M7 |
| 投资 | 收藏 / 标记关注 / Persona 反馈 | M8 stores |
| 回访 | Opportunity 倒计时 / 关注领域 ticker | M5 / M7 扩展 |

**关键**: 收藏、关注、Persona 反馈都是「**用户主动告诉 AI Hub 自己是谁**」的动作 —— 这是 §P 「Personal Intelligence」的冷启动数据。没有这个 Loop, Personal Intelligence 永远起不来。

---

## C. 用户画像 (Persona)

> PRD 完全缺失这一章。**Persona 不是 PRD 的附录,而是 PRD 的前置条件** —— 没有 persona,功能列表是拍脑袋。

AI Hub 服务的目标用户,**不是泛 AI 关注者**,而是**在 AI 浪潮里需要做具体决策的人**。三类核心 persona:

### C.1 Persona 1: AI 独立开发者 (Solo Dev)

```
画像:
  - 全栈 / 后端工程师,有 1-5 年经验
  - 业余或全职在做 AI side project / 小创业项目
  - 关心: Claude / OpenAI / GitHub / MCP / Agent
  - 时间: 每天 1-2 小时开发, 早晚各 30 分钟浏览信息

每天的痛点:
  - 模型 API 太多, 不知道选哪个
  - 突然某天某个模型降价 / 升级, 不知道要不要换
  - 写完一段 prompt 才发现又出了个新方法
  - 想用 MCP 但不知道生态成熟度

AI Hub 提供的价值:
  - 「Claude 5.0 发布 + 建议: 升级你的 Agent 项目」
  - 「OpenAI o3-pro 降价 40% + 建议: 重新算 unit economics」
  - 「MCP 生态新增 12 个 server + 建议: 评估是否接入」

他每天打开 AI Hub 的触发时刻:
  - 早上开工前 (5 分钟扫一眼 Daily)
  - 遇到技术选型决策时 (查 Radar / Decision)
  - 周末 (看 Weekly Insight + Timeline)
```

### C.2 Persona 2: AI 创业者 (Founder)

```
画像:
  - 已经在做 AI 产品 / 刚启动 AI 项目
  - 关心: 融资、模型、激励政策、市场机会
  - 时间: 信息密度要求高, 没空看长文

每天的痛点:
  - 错过大厂 Credits 计划 (Google / AWS / Azure 经常出)
  - 不知道哪个 hackathon 值得参加
  - 模型 / API 价格变化没及时跟进
  - 竞争产品发布没第一时间知道

AI Hub 提供的价值:
  - Opportunity Center 推 Credits / 比赛 / 招聘
  - 「Google 推出 $10,000 Credits」直接告诉他「现在申请, 截止 8/31, 预计省 $3000」
  - 「Anthropic 发布新模型 → 评估对你的影响」

他每天打开 AI Hub 的触发时刻:
  - 早上 (扫 Daily + Opportunity)
  - 决策点 (「我要不要换模型 / 接入新 API」)
  - 寻找资源时 (「有什么激励政策 / 比赛 / 招聘」)
```

### C.3 Persona 3: AI 产品经理 / 战略 (PM / Strategy)

```
画像:
  - 在中大厂 / 投资机构 / 战略部门
  - 关心: 趋势、竞品、行业动态
  - 时间: 每周 1-2 小时深度浏览, 平时 5-10 分钟扫

每天的痛点:
  - 行业信息噪声大, 难形成判断
  - 竞品动态零散
  - 周报 / 月报不知道写什么
  - 上级问「你怎么看 XXX」时需要快速答案

AI Hub 提供的价值:
  - Weekly Insight 直接给趋势结论
  - Timeline 看到某件事 6 个月的演化
  - Research 深度分析单条主题
  - 「Claude 5.0 → 推理能力新上限 → 影响所有 agentic coding 产品」

他每天打开 AI Hub 的触发时刻:
  - 周一早上 (看 Weekly Insight)
  - 写周报 / 月报 (引用 Timeline)
  - 准备会议 / 汇报 (查 Research)
  - 偶尔扫一下 Daily
```

### C.4 共同的「人话化」总结

3 类 persona **有交集**: 都关心「**AI 在变什么 + 我该做什么**」。

**这是 AI Hub 的真正目标用户群**:
- ❌ 不是「对 AI 好奇的人」 —— 那群人看新闻就够了
- ❌ 不是「AI 学者 / 研究员」 —— 他们直接看 arXiv
- ❌ 不是「AI 投资者」 —— 他们有 Wind / 内部研报
- ✅ 而是**「在 AI 浪潮里做具体决策的人」** —— 这是付费意愿最高、留存最强、传播最准的群体

### C.5 Persona → 功能映射 (从 Persona 长出功能,不是反过来)

这是关键 —— **功能从 Persona 长出来,而不是从「工程师觉得好玩」长出来**。

| 功能 | 服务的 Persona | 必须满足的理由 |
|---|---|---|
| Daily Brief | 全员 (3 类) | 满足 P1 「知道发生什么」 |
| Radar (重要性雷达) | Solo Dev / PM | 满足 P2 「判断什么重要」 |
| Decision Card (决策卡) | Solo Dev / Founder | 满足 P3 「决定该做什么」 |
| Opportunity Center | Founder 为主 | 付费意愿最强 (C.2 痛点) |
| Weekly Insight | PM / Founder | 周报 / 战略输出 |
| Timeline | PM | 趋势复盘 |
| Research | PM | 深度分析 |
| Infra Watch (L2) | Solo Dev / Founder | 成本决策 |

**未来加任何功能,先问**: 它服务于哪个 Persona? 满足 P1/P2/P3/P4 哪个? 如果答不上来,就不做。

---

## D. 商业化逻辑: 为什么订阅

> PRD §1.3 写「不做付费内容订阅」,**这是 v1 的正确策略**(先验证价值),但 v2 必须升级商业化。本章**不修改** PRD 的 v1 策略,而是**为 v2+ 规划**。

### D.1 AI Hub 的可商业化层 (按价值密度排序)

```
┌────────────────────────────────────────────────┐
│  Layer 4: 决策订阅 (Decision Subscription)     │  ← 付费意愿最高
│  包含: 决策卡 + 个人影响评估 + 周报定制        │
│  定价: ¥39-99/月                                │
├────────────────────────────────────────────────┤
│  Layer 3: 机会订阅 (Opportunity Premium)       │  ← 付费意愿高
│  包含: Opportunity Center 实时推送 + 申请辅助  │
│  定价: ¥19-49/月                                │
├────────────────────────────────────────────────┤
│  Layer 2: 深度订阅 (Research Premium)          │  ← 付费意愿中
│  包含: Weekly Insight + Timeline + Research     │
│  定价: ¥9-19/月                                 │
├────────────────────────────────────────────────┤
│  Layer 1: 免费层 (Daily + Radar)                │  ← 拉新
│  Daily Brief (Top 10) + Radar (卡片) + L0-L4 浏览│
│  目的: 建立每日打开习惯                          │
└────────────────────────────────────────────────┘
```

**关键洞察**: **「新闻不能收费、RSS 不能收费、搜索不能收费」—— 只有「决策」能收费。**

| 资产 | 价值 | 可收费? | 理由 |
|---|---|---|---|
| 原始新闻聚合 | 低 | ❌ | 网上到处都是,替代品无限 |
| 摘要 / LLM 改写 | 中 | ⚠️ 难 | Hacker News / 即时通讯免费给 |
| **决策建议** | 高 | ✅ **能** | 把判断「卖」给没时间判断的人 |
| **机会情报** | 高 | ✅ **能** | 错过 = 真实经济损失 ($3000 Credits) |
| **趋势洞察** | 中高 | ✅ 能 | 省 PM 1-2 小时整理时间 |
| **个人化影响** | 极高 | ✅ **能** | 「Claude 5.0 对你的项目影响」= 最有价值 |

### D.2 收入估算 (v2 起步)

**保守估算** (1000 个付费用户):
```
Layer 4 (决策订阅):  100 人 × ¥49/月 = ¥4,900
Layer 3 (机会订阅):  300 人 × ¥29/月 = ¥8,700
Layer 2 (深度订阅):  600 人 × ¥15/月 = ¥9,000
                       月收入:         ¥22,600
                       年收入:         ~¥270,000
```

**乐观估算** (10000 个付费用户):
```
Layer 4: 1000 × ¥49   = ¥49,000
Layer 3: 3000 × ¥29   = ¥87,000
Layer 2: 6000 × ¥15   = ¥90,000
           月收入:     ¥226,000
           年收入:     ~¥2.7M
```

**对应的资源/成本评估**:
- v1 双源方案(火山方舟 small + Minimax Plus) ≈ ¥40/月 + Minimax Plus 订阅 ≈ ¥50/月 (≈ ¥90/月)
- v2 即使 1000 用户,LLM 成本按人均 10× 涨到 10 倍 = ¥900/月, 仍远低于 ¥22,600 收入
- **毛利率 > 95%** (主要成本是开发者时间,不是 LLM)

### D.3 不做什么 (商业化反模式)

| 反模式 | 为什么不做 |
|---|---|
| ❌ 卖原始数据 / API | 卖 API 的人太多,价格战 |
| ❌ 广告 | 与「认知更新」定位冲突,用户反感 |
| ❌ 卖账号 / 多用户 | PRD §1.3 明确不做,1 人项目维护不起 |
| ❌ 卖历史数据导出 | 价值低,且违反「信息属于用户」 |
| ❌ 资讯 VIP (屏蔽免费内容) | 与「决策」价值无关,纯流量逻辑 |

### D.4 商业化时机 (v1 → v2 切换点)

v1 **坚决免费**,不引入任何付费墙(会破坏口碑 + 拉新)。切入 v2 的触发条件:

```
[必须满足全部]
  ✓ v1 日活 ≥ 30 (有真实用户行为数据)
  ✓ 至少 3 条 Weekly Insight 发布
  ✓ Opportunity Center 至少积累 10 条机会情报
  ✓ 个人付费意愿验证 (自用: 你自己愿不愿意为这 4 层付 ¥29?)
```

**自用验证是商业化的最强信号**: 如果你自己都不愿意为「Decision Card + Opportunity Center」付 ¥29/月,凭什么叫用户付?

---

## E. 决策情报 (Decision Intelligence)

> 这是本圣经**最关键的一章**。它把 PRD 从「资讯工具」升格为「决策工具」。

### E.1 信息 vs 决策 (核心区分)

```
「信息」(Information):
   Claude 5.0 发布了
   支持 1M context
   SWE-bench 78%

「决策」(Decision):
   Claude 5.0 是否值得升级你的 Agent 项目?
   → 影响: 4.5/5 (你的项目 60% 时间在用 Claude)
   → 建议: 是, 升级后 agent 完成率预估 +15%
   → 依据: 1M context 支持意味着不再需要 chunking hack
   → 风险: API 成本 +20%, 评估 ROI
   → 行动: 这周内用 5% 流量 A/B 测
```

**用户付费买的不是「知道 Claude 5.0 发布了」,而是「**对**我的项目**来说** Claude 5.0 意味着什么、该做什么**」**。

### E.2 Decision Card 规范 (M3 parser 输出扩展)

每条情报的最终展示形态, **必须从「摘要」升级为「决策卡」**。新增字段(在 PRD §12.2 `IntelItem` 扩展,**通过 §10.11 协议提案**):

```typescript
// 提案字段 (扩展, 不破坏现有 schema)
interface DecisionIntel extends IntelItem {
  // 原有字段 (PRD §12.2)
  id: string
  category: IntelCategory
  summary: string
  why_it_matters: string
  impact_area: ImpactArea[]
  time_sensitivity: TimeSensitivity
  score: number
  // ...

  // 🆕 圣经新增字段 (v1.1 提案, 走 §10.11 协议)
  decision?: {
    recommendation: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
    impact_level: 1 | 2 | 3 | 4 | 5
    action_items: string[]             // 具体下一步 (3-5 条)
    risks: string[]                    // 主要风险 (1-3 条)
    timeframe: 'today' | 'this_week' | 'this_month' | 'this_quarter' | 'watch'
  }
}
```

**注意**: 此扩展**不破坏** PRD §12.2 的 `IntelItem` 契约 —— `decision?` 是 optional 字段,旧数据无值时降级显示。这是圣经要求 + 现有工程约束的平衡点。

### E.3 Decision Card 的 UI 形态

```vue
<!-- 伪代码, M5 / M6 UI 模块负责实施 -->
<template>
  <div class="decision-card" :data-impact="intel.decision.impact_level">
    <header>
      <h3>{{ intel.title }}</h3>
      <span class="badge">{{ intel.decision.recommendation }}</span>
    </header>

    <section class="why">
      <strong>影响: </strong>{{ intel.decision.impact_level }} / 5
      <p>{{ intel.why_it_matters }}</p>
    </section>

    <section class="action">
      <strong>建议行动:</strong>
      <ul>
        <li v-for="item in intel.decision.action_items" :key="item">
          {{ item }}
        </li>
      </ul>
    </section>

    <section class="risks">
      <strong>风险:</strong>
      <ul>
        <li v-for="risk in intel.decision.risks" :key="risk">
          {{ risk }}
        </li>
      </ul>
    </section>

    <footer>
      <span>时间窗口: {{ intel.decision.timeframe }}</span>
      <a :href="intel.url">查看原文 →</a>
    </footer>
  </div>
</template>
```

### E.4 决策 vs 摘要: LLM prompt 升级 (M3 实施时调整)

**原 PRD §4.2 prompt 要求**:
```
输出: category, summary, why_it_matters, impact_area, time_sensitivity, score
```

**圣经升级版 prompt 要求** (M3 实施时由用户拍板是否启用):
```
输出:
  - 基础字段 (同原 PRD): category, summary, why_it_matters, impact_area, time_sensitivity, score
  - 决策字段 (v1.1 提案, 可选):
      recommendation: act_now | monitor | ignore | wait_for_more_info
      impact_level: 1-5
      action_items: 3-5 条具体行动
      risks: 1-3 条主要风险
      timeframe: today | this_week | this_month | this_quarter | watch
```

**关键约束**:
- 决策字段是 **optional**, LLM 不输出时降级为传统摘要 (兼容旧数据)
- `action_items` 必须是**具体可执行**的,不是「保持关注」这类空话
- `recommendation='ignore'` 是合法输出 —— 不是所有情报都重要,敢标 ignore 才是真判断

### E.5 决策层级的「金标准」

每条 Decision Card 都要通过这 4 个自检:

```
□  1. 一个工程师看完, 知道下一步该做什么
□  2. 一个非技术的产品经理看完, 也知道该做什么
□  3. action_items 中至少 1 条是「今天可以开始做」的
□  4. 看完后, 用户不需要再去查其他信息源
```

任何一条不通过 = 决策卡不合格, 降级为普通摘要。

---

## F. 情报生命周期 (Intel Lifecycle)

> PRD §11 画了「数据流」图,描述**单条**情报从采集到展示。本章描述**情报本身的演化** —— 一条情报从出现到成为知识的一部分,完整走完 7 步。

### F.1 旧流程 (PRD §4 + §11)

```
采集 → 解析 → 评分 → 展示
```

这是工程师写的流程,**只考虑了「展示」这一步就结束**。真实世界里,一条情报的价值远不止展示一次。

### F.2 新流程 (圣经版 11 步)

```
[1]  采集          (sources-* M2)
  │   路径 A (直接抓) + 路径 B (LLM 联网搜索)
  ▼
[2]  去重          (storage-db M4)
  │   URL / 标题相似度 / hash
  ▼
[3]  聚类          (M3 parser 扩展, v1.1 提案)
  │   「同一事件多源报道」自动合并为 1 条
  ▼
[4]  判断真假      (M3 parser 扩展, v1.1 提案)
  │   多源交叉验证, 单源标 [未验证]
  ▼
[5]  重要性评分    (M3 parser 现有)
  │   0.4*技术 + 0.3*开发 + 0.2*成本 + 0.1*生态
  ▼
[6]  关联历史事件   (M4 storage 扩展, v1.1 提案)
  │   「这是 X 事件的第 N 次更新」
  ▼
[7]  生成决策建议   (M3 parser 升级 §E.4)
  │   Decision Card 字段
  ▼
[8]  进入 Daily     (M5 UI)
  │   Top 10 展示
  ▼
[9]  进入 Weekly    (M3b parser)
  │   周报综合 (相关性 > 0.3 才进)
  ▼
[10] 进入 Timeline  (M5/M6 UI 扩展, v1.1 提案)
  │   「Claude 5.0 演化: 1.0 → 2.0 → ... → 5.0」
  ▼
[11] 成为知识库     (M4 storage 扩展, v1.2 提案)
       标签 / 主题 / 主题图谱
```

### F.3 各步骤的工程映射 (不破坏 PRD)

| 步骤 | 实施位置 | v1 状态 | v1.1 状态 (提案) |
|---|---|---|---|
| 1. 采集 | `lib/sources-*` (M2) | ✅ 已有 | — |
| 2. 去重 | `lib/storage-db` (M4) | ✅ 已有 (URL hash) | 增强: 标题相似度 (Levenshtein) |
| 3. 聚类 | `lib/parser-classify` (M3) | ❌ 无 | 🆕 新增 cluster module, 提案 |
| 4. 判断真假 | `lib/parser-classify` (M3) | ❌ 无 | 🆕 验证度字段, 提案 |
| 5. 重要性评分 | `lib/parser-classify` (M3) | ✅ 已有 | — |
| 6. 关联历史 | `lib/storage-db` (M4) | ❌ 无 | 🆕 event_id 字段, 提案 |
| 7. 决策建议 | `lib/parser-classify` (M3) | ❌ 无 | 🆕 decision 字段 (§E 已述) |
| 8. Daily | `components/intel/` (M5) | ✅ 已有 | UI 升级展示决策卡 |
| 9. Weekly | `lib/parser-weekly` (M3b) | ✅ 已有 | — |
| 10. Timeline | `components/intel/` (M5) | ❌ 无 | 🆕 TimelineView, v1.1 提案 |
| 11. 知识库 | `lib/storage-db` (M4) | ❌ 无 | v2 路线 |

### F.4 关键原则: 不破坏 M0 / M1 / M3 已完成的工作

**重要工程约束**: 上表中所有 v1.1 / v1.2 提案**只通过「扩展 + optional 字段」**实现,**不修改**:
- ❌ 不重写 `IntelItem` 主类型
- ❌ 不重命名现有字段
- ❌ 不删除现有字段
- ❌ 不修改 LLM provider 接口 (M1a / M1b)
- ❌ 不修改路由表 (M1c)

所有扩展都走 PRD §10.11 接口变更协议 + 现有模块的 `proposals/` 提案流程。

### F.5 知识图谱: 真正的护城河

第 11 步「成为知识库」是 v1 看不到、但 v2 才是**真正护城河**所在:

```
知识图谱 (v2+):
  - 实体: 模型 / 公司 / API / 协议 / 人物
  - 关系: 演化 / 竞争 / 合作 / 替代
  - 事件: 发布会 / 融资 / 涨价 / 降价
  - 时间: 每条边带时间戳
```

**为什么是护城河?**
- **数据沉淀**: 每一条情报都成为知识图谱的一笔, 6 个月后 = 别人无法复制的资产
- **跨期洞察**: 「Claude 从 3.5 → 5.0 的能力曲线」, 这种洞察只有时间才能告诉你
- **个人化**: 用户的关注领域 + 行为, 在图谱上生成「个人 AI 知识子图」
- **网络效应**: 用户越多, 越多人贡献的「个人过滤」形成社群智能

**没有知识图谱, AI Hub 永远只是「一个写得更用心的 RSS 聚合」**。

---

## G. 前台四层 × 后台 L0–L4 映射

> PRD §2.1 写「5 层内容结构 L0–L4」 —— **这是后台内容分层**, 给 LLM / 工程师用。
> 圣经要新增的「四层」 —— **是前台用户感知**, 给用户看。
> 两者**完全不同维度**, 必须解耦。

### G.1 前台四层 (User-facing)

```
┌──────────────────────────────────────────────────┐
│  Layer 1: DAILY     (每日简报)                    │
│  "今天发生了 10 件值得知道的事"                    │
│  → Daily Brief 卡片流                            │
├──────────────────────────────────────────────────┤
│  Layer 2: RADAR     (重要性雷达)                  │
│  "这些事情里, 哪些对我重要"                       │
│  → 按 Persona 过滤 / 按 Impact 排序              │
├──────────────────────────────────────────────────┤
│  Layer 3: OPPORTUNITY (机会中心)                  │
│  "现在能申请什么 / 接入什么 / 参加什么"           │
│  → 独立板块, 商业化主战场                         │
├──────────────────────────────────────────────────┤
│  Layer 4: RESEARCH  (深度研究)                    │
│  "某个主题的来龙去脉"                             │
│  → Timeline + Weekly + 单条 Research            │
└──────────────────────────────────────────────────┘
```

### G.2 后台 L0–L4 (Content Backend)

| 层级 | 含义 | 典型内容 |
|---|---|---|
| L0 | AI 核心范式 | 模型能力跃迁、Agent 范式 |
| L1 | AI 工程与工具 | 开发工具、开源项目 |
| L2 | AI 成本与激励 | API 价格、Credits、激励 |
| L3 | AI 产品与生态 | 产品发布、公司动态 |
| L4 | AI 趋势与洞察 | 趋势、技术路径 |

**L0–L4 是「内容的内在属性」,不直接呈现给用户,而是用作「分类 / 过滤 / 推荐」的后台信号**。

### G.3 映射关系: 前台四层 × 后台 L0–L4

| 前台 \ 后台 | L0 | L1 | L2 | L3 | L4 |
|---|---|---|---|---|---|
| **DAILY** | ✅ | ✅ | ✅ | ✅ | ⭕ (不直接展示) |
| **RADAR** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **OPPORTUNITY** | — | — | ✅ (主) | ⭕ | — |
| **RESEARCH** | ✅ | ⭕ | — | ✅ | ✅ (主) |

**关键解读**:
- **DAILY** 覆盖 L0–L3 (用户每天看到的所有类别)
- **OPPORTUNITY** 主要来自 L2 (成本与激励),这是商业化最直接的
- **RESEARCH** 主要是 L4 (趋势) + L0 (范式) 的深度版
- **RADAR** 是个**过滤层**,对所有 L0–L4 起作用,负责「按 Persona 排序 / 标 Impact」

### G.4 路由表升级 (M9 实施时调整)

PRD §3.1 原路由:
```
/              Home (Daily Brief, 默认页)
/brief         Daily Brief 完整列表
/weekly        Weekly Insight 周报
/infra         Infra Watch 成本监控
/insight/:id   单条情报详情
/trend/:id     单个趋势深度分析
/settings      配置中心
/about         系统说明
```

**圣经建议升级路由** (v1.1 提案):

```
/                      Home (Daily Brief 入口, 默认页)
/daily                 Daily Brief 完整列表 (原 /brief)
/radar                 Radar (重要性雷达, 按 Persona 过滤)
/opportunity           Opportunity Intelligence (机会情报) ⭐ v1.0 升级
/weekly                Weekly Insight
/timeline/:topic       Timeline (主题时间线, e.g. /timeline/claude)
/insight/:id           单条情报详情
/research/:id          Research 深度分析 (原 /trend)
/future                Future Watch (未来趋势预判) ⭐ v1.1 提案, v1.2 决策 K.6 推迟到 v2 启动
/me                    Personal Intelligence (个人情报子图) ⭐ v1.1 新增 (v3)
/infra                 Infra Watch (成本监控, 保留, 后续可整合进 Opportunity)
/settings              配置中心
/about                 系统说明
```

**工程影响**:
- ❌ 不破坏现有路由 (`/brief` / `/weekly` / `/infra` / `/insight/:id` 全部保留)
- 🆕 v1.1 新增 4 个路由 (`/radar` / `/opportunity` / `/timeline/:topic` / `/research/:id`) (v1 实施)
- 🆕 v3 预留 1 个路由 (`/me`, 留 placeholder, 不实现)
- 🆕 v1.1 新增 4 个 view 组件 (`RadarView` / `OpportunityView` / `TimelineView` / `ResearchView`) (v1 实施)
- 🆕 v2 实施 1 个 view 组件 (`FutureView`) — K.6 推迟
- 🆕 M5 / M6 / M7 模块需要扩展 (新增 Opportunity 组件库, 在 M7-ui-infra 基础上)
- 🆕 M10-future (提案): Future Watch 趋势预判引擎

**M9 路由实施时**: 不破坏 §3.1 现有路由, **只新增**。

### G.5 顶部 Tab 导航升级

PRD §3.2 原 Tab:
```
[Daily] [Weekly] [Infra] [Settings]
```

**圣经升级版** (v1.1 提案, v1.2 决策 K.6 调整):
```
[Daily] [Radar] [Opportunity] [Research] [Settings]
      └────  5 个 Tab (v1 实施) ────┘
[+ Future]  ← v2 启动时加入 (K.6 推迟)
```

**关键**:
- **v1 阶段 5 个 Tab** (新增 Radar + Opportunity, 保留 Daily / Research(原 Weekly) / Settings) — K.6 Future Watch 推迟到 v2
- v2 阶段扩为 **6 个 Tab** (加 Future) — 按「四问」Q1/Q2/Q3/Q4 完整覆盖
- 顺序: Daily (Q1) → Radar (Q2) → Opportunity (Q3 行动) → Future (Q3 未来) → Research (深) → Settings
- 颜色 / 徽章按 L0–L4 颜色 token 继承

---

## H. Opportunity Intelligence (机会情报,v1.1 战略层升级)

> 这是本圣经**商业化最重的一章**。也是 PRD 完全没有、但用户付费意愿最强的一块。
>
> **v1.0 → v1.1 关键升级**:
> 旧版 H = 「Opportunity Center」(机会列表, 9 种类型) —— 仍是**事件驱动**
> 新版 H = 「Opportunity Intelligence」(机会判断) —— 升级为**判断驱动**
>
> **核心差异**: 用户真正愿意付费的不是「Google 出了 10000 美元 Credits」这种**事实**,而是「Cursor 开放 MCP 意味着可以做 Cursor 插件,这个市场还是空白」这种**判断**。
> 事实是免费的,判断是值钱的。

### H.0 v1.0 → v1.1 升级定位

| 维度 | v1.0 Opportunity Center (列表) | v1.1 Opportunity Intelligence (判断) |
|---|---|---|
| 输入 | 显式机会 (Credits/Hackathon/招聘) | 显式 + **隐式** (信号) |
| 输出 | 1 条「机会列表」 | 1 条「**机会判断**」+ 1 个「**行动方向**」 |
| 价值 | 「这个有 10000 美元」 | 「Cursor 开放 MCP → 现在做 Cursor 插件, 4 个月没人占位」 |
| 商业化 | Credits 类硬机会好卖 | **判断类** 高毛利, 难替代 |
| 护城河 | 数据源广 | **判断模型** + 跨源推理 |

**两版并存**: v1.0 列表层是 v1.1 判断层的**冷启动数据**。没有列表, 判断层没有「参照系」;没有判断, 列表层就是 RSS。**先有列表 → 再有判断 → 最后成为个人化**。

### H.1 什么是 Opportunity (v1.1 双层定义)

**v1.0 旧定义**: Opportunity = **现在能做什么、拿到什么、节省什么** 的情报(显式机会, 10 种类型)

**v1.1 新定义**: Opportunity = **任何信号 → 隐含的、可执行的机会判断**。

它**不是新闻**, 是**对用户来说有「可执行收益」的判断**。v1.1 升级为两层:

#### H.1.1 Layer 1: 显式机会 (v1.0 已有, 保留)

| 类型 | 示例 | 收益 |
|---|---|---|
| **Credits 激励** | Google 推出 $10,000 AI Credits | 直接省钱 $3000 |
| **比赛 / Hackathon** | Anthropic 主办 Claude Builder Hackathon | 获奖 $50,000 + 曝光 |
| **招聘机会** | OpenAI 招 Staff Engineer (Remote) | 职业机会 |
| **融资 / Grant** | YC W26 申请开放, $500K + Credits | 资金 |
| **政策 / 牌照** | 某地政府 AI 产业补贴 | 拿钱 |
| **生态空缺** | MCP 还没有天气 server | 抢先做 = 流量 |
| **模型升级** | 某模型升级 + 性能 +20%, 价格不变 | 换模型省 token |
| **API 降价** | OpenAI o3-pro 降价 40% | 直接降本 |
| **限时免费** | Cursor 限时 Pro 免费 3 个月 | 工具白嫖 |
| **早期访问** | Claude 5.0 Early Access 申请 | 抢先用 |

#### H.1.2 Layer 2: 隐式机会 (v1.1 新增, 5 个判断维度) ⭐

**关键洞察**: 真正值钱的是「**这意味着什么**」, 不是「这发生了什么」。

| 维度 | 触发信号 (输入) | 机会判断 (输出) | 行动 |
|---|---|---|---|
| **生态含义** (Ecosystem Implication) | Cursor 开放 MCP 协议 | **可以做 Cursor 插件, 4 个月没人占位** | 抢首发 5 个插件 |
| **市场空缺** (Market Gap) | 某类 Agent 没人做 (e.g. 法务 Agent) | **法务 Agent 是空白, 律所市场付费意愿强** | 立项 1 个 MVP |
| **技术拐点** (Inflection Point) | Claude 5.0 + SWE-bench 78% | **agentic coding 跨过工程化拐点, 24 个月内会重写所有 SaaS 前端** | 提前布局 agent 工具链 |
| **政策窗口** (Policy Window) | EU AI Act 8 月生效 | **合规审计工具 6 个月内是刚需** | 立项合规工具 |
| **组合机会** (Combinatorial) | Claude 5.0 + Cursor MCP + 法务市场 | **法务 AI 编辑器, 三者首次可组合** | 立刻组团队 |

**这 5 个维度共同定义 Opportunity Intelligence**:

- 5 维度中, **1 维 = 普通信号**
- **2 维交叉 = 重要机会**
- **3 维交叉 = 战略级机会**
- **4+ 维交叉 = 时代级机会**(一年 1-2 个)

#### H.1.3 隐式机会的 LLM prompt 设计 (M3 升级)

**输入**: 1 条新情报 + 历史上下文 + 已有的显式机会列表
**输出**: 1 条 OpportunityIntel(v1.1 提案, optional 字段)

```typescript
// v1.1 提案, 走 §10.11 协议, 不破坏现有 IntelItem
interface OpportunityIntel {
  // 显式层 (Layer 1, v1.0 已有)
  type: 'credits' | 'hackathon' | 'job' | 'funding' | 'policy' | 'ecosystem' | 'price_drop' | 'free_tool' | 'early_access'
  action_required: string
  
  // 隐式层 (Layer 2, v1.1 新增, optional)
  implication?: {
    dimension: 'ecosystem' | 'market_gap' | 'inflection' | 'policy' | 'combinatorial'
    judgement: string         // 「Cursor 开放 MCP → 现在做 Cursor 插件」
    confidence: 1-5            // 1 = 猜测, 5 = 多源验证
    action_window: 'today' | 'this_week' | 'this_month' | 'this_quarter'
    cross_signals: string[]    // 支撑这个判断的其他信号
  }
}
```

**关键**: `implication` 字段是 **optional** —— 旧数据 / 显式机会 / 无隐式含义的都不填, 完全兼容 v1.0 schema。

### H.2 OpportunityItem (v1.1 提案, 扩展 Schema)

```typescript
// 提案, 走 §10.11 协议, 不破坏现有 RawItem / IntelItem
interface OpportunityItem {
  id: string                                // UUID
  type: 'credits' | 'hackathon' | 'job' | 'funding' | 'policy' | 'ecosystem' | 'price_drop' | 'free_tool' | 'early_access'
  title: string                             // 「Google 推出 $10,000 AI Credits 计划」
  vendor: string                            // Google / Anthropic / OpenAI / ...
  url: string
  description: string                       // 80-200 字
  benefits: {
    type: 'cash' | 'credits' | 'tool_access' | 'visibility' | 'job' | 'other'
    estimated_value?: number               // 估算美元价值
  }[]
  eligibility: {
    audience: string[]                      // 目标人群 e.g. ['AI 创业团队', '个人开发者']
    regions?: string[]                      // 地区限制
    prerequisites?: string[]                // 前提条件
  }
  timeline: {
    start: string                           // ISO 8601
    deadline: string                        // 截止
    duration?: string                       // 持续时间
  }
  action_required: string                   // 「现在申请」/ 「访问链接」/ 「注册账号」
  opportunity_score: 1-5                    // 机会指数
  expires_at: string                        // 同 timeline.deadline, 冗余便于排序
  source: 'hn' | 'github' | 'arxiv' | 'blog' | 'pricing' | 'llm-search' | 'manual'
  published_at: string
  fetched_at: string
}
```

### H.3 抓取策略 (M2b / M2c 扩展)

Opportunity 数据**不能只靠 LLM 联网搜索**, 因为:
- 激励政策更新频繁,LLM 知识有滞后
- 需要精确日期 / 金额 / 资格, 模糊匹配误差大

**v1.1 提案, 分两层抓取**:

```
[Layer 1] 专用 RSS / Newsletter
  - Google Cloud Blog (Credits 公告)
  - AWS AI News
  - Anthropic Blog
  - OpenAI Blog
  - YC Application Deadlines
  - 各 AI 比赛 / Hackathon 站

[Layer 2] LLM 联网搜索 (兜底)
  - "{vendor} credits program 2026"
  - "AI hackathon {month} 2026"
  - "AI grants for startups 2026"
```

**实施位置**:
- 复用 PRD §4.1.2 「路径 B: LLM 联网搜索」(Minimax Plus)
- 复用 `lib/sources-llm-search.ts` + 新增 `lib/sources-opportunity.ts` (M2b 扩展)
- 新增 prompt 模板 (在 `lib/sources-search-templates.ts` 扩展)
- LLM 输出后, 用 **OpportunityItem schema 校验**, 失败丢弃 (与 §4.2 错误处理一致)

### H.4 UI 设计 (M7 扩展)

```
┌────────────────────────────────────────────────────┐
│  🎯  Opportunity Center  ·  12 active              │
├────────────────────────────────────────────────────┤
│                                                    │
│  ★★★★★  Google Cloud AI Startup Credits            │
│  ├─ 类型: Credits  ·  截止: 2026-08-31 (29 天)     │
│  ├─ 适合: AI 创业团队 / < 5 年 / < $5M 融资       │
│  ├─ 价值: 最高 $10,000 (估算节省 $3,000)          │
│  └─ [立即申请 →]                                   │
│                                                    │
│  ★★★★☆  Anthropic Claude Builder Hackathon         │
│  ├─ 类型: Hackathon  ·  截止: 2026-08-15 (13 天)   │
│  ├─ 适合: Solo Dev / 小团队                        │
│  ├─ 价值: $50,000 + 顶级曝光                       │
│  └─ [了解详情 →]                                   │
│                                                    │
│  ★★★☆☆  Cursor Pro 限时免费 3 个月                 │
│  ├─ 类型: Free Tool  ·  截止: 2026-07-15 (12 天)  │
│  ├─ 适合: 全员                                      │
│  ├─ 价值: ~$60 / 3 月                              │
│  └─ [领取 →]                                       │
│                                                    │
└────────────────────────────────────────────────────┘
```

**关键 UI 元素**:
- **机会指数** (★ 1-5): 4 维度加权 (价值 / 紧迫度 / 适合度 / 难度)
- **倒计时** (「29 天」): 紧迫感, 但不焦虑
- **适合度** (「AI 创业团队」): 按 Persona 过滤
- **明确 CTA** (「立即申请」): 不要写「了解更多」

### H.5 商业化路径 (关联 §D)

Opportunity Center 是 v2 商业化的**主战场**:

```
v1 (免费)    →  完整 Opportunity Center, 拉新 + 验证
v2 (付费)    →  Premium 推送: 「机会到期前 3 天提醒」「新机会实时通知」「申请模板生成」
v2+ (高级)   →  「Opportunity Personalizer」: 按用户项目定制, 「哪些机会对你真的有用」
```

---

## I. 护城河与演进路线 (v1 → v3, v1.1 重写)

> **v1.1 关键升级**: v1.0 把「AI 知识图谱」定为终极护城河, v1.1 升级为 **Personal Intelligence** (个人化情报) —— 知识图谱只是过渡资产, **个人知识子图 + Habit Loop + Personal Context** 才是真正护城河。
>
> 详见 **§P Personal Intelligence** (圣经核心战略章) 与 **§N Competitive Positioning** (竞争定位)。

### I.1 护城河 3 道防线 (v1.1 升级)

v1.0 只分 v1/v2/v3 三个阶段看护城河, 不够锐利。v1.1 重构为 **3 道防线**, 每道防线解决不同问题:

```
[防线 1: Habit Loop]      v1 阶段
  └─ 用户形成「每天 5 分钟 Daily 仪式」
  └─ 即使竞品抄功能, 也抄不走习惯
  └─ 详见 §B.4

[防线 2: Personal Context]   v2 阶段
  └─ AI Hub 知道用户的项目 / 技术栈 / 关注领域
  └─ 同样一条 Claude 5.0 新闻, 100 个用户看到 100 种解读
  └─ 详见 §P.2 P-L1/P-L2

[防线 3: Personal Knowledge Graph]  v3 阶段 (终极)
  └─ 6 个月用户行为 → 个人 AI 知识子图
  └─ 6 个月内无法被任何竞品追平
  └─ 详见 §P.2 P-L3 / §P.3
```

**为什么是 3 道防线而不是 1 个护城河**: 单点护城河易被攻破, 3 道递进的防线让**任何攻击都需要 6 个月以上**才能完全替代。

### I.2 各阶段对比 (v1.0 表格 v1.1 升级)

| 维度 | v1 阶段 | v2 阶段 | v3 阶段 |
|---|---|---|---|
| **数据源** | ⚠️ 同质化 (HN/GH/arXiv/blog 公开) | 一样 (公开源饱和) | 一样 (公开源饱和) |
| **LLM 处理** | ⚠️ 同质化 (谁都能跑) | 一样 (LLM 普及) | 一样 (LLM 普及) |
| **产品包装** | 🟡 Decision Card + Opportunity Intelligence | ✅ + Radar + Future Watch | ✅ 完整 |
| **数据沉淀** | 🟡 Habit Loop 数据 (点击 / 收藏) | 🟡 Timeline + Persona 行为 | ✅ **个人知识子图** |
| **个人化** | ❌ 无 | 🟡 **Personal Context (P-L1/L2)** | ✅ **Personal KG (P-L3)** |
| **生态 / 协作** | ❌ 无 | ❌ 无 | 🟡 团队订阅 (B2B) |
| **护城河强度** | Habit Loop (轻) | Personal Context (中) | **Personal KG (重, 6 月窗口期)** |

**结论 (v1.1)**: v1 阶段靠 **Habit Loop** 占位, v2 阶段靠 **Personal Context** 形成差异化, v3 阶段靠 **Personal KG** 形成不可替代。**3 道防线递进, 不是 3 选 1**。

### I.3 演进路线 (v1.1 升级)

```
v1 (2026 Q3 - Q4):
  目标: 验证「Decision Card + Daily + Opportunity」是否有日活
  关键指标: 30 日活 / 自用满意度 / 分享率 / 早+晚双接触率
  圣经交付物: 
    □ 完整 Decision Card (M3 升级)
    □ Daily Brief (M5 已有)
    □ Opportunity Intelligence MVP (M7 扩展) ⭐ v1.1 升级
    □ Habit Loop 数据收集 (M8 stores 扩展) ⭐ v1.1 新增
  工程交付: PRD §16 启动顺序全部完成
  战略动作: 用 3 个月攒 Habit Loop + Daily 数据 (v2 的资产)

v2 (2027 Q2 - Q3):
  目标: 商业化 + Personal Context + Future Watch
  关键指标: 100 付费用户 / 续费率 > 60% / 月收入 > ¥10k
  圣经交付物:
    □ Future Watch (M10 提案) ⭐ v1.2 从 v1.5 推迟到此
    □ Personal Context P-L1 (Persona 过滤) ⭐ v1.1 新增
    □ Personal Context P-L2 (Project 填写) ⭐ v1.1 新增
    □ 浏览器 push 推送 (M12 提案)
    □ 账号系统 ⭐ v1.2 决策 K.11 (推翻 PRD §1.3)
    □ 4 层订阅 (Layer 1 免费 / L2 ¥9-19 / L3 ¥19-49 / L4 ¥39-99)
  工程交付: 
    □ M10 (Future Watch 趋势预判引擎, 提案)
    □ M11 (Persona 存储, 提案)
    □ M12 (推送服务, 提案)
    □ M15 (账号系统 + 订阅支付, 提案) ⭐ v1.2 新增
  商业化: 4 层订阅模型 (§D.1) 启动

v3 (2027 Q4 - 2028):
  目标: 终极护城河 (Personal KG)
  关键指标: 1000 付费用户 / 用户月均停留 30+ 分钟 / 老用户 6 月留存 > 80%
  圣经交付物:
    □ Personal Knowledge Graph (P-L3) ⭐ v1.1 终极护城河
    □ 团队订阅 (B2B 启动)
    □ Future Watch 预判准确率公开 (历史信用)
  工程交付:
    □ M13 (图谱引擎, 提案)
    □ M14 (个人化引擎, 提案)
  商业化: 企业版 (团队订阅)
```

### I.4 关键里程碑: 什么时候算「v1 成功」(v1.1 升级)

```
[必须满足全部]
  □ 个人连续使用 ≥ 30 天
  □ Daily 每日打开率 ≥ 80%
  □ 早+晚双接触率 ≥ 30% (v1.1 新增, 验证 Habit Loop)
  □ 至少 3 条决策产生了实际「行动」(升级模型 / 申请 Credits / 调整项目)
  □ Opportunity Intelligence 让你「实际申请了 1 个机会」
  □ Weekly Insight 让你「写周报时引用过」
  □ 未来预判有 ≥ 3 条入档 (即使不准, 必须有记录)
  □ 自用满意度 ≥ 8/10
```

**v1 成功不是「上线」,是「你自己用了都说好」**。

---

## N. Competitive Positioning (竞争定位,v1.1 战略层核心)

> 本章回答: **用户为什么不用 ChatGPT / Perplexity / X / Gemini, 而要用 AI Hub?**
>
> v1.0 圣经**完全缺失**这一章 —— 这是最大的战略空白。

### N.1 候选替代品分析

用户每天有 6 个常见「获得 AI 信息」的渠道:

| 渠道 | 优势 | 致命缺陷 |
|---|---|---|
| **ChatGPT** | 综合能力最强 | ① 知识有截止日期 ② 不会主动推 ③ 不做跨期追踪 ④ 不做个人化 |
| **Perplexity** | 实时联网搜索 | ① 一次性回答,不沉淀 ② 无 Daily 习惯 ③ 无决策建议 |
| **Gemini** | Google 生态 + 多模态 | ① 偏向自家产品 ② 同样是一次性对话 |
| **Claude** | 深度分析最强 | ① 不会主动 ② 无 Opportunity 类判断 ③ 用户付费高,被问问题会心疼 |
| **X (Twitter)** | 实时 + 社交过滤 | ① 信息噪声极大 ② 50% 是营销 ③ 决策建议不存在 |
| **Hacker News** | AI 圈信号源 | ① 评论区质量参差 ② 无 Daily 仪式 ③ 无 Opportunity |

### N.2 AI Hub 不可替代的核心能力矩阵

| 用户需求 | ChatGPT | Perplexity | X | HN | RSS | **AI Hub** |
|---|---|---|---|---|---|---|
| 搜索今天的 AI 新闻 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **判断哪些对**我**重要** | △ (要问) | △ (要问) | ❌ | ❌ | ❌ | **✅** (Persona 过滤) |
| **告诉我要做什么** | △ (要问) | ❌ | ❌ | ❌ | ❌ | **✅** (Decision Card) |
| **持续追踪** (6 个月) | ❌ | ❌ | ❌ | ❌ | ⚠️ | **✅** (Timeline) |
| **API 价格变化** | ❌ | ⚠️ (要问) | ⚠️ | ❌ | ❌ | **✅** (L2 + Opportunity) |
| **Credits 提醒 + 截止倒计时** | ❌ | ❌ | ⚠️ | ❌ | ❌ | **✅** (Opportunity) |
| **市场空缺 / 创业机会** | ❌ | ❌ | ⚠️ | ⚠️ | ❌ | **✅** (Opportunity Intelligence) |
| **未来 6/12 月预判** | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** (Future Watch) |
| **5 分钟 Daily 仪式** | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** (Habit Loop) |
| **个人知识子图** | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** (Personal Intelligence, v3) |

**关键差异**: 其他工具是「**我去找答案**」(search-pull), AI Hub 是「**答案来找我, 且主动告诉我做什么**」(push-judge)。

### N.3 「用户为什么回到 AI Hub」的 3 道防线

产品被替代风险随时存在。3 道防线:

```
[防线 1] Habit Loop (v1)
  每天 5 分钟 Daily 仪式, 形成肌肉记忆
  → 替代品: 没有 Daily 推送 / 没有倒计时
  
[防线 2] Personal Context (v2)
  AI Hub 知道你做什么项目 / 关心什么 / 在用什么模型
  → 替代品: 每次都要自己交代背景
  
[防线 3] Personal Knowledge Graph (v3) ← 真正护城河
  6 个月的「个人 AI 知识子图」, 别人无法复制
  → 替代品: 完全无法替代
```

**这 3 道防线也是 v1 → v2 → v3 的演进逻辑**(展开见 §I / §P)。

### N.4 「抄袭者」分析 (1 人项目最易被抄的是 L1/L2,最难被抄的是 §P)

| 层级 | 抄袭成本 | AI Hub 优势 |
|---|---|---|
| L1 (Daily Brief / RSS 聚合) | 极低 (1 周复制) | 没有, 必须靠 Habit Loop 抢用户 |
| L2 (Decision Card / Opportunity) | 低 (1 月复制) | **3 个月用户数据** = 训练数据 |
| L3 (Future Watch / 趋势预判) | 中 (3 月) | **历史预测记录** = 信用 |
| L4 (Personal Intelligence) | **极高 (6 月+)** | **个人知识图谱无法迁移** |

**结论**: **L1 必须快(被别人抄之前抢用户), L4 是真正的护城河**。产品节奏应该:
- v1 (前 3 个月): 抢 Habit Loop 用户, 攒数据
- v2 (3-9 个月): 上 L2/L3 决策层, 拉付费
- v3 (9-18 个月): 上 Personal Intelligence, 形成不可替代

### N.5 「如果 XX 也做了怎么办」回答

| 假想竞争 | AI Hub 的应对 |
|---|---|
| ChatGPT 出了 Daily Brief | 我们更小, 更个人化, 不做大而全; 我们给决策, 不给摘要 |
| Perplexity 接入 AI Hub 风格 | Perplexity 是一问一答, 我们是 Daily 仪式; 用户是来 AI Hub 收「日报」的, 不是来「问」问题的 |
| Notion / Linear 加 AI 摘要 | 那是「工具内嵌 AI」, 我们是「独立认知系统」, 目标用户根本不用 Notion 跟踪 AI 动态 |
| 大厂抄 Personal Intelligence | 个人知识子图需要「个人历史」, 越早开始攒, 越难被追; **6 个月窗口期** |

---

## O. Future Watch (未来观察,v1.1 战略层核心)

> 本章回答: **用户**未来**该提前布局什么?**
>
> v1.0 圣经**完全缺失**这一章 —— 用户的「四问」结构中, Q4 未来没有落地。
>
> ⚠️ **v1.2 决策 K.6 推迟**: Future Watch 从 v1.5 (2027 Q1) 推迟到 **v2 启动 (2027 Q2-Q3)**。v1 阶段不实现 /future 路由与 FutureView, 本章内容作为 v2 实施时的设计文档保留。

### O.1 什么是 Future Watch

Future Watch = **6-12 个月趋势预判**, 区别于 Daily / Weekly 的「**事后**总结」。

```
Daily   = 昨天发生了什么       (事后)
Weekly  = 上周发生了什么       (事后)
Future  = 未来 6/12 月会怎样   (事前) ⭐
```

**核心差异**: Daily 告诉用户「世界在变」, Future 告诉用户「**你该提前往哪走**」。

### O.2 5 个预判维度

| 维度 | 含义 | 时间窗口 | 例子 |
|---|---|---|---|
| **技术拐点** (Inflection) | 某项技术即将跨过工程化门槛 | 6 个月 | 「Agent 在 SWE-bench 突破 80% 后, 工程化拐点到达」 |
| **市场空缺** (Market Gap) | 某类应用窗口期即将打开 | 12 个月 | 「法务 / 医疗 / 教育 AI 编辑器, 6 个月内是空白」 |
| **生态走向** (Ecosystem) | 某协议 / 标准将成为默认 | 6-12 个月 | 「MCP 6 个月内会成为 Agent 工具调用事实标准」 |
| **政策窗口** (Policy) | 政策 / 监管即将改变 | 3-12 个月 | 「EU AI Act 8 月生效 → 合规审计 6 个月内是刚需」 |
| **范式跃迁** (Paradigm) | 整个领域范式将变 | 12-24 个月 | 「Multimodal Native → Text-first 范式退出」 |

### O.3 Future Watch 与 Decision / Opportunity 的差异

| 维度 | Decision (Q3 现在) | Opportunity (Q3 现在) | Future (Q4 未来) |
|---|---|---|---|
| 时间 | 今天 / 本周 | 今天 / 本季 | 6-12 个月 |
| 性质 | 行动 | 机会 | 布局 |
| 行动窗口 | 「今天做」 | 「30 天内申请」 | 「6 个月内开始准备」 |
| 用户心智 | 任务清单 | 机会清单 | 战略沙盘 |
| 例 | 「换 Claude 5.0」 | 「申请 Google Credits」 | 「半年内建 Agent 工程能力」 |

**关键**: Future 不同于「预测未来」(那是要水晶球), 而是「**现在该做什么准备, 才能接住未来**」。

### O.4 5 个预判维度的产出形态

每条 Future 情报的输出字段(v1.1 提案, optional, 不破坏现有 schema):

```typescript
// 提案字段, 走 §10.11 协议
interface FutureIntel {
  // 基础字段 (PRD §12.2 已有, 复用)
  id: string
  title: string
  summary: string
  
  // 🆕 v1.1 圣经新增
  dimension: 'inflection' | 'market_gap' | 'ecosystem' | 'policy' | 'paradigm'
  horizon_months: 3 | 6 | 12 | 24          // 多久后会兑现
  confidence: 1-5                           // 1 = 猜测, 5 = 多源验证
  signals: string[]                         // 支撑这个预判的当前信号 (e.g. ['Claude 5.0', 'MCP 12 server', 'SWE-bench 78%'])
  preparation_steps: string[]               // 「未来 6 个月你应该准备的 3-5 件事」
  invalidation_signals: string[]            // 「什么信号出现, 说明这个预判错了」(降低过度自信)
  published_at: string
  expires_at: string                        // 预判过期时间 (通常 horizon_months 后)
}
```

**关键设计: `invalidation_signals`**: 
- 这是「**承认我可能错**」的字段
- 例: 「MCP 在 6 个月内不会成为标准」的反信号 = 「Anthropic 放弃 MCP / OpenAI 推替代协议」
- 没这个字段的 Future 预判 = 神棍预测, 有这个字段的 = 严肃分析

### O.5 预判的「信用累积」机制 (v2 启动)

**核心难题**: 未来预判会被打脸。如何建立「预测者信用」?

| 机制 | 实施 |
|---|---|
| **预测记录全留痕** | v1.1 起所有 FutureIntel 入库, **不允许删除** (PRD §10.12 类铁律) |
| **到期自动验证** | `expires_at` 到达时, 自动生成「回顾报告」, 对比实际 |
| **公开准确率** | 「过去 6 个月, AI Hub 预判准确率 67%」(M8 store 维护) |
| **预判者画像** | 资深 PM / 资深工程师的预判权重 +20% |

**信用建立时间线**:
- v1.1 (0-6 月): 攒 50 条 Future 预判 (不要求准)
- v2 (6-12 月): 自动验证, 公开准确率
- v3 (12-18 月): 「AI Hub 的预判准确率 70%+」 = 商业护城河

### O.6 Future Watch 的产品形态

```
┌──────────────────────────────────────────────────┐
│  🔮  Future Watch  ·  3 大方向 ·  12 月窗口       │
├──────────────────────────────────────────────────┤
│                                                  │
│  ★★★★★  Agent 工程化 (Inflection)               │
│  ├─ 窗口: 6 个月                                │
│  ├─ 信号: [Claude 5.0 + SWE-bench 78% + MCP 12] │
│  ├─ 准备:                                       │
│  │   ① 团队学 MCP / Agent 框架                  │
│  │   ② 把 1 个内部工具改造成 Agent              │
│  │   ③ 招聘 1 个 Agent Engineer                 │
│  └─ 反信号: [Anthropic 放弃 MCP / OpenAI 推替代] │
│                                                  │
│  ★★★★☆  合规审计 (Policy)                       │
│  ├─ 窗口: 3 个月                                │
│  ├─ 信号: [EU AI Act 8 月生效]                  │
│  ├─ 准备:                                       │
│  │   ① 评估产品合规风险                         │
│  │   ② 找 1 个法务 + 1 个 ML 联合做合规        │
│  └─ 反信号: [EU 延期 12 个月]                   │
│                                                  │
│  ★★★☆☆  多模态原生 (Paradigm)                   │
│  ├─ 窗口: 12-24 个月                            │
│  └─ ...                                         │
│                                                  │
└──────────────────────────────────────────────────┘
```

### O.7 Future Watch 的「不做什么」

| 反模式 | 为什么不做 |
|---|---|
| ❌ 每天给 10 条预判 | 预判越多越廉价, 反而降低信任 |
| ❌ 推「X 公司会不会倒闭」 | 是预测八卦, 不是布局 |
| ❌ 推股票 / 加密货币走势 | 超出 AI Hub 能力, 法律风险 |
| ❌ 「2026 年 AI 取代 50% 程序员」类宏大叙事 | 不可验证, 等于神棍 |
| ❌ 没有 `invalidation_signals` 的预判 | 严肃度不够, 拒收录 |

**预判总数控制**: **永远不超过 30 条活跃 Future 预判**。多了 = 通货膨胀。

---

## P. Personal Intelligence (个人化情报,v1.1 战略层终极护城河)

> 本章回答: **AI Hub 凭什么抄不走?**
>
> v1.0 圣经把「知识图谱」定为护城河, v1.1 升为 **Personal Intelligence** —— **个人化知识子图**才是终极护城河。

### P.1 什么是 Personal Intelligence

Personal Intelligence = **「AI Hub 越来越懂你」** 的能力, 体现为:

```
v1:  所有用户看到同样的 Daily Brief
v2:  按 Persona 过滤 (3 类人看 3 种)
v3:  按「你这个人的项目 / 历史 / 行为」生成「只对你有意义」的情报
```

**核心**: 不是「AI Hub 知道 AI 发生了什么」, 而是「**AI Hub 知道 AI 的这些变化对**你**意味着什么**」。

### P.2 Personal Intelligence 的 3 个层次

| 层次 | 触发条件 | 能力 | 例子 |
|---|---|---|---|
| **P-L1: Persona 过滤** (v2) | 用户设置 Persona | 按 3 类 Persona (Solo Dev / Founder / PM) 过滤 | PM 看到「Claude 5.0 对竞品分析」, Solo Dev 看到「Claude 5.0 升级指引」 |
| **P-L2: Project Context** (v2.5) | 用户填写「我的项目」 | 按项目场景过滤 | 「我的项目用 Claude 4.5 + LangChain + Vue」→ 看到「Claude 5.0 + LangChain 兼容性 + Vue 集成示例」 |
| **P-L3: Personal Knowledge Graph** (v3) | 6 个月使用 + 行为数据 | 个人知识子图 | 「你 3 个月前收藏过 MCP, 关注 Agent, 忽略 Robotics」 → 看到「Agent 工程化拐点 6 个月内到, 准备路径 X」 |

**P-L3 是终极护城河**: 同样一个 Claude 5.0 新闻, 100 个用户看到 100 种「对他意味着什么」。这种**深度个人化, 没有 6 个月用户历史根本做不出来**。

### P.3 Personal Knowledge Graph (v3 终极资产)

**数据结构**(M13 提案, 未来):

```typescript
// 概念示意, v3 实施时细化
interface PersonalKG {
  user_id: string
  entities: {
    models: { id: string; first_seen: string; usage_count: number; opinion: 'love' | 'neutral' | 'avoid' }[]
    tools: { id: string; usage_count: number; integrated: boolean }[]
    projects: { id: string; tech_stack: string[]; status: 'active' | 'paused' | 'abandoned' }[]
    people: { id: string; role: 'mentor' | 'peer' | 'competitor'; trust: 1-5 }[]
  }
  edges: { from: string; to: string; type: 'uses' | 'replaces' | 'competes_with'; weight: number }[]
  temporal_history: EventLog[]  // 用户 6 个月的关注/收藏/标记
}
```

**价值**:
- 用户的关注领域 = 自动推荐 Daily Brief 排序
- 用户的技术栈 = 自动推荐 Opportunity (e.g. 「你的栈里有 LangChain, 现在有 LangGraph 替代」)
- 用户的项目状态 = 自动生成 Future Watch (e.g. 「你的项目 6 个月没更新, 建议优先看 X」)

**护城河**:
- 用户用 6 个月, AI Hub 比任何新工具都「更懂他」
- 切换到新产品 = 从 0 开始积累, 用户的沉没成本巨大
- **新进入者必须等 6 个月才能追平 —— 但老用户已经离不开**

### P.4 冷启动问题 (P-L1 → P-L2 → P-L3 的递进)

**核心难题**: Personal Intelligence 需要数据, 但新用户没数据。

**解决路径**:

```
P-L1 (v2): Persona 选择
  → 用户打开 → 选「我是 Solo Dev / Founder / PM」
  → 立即享受 P-L1 价值 (不需冷启动)
  → 同时开始收集数据 (点击 / 收藏 / 关注)

P-L2 (v2.5): Project 填写 (optional)
  → 30% 用户会填 (P-L1 → P-L2 转化)
  → 填了的用户享受更深度的过滤
  → 其他人继续 P-L1

P-L3 (v3): 行为自动学习
  → 6 个月后, P-L1/P-L2 数据积累到 1000+ 事件
  → 后台自动学习个人关注模型
  → 突然从「通用过滤」跳到「精准个人化」
  → 用户的「啊它懂我」时刻 (aha moment)
```

**关键**: P-L1 必须是**立刻有价值**的(不需冷启动), 否则用户连 v2 都不愿意付。

### P.5 Personal Intelligence 的「不可替代性」

| 攻击 | 防御 |
|---|---|
| 新竞品抄 Daily Brief | 1 周, AI Hub 用 Habit Loop 抢用户 |
| 新竞品抄 Decision Card | 1 月, AI Hub 用 3 个月用户反馈优化 |
| 新竞品抄 Personal Intelligence | **6 个月起步**, 追不上老用户 |
| 大厂做 Personal Intelligence | **大厂必须做通用, 做不了个人**(隐私 / 商业模式冲突) |

**结论**: Personal Intelligence = 唯一「6 个月内无法复制」的护城河。

### P.6 隐私与数据所有权 (v3 必须解决)

**用户数据原则**:
- 用户行为数据**永远属于用户**(导出 / 删除 / 转移必须支持)
- LocalStorage 优先, 服务端同步 opt-in
- AI Hub 是「**个人 AI 知识子图的托管人**」, 不是「所有者」

**商业化平衡**:
- 免费版: P-L1 (Persona) + 不保存长期行为
- 付费版: P-L2/L3 (Project + KG) + 服务端加密保存

**核心命题**: **用户应该愿意把自己 6 个月的数据交给 AI Hub**, 因为 AI Hub 是「唯一替我思考 AI 变化的产品」。这不是技术问题, 是**信任问题**。

---

### J.1 圣经改动 → 工程提案流程

```
[圣经层面] (本文档)
  用户/产品负责人提议改动
  → 更新本文档 (圣经)
  → 决策: 「v1.1 提案」/「v2 提案」/「不接受」

[工程层面] (PRD §10.11 协议)
  圣经改动需要落地时:
  → 在 docs/proposals/ 创建 YYYYMMDD-[name].md
  → 走 §10.11 协议: 扩展 (optional 字段) 优先, 不破坏现有
  → AI 协作: 修改模块 + 更新 handoff §6

[代码层面]
  → 实施 → 测试 → 自检 → 上下文回传
```

### J.2 圣经与 PRD 的边界清单

| 主题 | 谁负责 | 说明 |
|---|---|---|
| 产品定位 / Persona | 圣经 | PRD 不改 |
| IA / 路由表 (新增) | 圣经提案 → PRD §3.1 扩展 | 不删除原路由 |
| Decision Card 字段 | 圣经提案 → PRD §12.2 扩展 (optional) | 走 §10.11 |
| Opportunity Item | 圣经提案 → 新建 `types/opportunity.ts` | 不影响现有 types |
| LLM prompt 升级 | 圣经提案 → M3 实施时由用户拍板 | 兼容旧 prompt |
| 模块 / 工程接口 | PRD 宪法 | 圣经不越界 |
| 包列表 / 技术栈 | PRD §6.1 | 圣经不越界 |
| AI 协作协议 | PRD §10 | 圣经不越界 |
| 成本 / 配额 | PRD §9 | 圣经不越界 |
| 模块依赖图 | PRD §6.3 | 圣经不越界 |

### J.3 圣经提案的模板 (v1.1 起的所有圣经改动)

```markdown
# 圣经提案: YYYYMMDD 简要描述

## 现状
当前用户价值/体验是什么, 缺什么

## 提议改动
具体要加什么 / 改什么

## 影响的 PRD 章节
- §X.Y ... (必须列出, 走 §10.11 协议)
- §X.Z ...

## 工程影响
- 模块: M[X] / 新模块
- 接口: optional 字段 / 不破坏现有
- 工期: 0.5 天 / 1 天

## 替代方案
至少 2 个 (A 加 optional / B 新模块 / C 不做)

## 商业化影响
关联 §D 哪一层

## 决策 (实施时填)
- 选 A/B/C
- 工期: ...
- 验证: ...
```

存放在 `docs/proposals/`, 文件名 `YYYYMMDD-bible-[name].md` 区分于工程 proposal。

### J.4 圣经的「修改半径」

| 改动类型 | 是否需要走协议 |
|---|---|
| 调整用户价值 / Persona 描述 | 直接改 (圣经自有) |
| 新增 Opportunity 类型 | 提案 + 走 §10.11 |
| 新增 Decision Card 字段 | 提案 + 走 §10.11 |
| 新增 IA 路由 | 提案 + 走 §10.11 (M9) |
| 升级 LLM prompt | 提案 + M3 用户拍板 |
| 改变后台 L0–L4 分类 | ❌ **不通过** (PRD 已有) |
| 改模块依赖图 | ❌ **不通过** (PRD 宪法) |
| 改 AI 协作规范 | ❌ **不通过** (PRD 宪法) |

---

## K. 待用户拍板的决策清单

> 圣经本身不决策,决策权在用户 / 产品负责人。下列事项在 v1.1 / v2 启动前必须拍板。

### K.1 v1.1 启动前 (建议 1 周内决定) — **v1.2 已拍板**

```
✓  1. 圣经引入决策     [x] 接受圣经, 作为 PRD 第 0 章
                        拍板时间: 2026-07-03

✓  2. Decision Card    [x] 接受 §E.2 提案, M3 实施时启用
     字段扩展            含义: M3 实施时, IntelItem 必加 decision? optional 字段

✓  3. Opportunity      [x] v1.1 启动 (M7 扩展)
     Center               含义: M7 实施时, OpportunityView + OpportunityItem schema 一起做

✓  4. 前台四层 IA       [x] 接受 §G.4 路由升级
                        含义: M9 实施时, /radar /opportunity /timeline /research /future 5 个新路由一起加

✓  5. v1.1 战略层升级   [x] 全部接受:
     (v1.1 圣经新增)       - §A 四问结构 (Q1/Q2/Q3/Q4)
                           - §B.4 Habit Loop 设计 (5 分钟仪式 + 早晚双接触)
                           - §H 升级为 Opportunity Intelligence (5 维判断)

□  6. Future Watch      [x] v2 启动  ⚠️ 重要变化
     启动决策             原 §I.3 路线图 v1.5 (2027 Q1) 段取消
     (v1.1 圣经新增)       推迟到 v2 (2027 Q2-Q3)
                           M10-future 模块提案冻结到 v2 启动前
                           含义: v1 阶段不再实现 /future 路由与 FutureView

✓  7. Personal         [x] 接受 §P 3 阶段 (P-L1 Persona → P-L2 Project → P-L3 KG)
     Intelligence 路线     含义: v2 上 P-L1, v2.5 上 P-L2, v3 上 P-L3
     (v1.1 圣经新增)       M11 (Persona 存储) 提案保留, 实施推迟到 v2
```

### K.2 v2 启动前 — **v1.2 已拍板**

```
✓  8. 商业化模型       [x] §D.1 四层订阅
                        含义: Layer 1 免费 / Layer 2 ¥9-19 / Layer 3 ¥19-49 / Layer 4 ¥39-99

✓  9. 自用验证         [x] 愿意为 Decision Card + Opportunity Intelligence 付 ¥29/月
                        含义: 自用验证 ✅ 通过, v2 商业化可以启动

✓ 10. Personal         [x] 接受 v3 路线 (§I.3, P-L1 → P-L2 → P-L3)
     Intelligence 路线     含义: 3 阶段都做, 不简化, 不取消
     (替代原「知识图谱」)
```

### K.3 长期决策 (v3+) — **v1.2 已拍板**

```
✓ 11. 用户系统         [x] 引入用户系统 (多用户 / 协作)
                        ⚠️ 重要变化: PRD §1.3「v1 不做账号」保持, v2 推翻引入
                        含义: v2 必须做账号系统, 推翻 PRD §1.3 限制
                              (提案走 PRD §10.15 全局评审协议)

✓ 12. 开源             [x] 不开源 → **v1.3 翻转: v1 免费开源** (2026-08-02)
                        含义: v1 公开源码 + 微信赞赏码 (免费开源定位);
                              v2 再评估商业化 (K.2 #8 四层订阅届时重新拍板)
                              (翻转记录: session 2026-08-02.md v1.1.41)

✓ 13. 企业版 (B2B)     [x] 暂时不做
                        含义: v3 路线图中企业版移除, 重新规划
```

### K.4 拍板总览 (v1.2 起, 13 条全部接受)

```
K.1 (v1.1 启动前):   7/7 接受 (含 1 项推迟: Future Watch v2 启动)
K.2 (v2 启动前):     3/3 接受
K.3 (长期 v3+):      3/3 接受 (K.12 于 v1.3 翻转: v1 免费开源)
合计:                13/13 接受
```

### K.5 拍板驱动的圣经 + PRD 改动 (v1.2 待办)

```
[圣经自身改动]
  □ §I.3 路线图 v1.5 段删除 (Future Watch 推迟到 v2)
  □ §O Future Watch 头部加 "v2 启动" 标记
  □ §M 版本日志升 v1.2
  □ §A.1 决策表加拍板引用

[PRD 改动 (走 §10.15 全局评审)]
  □ §1.3 拆分: v1 不做账号 (保持) + v2 引入账号 (新增)
  □ §15 v2 路线加「账号系统」「订阅支付」「多用户协作」
  □ §15 v3 路线移除「企业版 B2B」段 (暂时不做)

[模块提案 (走 §10.11 协议)]
  □ M3 升级: IntelItem 加 decision? 字段 (optional, K.2)
  □ M7 升级: OpportunityView + OpportunityItem schema (K.3)
  □ M9 升级: 5 个新路由 (K.4)  - /future 除外
  □ M11 提案: Persona 存储 (K.7 推迟到 v2)
  □ M12 提案: 推送服务 (v2 启动, 用于 Habit Loop 触发)
  □ M10 提案: Future Watch (K.6 推迟到 v2 启动前)
```

---

## L. 附录: 圣经与 PRD 的索引对照表

| 圣经章节 | 对应 PRD 章节 | 关系 |
|---|---|---|
| §A 产品定位 | §2 产品定义 | 圣经扩展, v1.1 加 Q4「未来」轴 |
| §B 用户价值 (含 §B.4 Habit Loop) | §2.2 不做什么 | v1.1 圣经补 Habit Loop |
| §C Persona | (无) | 圣经新增 |
| §D 商业化 | §1.3 非目标 (v1 不做) | 圣经为 v2+ 规划, v1 不变 |
| §E 决策情报 | §4.2 情报解析 | 圣经扩展, 走 §10.11 |
| §F 情报生命周期 | §11 数据流 | 圣经扩展, 11 步 vs PRD 6 步 |
| §G 前台四层 | §3 信息架构 | **v1.2 修补**: K.6 推迟后, /future 路由在 v1 移除 (保留 §G.4 路由表注释); /me v3 占位保留 |
| §H Opportunity Intelligence | §2.1 L2 成本与激励 | **v1.1 升级**: Center → Intelligence, 加 5 维判断 |
| §I 护城河 (3 道防线) | §15 后续迭代 | **v1.1 重写**: 3 道防线 vs v1.0 单点护城河 |
| §J 对接规则 | §10.11 接口变更协议 | 圣经借用 PRD 协议 |
| §K 决策清单 | (无) | v1.2 13/13 全接受, K.6 推迟 / K.11 推翻 PRD §1.3 |
| **§N 竞争定位** | (无) | **v1.1 新增**: 6 渠道对比矩阵 + 3 道防线 |
| **§O Future Watch** | (无) | **v1.1 新增**: 5 维预判 + 反信号机制 |
| **§P Personal Intelligence** | (无) | **v1.1 新增**: 3 层次 P-L1/L2/L3, 终极护城河 |

---

## M. 附录: 圣经版本日志

| 版本 | 日期 | 变更 | 编制 |
|---|---|---|---|
| v1.0 | 2026-07-03 | 初版, A–K 章节完整 (定位/Persona/Decision/Opportunity/Lifecycle/IA/护城河/对接) | Claude Opus 4.8 |
| v1.1 | 2026-07-03 | **战略层升级**: ① §A 加 Q4「未来」轴 (三层→四问) ② §B.4 新增 Habit Loop (5 分钟仪式 + 早晚双接触) ③ §H 升级为 Opportunity Intelligence (5 维隐式机会判断) ④ §I 护城河重写为 3 道防线 ⑤ §G.4 路由加 /future + /me ⑥ 新增 §N 竞争定位矩阵 ⑦ 新增 §O Future Watch ⑧ 新增 §P Personal Intelligence 终极护城河 ⑨ §K 决策清单加 4 条战略决策 ⑩ 顶部 Tab 由 5 个扩为 6 个 (加 Future) | Claude Opus 4.8 |
| **v1.2** | 2026-07-03 | **决策拍板版**: ① §K 13/13 全部接受 (K.1-K.13 标 [x]) ② K.6 推迟: Future Watch v1.5→v2 启动, §I.3 路线图 v1.5 段删除, §G.4 路由去掉 /future, G.5 Tab v1 阶段 5 个 (v2 再加 Future) ③ K.11 推翻: PRD §1.3 v2 引入账号系统 (M15 提案) ④ K.13 推迟: 企业版 B2B v3 路线图移除 ⑤ 沉淀 proposal: `docs/proposals/20260703-bible-v11-decisions.md` | Claude Opus 4.8 |
| **v1.2 修补** | 2026-07-07 | **决策拍板落地修订** (5 项, 全部 product-layer 自有改动, 走圣经 §J.4 第 1 行不触发 §10.11): ① 头部加 v1.1→v1.2 变更清单 ② §A.1 四问后加 K.5a + K.6 拍板引用 ③ §I.3 路线图 v1.5 段真正删除 (从 ~~删除线~~ 改为真正移除) ④ §O 头部 v2 启动标记 (已写, 本次确认) ⑤ §L §G 行更新为 v1.2 状态 (v1.1 文本过期) | Claude Opus 4.8 |
| **v1.3** | 2026-08-02 | **K.12 翻转 (用户拍板)**: 不开源 → v1 免费开源 + 赞赏码; v2 再评估商业化。代码侧: AboutView 定位改免费开源 + 赞赏码 (public/reward.jpg), 移除"私有商业化"license 段 | DeepSeek V4 Flash |

---

> **结语 (v1.2)**: 这份圣经是 PRD 的**产品层**补充,不是替代。工程实现继续以 PRD §6/§10 为宪法,所有 M0–M9 继续按 module-specs 执行;但 PRD 缺的产品视角 (用户、价值、决策、机会、护城河、**竞争、习惯、未来、个人化**) 全部在本圣经补全。
>
> **v1.2 战略拍板总结** (13/13 接受):
> - K.1: 圣经作为 PRD 第 0 章 ✓
> - K.2: M3 实施时启用 Decision Card 字段 ✓
> - K.3: v1.1 启动 Opportunity Center (M7) ✓
> - K.4: M9 加 4 个新路由 (不含 /future) ✓
> - K.5: §A 四问 + §B.4 Habit Loop + §H Opportunity Intelligence ✓
> - K.6: **Future Watch 推迟到 v2** ⚠️
> - K.7: §P 3 阶段全做 (P-L1/L2/L3) ✓
> - K.8: §D.1 四层订阅 ✓
> - K.9: 自用验证 ¥29/月 通过 ✓
> - K.10: 接受 v3 路线 ✓
> - K.11: **v2 引入账号系统** (推翻 PRD §1.3) ⚠️
> - K.12: 不开源 ✓ → **v1.3 翻转: v1 免费开源 + 赞赏码** ⚠️ (2026-08-02)
> - K.13: 企业版 B2B 暂时不做 ✓
>
> **圣经的核心命题** (v1.3):
>
> ```
> PRD 造了「AI Hub 是什么」       +  圣经讲清「AI Hub 为什么存在」
>                                            + 「为什么用户会回来」
>                                            + 「为什么别人抄不走」
>                                            + 「13 条战略决策已拍板」
> ```
>
> 两者合并, AI Hub 才真正完整 —— **产品定位、习惯养成、竞争壁垒、护城河、战略拍板** 5 个维度都有了答案。
>
> **下一步**:
> 1. v1 实施: M3 启用 Decision Card + M7 启动 Opportunity Intelligence + M9 加 4 个新路由
> 2. v2 实施前: 走 PRD §10.15 全局评审修改 §1.3 (K.11 账号) + §15 (移除企业版) + M10/M11/M12/M15 提案
> 3. 完整决策沉淀: `docs/proposals/20260703-bible-v11-decisions.md`
