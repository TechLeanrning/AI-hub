# Proposal: 2026-08-01 决策卡闭环 (action_items + risks + impact_level)

- status: **accepted** (用户 2026-08-01 拍板 3 项: v1+v2 都做 / optional 字段 / 加 impact_level)
- decided_by: 用户 (产品负责人)
- proposed_at: 2026-08-01
- proposed_by: DeepSeek V4 Flash
- severity: **L3** (走 PRD §10.11 接口变更协议 — 改 types/ 全局类型)
- related:
  - 圣经 v1.2 §E 决策情报 (E.2 字段规范 + E.4 prompt 升级 + E.5 金标准)
  - 圣经 v1.2 §K.2 (M3 实施时启用 Decision Card 字段)
  - `docs/proposals/2026-07-21-intelligence-pipeline-v2.md` (v2 事件层, 本次在其 Event 上扩展)

---

## 1. 现状

圣经 §E.2 决策卡 5 件套 (recommendation / impact_level / action_items / risks / timeframe):

| 字段 | v2 Event 层 | v1 IntelItem 层 |
|---|---|---|
| recommendation | ✅ 已有 (平铺) | ❌ 无 |
| impact_level 1-5 | ❌ 无 (有 4 维 impact 1-10) | ❌ 无 |
| action_items 3-5 | ❌ 无 | ❌ 无 |
| risks 1-3 | ❌ 无 | ❌ 无 |
| timeframe | ✅ 已有 (平铺) | ❌ 无 |

**用户痛点**: 事件卡显示 "立即行动" 红徽章, 但不知道**具体做什么** —— 圣经 §E.5 金标准第 1 条 "看完知道下一步该做什么" 未达标。产品定位是 "决策工具" (圣经 §D: 只有决策能收费), 决策卡是核心差异化。

## 2. 提议改动

### 2.1 types/event.ts (v2, 平铺 — 与现有 recommendation/timeframe 风格一致)

```ts
export interface Event extends EventCandidate {
  // ...既有字段不变
  /** 1-5 影响等级 (圣经 §E.2, 与 impact 4 维并存, 展示用单值) */
  impact_level?: number
  /** 3-5 条具体行动建议 (圣经 §E.2, 禁"保持关注"空话) */
  action_items?: string[]
  /** 1-3 条主要风险 (圣经 §E.2) */
  risks?: string[]
}
```

### 2.2 types/intel.ts (v1, 嵌套 — 严格按圣经 E.2, IntelItem 无顶层 recommendation/timeframe)

```ts
export interface IntelItem extends RawItem {
  // ...既有字段不变
  decision?: {
    recommendation: 'act_now' | 'monitor' | 'ignore' | 'wait_for_more_info'
    impact_level: 1 | 2 | 3 | 4 | 5
    action_items: string[]
    risks: string[]
    timeframe: 'today' | 'this_week' | 'this_month' | 'this_quarter' | 'watch'
  }
}
```

### 2.3 LLM prompt (2 处)

- `event-ranker.ts` EVENT_RANK_PROMPT: 加 impact_level/action_items/risks 输出 + §E.5 金标准规则 (行动必须具体可执行, 禁空话, 至少 1 条今天/本周可做; 可选字段无法判断时省略)
- `llm-client.ts` SCORE_PROMPT (v1): 加 decision 嵌套输出 (同样可选)

### 2.4 组装校验 (非法值丢弃, 不写字段)

- `event-ranker.ts`: `sanitizeImpactLevel` (1-5 数字) / `sanitizeStringArray` (过滤非字符串空串) / `sanitizeRecommendation` / `sanitizeTimeframe` (枚举校验, 原代码无运行时校验, 本次顺手补)
- `llm-client.ts`: `sanitizeDecision` (recommendation/timeframe/impact_level 枚举校验 + action_items 非空, 任一非法 → 整个 decision 丢弃)

### 2.5 UI

- 新建共享组件 `components/common/DecisionCard.vue` (纯展示, props 归一化): AI 建议标题 + recommendation 色码徽章 + impact_level 星标 (★1-5) + 建议行动 (✔) + 风险 (⚠) + 时间窗口
- 装配 3 处: EventCard 展开态 / EventDetailView / InsightDetailView
- 全部字段 optional, 无内容整卡不渲染 (IDB 旧数据兼容)

## 3. 影响面

- `src/types/event.ts` (L3): Event +3 optional 字段
- `src/types/intel.ts` (L3): IntelItem +1 optional 嵌套字段
- `src/lib/event-ranker.ts`: prompt + 组装 + 4 个 sanitize helper
- `src/lib/llm-client.ts`: SCORE_PROMPT + ScoreResult + sanitizeDecision + classifyIntel 组装
- `src/components/common/DecisionCard.vue` (新): 共享组件
- `src/components/intel/EventCard.vue`: 展开态装配 (删旧 timeframe 行, 决策卡接管)
- `src/views/EventDetailView.vue` / `src/views/InsightDetailView.vue`: 装配
- IDB 旧数据: 无新字段 → UI v-if 降级, 无迁移
- LLM 输出变化: event_rank / score task prompt 扩展, 旧输出兼容 (字段缺失 = optional)

## 4. 替代方案

- A (选): optional 字段 + 校验丢弃 + UI v-if — 兼容旧数据, 最小破坏
- B: 必填字段 + 兜底空数组 — 类型严格, 但旧数据读出来缺失需额外兼容, UI 判断更复杂
- C: 不做 — 决策卡停留在 "半卡" (有推荐没行动), §E.5 金标准不达标

## 5. 风险评估

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| LLM 偶发不输出数组字段 | 中 | 低 | optional 不写 + UI 不渲染 |
| LLM 输出非法枚举/越界值 | 低 | 低 | sanitize 丢弃整个 decision |
| prompt token 增加 (~1.5k/轮 v2, ~200/批 v1) | 高(必然) | 低 | 配额内 (v2 每轮总 ~8k, 月 ~20k < 配额) |
| 旧数据 7 天保留期无新字段 | 高(必然) | 低 | v-if 降级 |

## 6. 决策记录

| # | 决策 | 拍板 |
|---|---|---|
| 1 | 实施范围 | **v1 + v2 都做** (圣经 K.2 原文 IntelItem.decision?, 双路径都有决策卡) |
| 2 | 字段形态 | **optional 字段** (圣经 F.4 "扩展 + optional 字段" 原则) |
| 3 | impact_level | **加** (严格按圣经 E.2, 与 4 维 impact 并存) |

## 7. 验证方式

- 单测: event-ranker.test.ts (新建 12 case) / llm-client.test.ts (+5) / EventCard.test.ts (+3) / EventDetailView.test.ts (新建 6) / InsightDetailView.test.ts (+2)
- typecheck + lint
- dev 端到端: 抓取后 EventCard 展开态 / EventDetailView / (legacy) InsightDetailView 显示 "AI 建议" 卡
