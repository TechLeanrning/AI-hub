# v1.1.5 Infra 微调 — score 语义反转 + 7:3 比例 + 同步刷新 + prompt 系统化重写

- status: accepted (用户 2026-07-14 拍板)
- decided_by: Owner
- supersedes: docs/proposals/2026-07-14-infra-ranking-v3.md (v1.1.3 实施 1 天即部分推翻)
- related: 2026-07-14-infra-ranking-v3.md (v1.1.3 基础), 2026-07-14-infra-ranking-v2.md (v1.1.2 历史, 已 superseded)

## 1. 决策摘要 (用户拍板)

| # | 子决策 | 拍板 | v1.1.3 旧值 |
|---|---|---|---|
| 1 | 排名字段语义 | **`position` → `score`, 1-10, 10=最强** | position 1-10, 1=最强 |
| 2 | 8 维度末位 | **`cost` → `tool`** (工具调用) | cost (性价比) |
| 3 | 国内:海外比例 | **7:3** | 6:4 |
| 4 | Prompt 风格 | **3 个系统化 prompt** (RANKING_SYSTEM / CAMPAIGNS_SYSTEM / PRICING_SYSTEM, `##` 结构化 + "真实性 > 数量" 哲学) | 自由 prompt, 软约束 |
| 5 | 查询数 | **campaigns 4→5, pricing 3→4, ranking 不变 3** | ranking 3 / campaigns 4 / pricing 3 |
| 6 | 单 query 拿多少 | **maxResults: 10 → 15** | maxResults: 10 |
| 7 | 老模型防御 | **`OLD_MODEL_PATTERNS` regex 黑名单** 硬过滤 (gpt-3/4 / claude-2/3 / claude-instant / deepseek-v2/3 / qwen-1/2 / glm-3/4 / mistral-7b / llama-1/2 / step-1v) | 无 (LLM 返啥就显示啥) |
| 8 | LLM 返空兜底 | **`FALLBACK_CAMPAIGNS` (5) + `FALLBACK_PRICING` (9)** | 无 (空表格 → 空数组) |
| 9 | pricing filter 放宽 | **`inputPrice > 0 \|\| outputPrice > 0`** (旧 AND) | 两者都 > 0 |
| 10 | campaign link 校验 | **只检查 `https://`**, 非法 group 降级 'other' (旧 过滤掉) | in-allowed-set + 非法 group 过滤 |
| 11 | meta.source 标识 | **`'llm-fetched-v1.1.5' as const`** | 'llm-fetched-v1.1.3' |
| 12 | 配额日限 | **30 → 60** (查询数翻倍) | 30 calls/天 |
| 13 | 诊断日志 | **rowCount=0 时 dump raw LLM 输出** (前 500 字符) | 无 |
| 14 | 同步刷新 | **3 组件各自 refresh 按钮 + 页面级 "🔄 刷新全部" 按钮** (并行刷 3 section) | 只有单 section refresh, 无页面级全刷 |

**核心定位不变**: 仍是 v1.1.3 "AI 模型市场 dashboard", 但数据质量和 UX 同步性提升。

## 2. v1.1.5 实施范围 (~5 文件, ~150 行新增/修改)

### 2.1 Schema 变更 (L3)

`src/types/source.ts`:
- ❌ `ModelRanking.position` → **`ModelRanking.score`**: 1-10, **10=最强** (vs 旧 1=最强)
- ✅ `RankingDimension` 末位 `'cost'` → **`'tool'`** (8 维同步)
- ✅ `DIMENSION_LABELS.cost` `'性价比'` → **`DIMENSION_LABELS.tool` `'工具调用'`**

### 2.2 `lib/sources-ranking-llm.ts` 改造 (~80 行修改)

**常量**:
- `DOMESTIC_RATIO`: 6 → **7**
- `OVERSEAS_RATIO`: 4 → **3**
- `DAILY_LLM_CALL_LIMIT`: 30 → **60**

**新增 `OLD_MODEL_PATTERNS` 黑名单** (per user 2026-07-14 反馈 "10 个不是最新的模型"):
```typescript
const OLD_MODEL_PATTERNS = [
  /gpt-?[34]\b/i, /gpt-?3\.5/i,
  /claude-?[23]\b/i, /claude-?instant/i,
  /deepseek-?v[23]\b/i,
  /qwen-?[12]\b/i,
  /glm-?[34]\b/i,
  /mistral-?7b/i,
  /llama-?[12]\b/i,
  /step-?1v/i  // stepfun 老模型
]
// 排除: /step-?\d/i (新系列 step-3 保留)
```

**新增 `FALLBACK_CAMPAIGNS`** (5 entries, confidence 0.5):
```typescript
const FALLBACK_CAMPAIGNS: VendorCampaign[] = [
  { vendor: 'deepseek', title: '新用户送 $100 credits', ..., group: 'pricing', confidence: 0.5, ... },
  { vendor: 'openai', title: 'ChatGPT Plus 订阅', ..., group: 'plan', confidence: 0.5, ... },
  { vendor: 'anthropic', title: 'Claude Pro 订阅', ..., group: 'plan', confidence: 0.5, ... },
  { vendor: 'qwen', title: '通义千问 API 免费额度', ..., group: 'pricing', confidence: 0.5, ... },
  { vendor: 'glm', title: '智谱 AI GLM 开发者计划', ..., group: 'plan', confidence: 0.5, ... }
]
```

**新增 `FALLBACK_PRICING`** (9 entries):
```typescript
const FALLBACK_PRICING: PricingRecord[] = [
  { vendor: 'deepseek', model: 'deepseek-v4', inputPrice: 0.27, outputPrice: 1.1, contextWindow: 128000, ... },
  { vendor: 'openai', model: 'gpt-5.6', inputPrice: 8.0, outputPrice: 24.0, contextWindow: 256000, ... },
  { vendor: 'anthropic', model: 'claude-opus-4.8', inputPrice: 30.0, outputPrice: 150.0, contextWindow: 200000, ... },
  { vendor: 'qwen', model: 'qwen3-max', inputPrice: 0.4, outputPrice: 1.2, contextWindow: 128000, ... },
  { vendor: 'google', model: 'gemini-3-pro', inputPrice: 3.5, outputPrice: 10.5, contextWindow: 1000000, ... },
  { vendor: 'glm', model: 'glm-5.2', inputPrice: 1.0, outputPrice: 3.0, contextWindow: 128000, ... },
  { vendor: 'doubao', model: 'doubao-seed-1.6', inputPrice: 0.8, outputPrice: 2.0, contextWindow: 128000, ... },
  { vendor: 'kimi', model: 'kimi-k2', inputPrice: 0.15, outputPrice: 0.6, contextWindow: 128000, ... },
  { vendor: 'minimax', model: 'minimax-M3', inputPrice: 1.0, outputPrice: 8.0, contextWindow: 128000, ... }
]
```

**Prompt 系统化重写** (3 段 `##` 结构化):

**RANKING_SYSTEM** (per user 提供的"行业研究分析师"版本):
```
你是 AI 行业研究分析师 (2026 年 7 月)。基于联网搜索的真实信息, 推断当前最受关注的 Top 10 大语言模型。
## 角色
- 你是行业研究分析师, 客观中立, 拒绝编造
## 任务
- 基于真实搜索结果, 评选 2026 年 7 月最值得关注的 Top 10 LLM
## 评分依据 (40%+30%+20%+10%)
- 40% 综合能力 (benchmark + 社区口碑)
- 30% 厂商实力 (市场份额 + 资源投入)
- 20% 时效性 (2026 年最新发布/更新权重高)
- 10% 价格因素 (性价比)
## 约束
- 国内为主, 海外为辅, 比例参考 7:3 但请据搜索结果实际分布调整
- 2026 年最新旗舰优先, 老模型 (gpt-4 / claude-3 等) 排除
- vendor/model 名必须可识别
## 真实性优先
- 仅返回搜索结果支持的 model, 禁止编造
- 不确定的 model 宁可少, 不要凑数
```

**CAMPAIGNS_SYSTEM** (per user 提供的"行业活动情报分析师"版本):
```
你是 AI 行业活动情报分析师。负责汇总各厂商最新的开发者计划 / 用户激励 / 活动赛事。
## 角色
- 行业活动情报员, 真实事件驱动
## 任务
- 从搜索结果提取每个 vendor 的活动/计划/激励信息
- 优先级: 7:3 国内:海外
## 真实性 > 数量
- 仅返回有真实证据 (官方页/权威媒体) 的活动
- LLM 偏题/编造的活动不要
## 6 group 分类
- plan: 订阅计划 (coding_plan / token_plan)
- pricing: 价格激励 (credits / discount / free_tier)
- event: 活动赛事 (hackathon / dev_incentive)
- education: 学习资源 (tutorial / docs)
- community: 社区 (forum / discord)
- other: 其他
```

**PRICING_SYSTEM** (per user 提供的"API 价格分析师"版本):
```
你是 API 价格分析师。汇总各厂商 LLM API 当前公开报价。
## 角色
- API 价格分析, 数据准确性优先
## 任务
- 抓取 2026 年最新 API 价格 (inputPrice + outputPrice, 元/千 tokens)
- 4 query: 主流厂商官网 / 价格对比页 / 社区报价
## 真实性优先
- 仅返回有明确官方报价的 (URL 可点)
- 老模型 (gpt-4 / claude-3 / deepseek-v3 / stepfun) 排除
- 输入价或输出价任一明确即可
```

**RANKING_USER_TEMPLATE** 加 model 版本号强制:
```
...
每一行必须包含明确完整模型版本号
model 必须包含: 主版本号 + 产品等级后缀 (如官方存在, e.g. claude-opus-4.8 / gpt-5.6)
...
```

**查询数与 maxResults**:
- ranking: 3 query 不变
- campaigns: 4 → **5** query, `maxResults: 10 → 15`
- pricing: 3 → **4** query, `maxResults: 10 → 15`

**Filter 改造**:
- ranking: `position 1-10` → **`score 1-10`**; 越界 (e.g. 99) 丢; 加 OLD_MODEL_PATTERNS 二次过滤
- campaigns: link 校验只检查 `https://` (旧 in-allowed-set 取消); 非法 group 降级 'other' (旧 过滤掉); deadline < today 过滤掉 (v1.1.4 引入, v1.1.5 保留)
- pricing: `inputPrice > 0 && outputPrice > 0` → **`inputPrice > 0 || outputPrice > 0`** (旧 AND 改 OR, 接受 LLM 部分返价)

**诊断日志** (新增):
```typescript
if (rows.length === 0) {
  log.warn('LLM 返 0 行, raw output dump (前 500 字符):', { raw: content.slice(0, 500) })
}
```

**meta.source** (v1.1.5 新标识):
```typescript
meta: { source: 'llm-fetched-v1.1.5' as const }
```

### 2.3 `components/infra/PricingBoard.vue` 改造 (~30 行)

- 加 `loading?: boolean` prop (默认 false)
- 加 `refresh` emit
- 加 "刷新价格" / "刷新中..." 按钮 (`:disabled="props.loading"`, `data-test="pricing-refresh-btn"`)
- sourceLabel 识别 `'llm-fetched-v1.1.5'` (新) + 历史 v1.1.3 / v1.1.2
- empty state 改 "暂无价格数据, 点击 '刷新价格' 或页面 '刷新全部' 加载" (引导用户刷新)

### 2.4 `views/InfraView.vue` 改造 (~15 行)

- 解构加 `refreshAll` (从 useInfra)
- 加 `handleRefreshAll` 包装函数 (调 refreshAll + refreshQuotaInfo)
- header 加 "🔄 刷新全部" 按钮 (`data-test="refresh-all-btn"`, `:disabled="loading"`)
- PricingBoard 绑 `:loading="loading"` + `@refresh="refreshLlmPricing"`

### 2.5 单测覆盖 (~6 新 case)

`sources-ranking-llm.test.ts`:
- v1.1.5 constants: EXPECTED_RANKING_COUNT=80, DOMESTIC_RATIO=7, OVERSEAS_RATIO=3, DAILY_LLM_CALL_LIMIT=60
- v1.1.5 campaigns 5 query (旧 4)
- v1.1.5 pricing 4 query (旧 3)
- v1.1.5 link 校验只检查 `https://`
- v1.1.5 FALLBACK_CAMPAIGNS (LLM 返空 → 5 entries)
- v1.1.5 FALLBACK_PRICING (LLM 返空 → 9 entries)
- v1.1.5 pricing filter 放宽 (只 inputPrice 也保留)
- v1.1.5 OLD_MODEL_PATTERNS 黑名单 (gpt-4 / claude-3 / deepseek-v3 / stepfun 丢)

`PricingBoard.test.ts`:
- 渲染 refresh 按钮
- refresh 按钮 → emit refresh
- loading=true → 按钮禁用 + "刷新中..."

`InfraView.test.ts`:
- header 有 "刷新全部" 按钮 → 点击触发 refreshAll
- loading=true → "刷新全部" 按钮禁用
- PricingBoard refresh 按钮 → 触发 refreshLlmPricing

## 3. L 级别判定 (PRD §10.9)

| 改动 | L 级别 | 依据 |
|---|---|---|
| `ModelRanking.position` → `ModelRanking.score` | **L3** | 字段重命名 + 语义反转 (type 系统报 breaking) |
| `RankingDimension` `'cost'` → `'tool'` | **L3** | enum 成员删/改 |
| `DOMESTIC_RATIO` / `OVERSEAS_RATIO` 6:4 → 7:3 | L2 | 常量调整, 不破坏接口 (消费者用变量) |
| `DAILY_LLM_CALL_LIMIT` 30 → 60 | L2 | 同上 |
| 3 个 prompt 系统化重写 | L2 | 内部实现, LLM 输出 schema 不变 |
| 5/4 query + maxResults 15 | L2 | 内部实现, 消费者只看到最终数组 |
| `OLD_MODEL_PATTERNS` 黑名单 | L2 | 内部 filter, 不破坏接口 |
| `FALLBACK_CAMPAIGNS` / `FALLBACK_PRICING` | L2 | 内部兜底, 消费者无感 |
| pricing filter AND → OR | L3 | 行为变化 (旧版丢的记录现在保留) — 实质放宽, 不破坏既有 cache 读取 |
| campaign link 校验放宽 | L2 | 行为变化, 但 link 仍是 string |
| meta.source `llm-fetched-v1.1.5` | L2 | 字符串字面量更新 |
| 诊断日志 (raw LLM dump) | L1 | 仅 console.warn |
| `PricingBoard` 加 `loading` prop + `refresh` emit | L2 | props 增加 (旧调用方 0 改动兼容) |
| `InfraView` 加 "刷新全部" 按钮 | L2 | 内部 template, 0 外部影响 |

**触发条件**: L3 3 处 (score 字段 / dimension 成员 / pricing filter) → 走 §10.11 真提案 (本文档)

## 4. 风险评估 (7 项)

| # | 风险 | 缓解 |
|---|---|---|
| R1 | `position` → `score` 字段重命名, 旧 v1.1.3 cache 读不到 (字段名变了) | cache fallback 自动走 last-known 兜底; UI 不会崩, 但用户看到"无数据"提示, v2 加 cache 迁移 |
| R2 | `score` 语义反转 (10=最强), 旧 v1.1.3 测试断言 `position).toBe(1)` 全失效 | 测试更新: `expect(score).toBe(10)`; RankingList 排序改 desc; 颜色区间不变 (1-3 绿 / 4-6 黄 / 7-10 灰 按 score 区间, 不是 position) |
| R3 | `OLD_MODEL_PATTERNS` regex `/step/i` 一刀切, 误伤 stepfun 2026 旗舰 `step-3` | 已加例外 `/step-?\d/i` 保留新系列; 但未来新系列 (e.g. `stepfun-2`) 仍需手加白 |
| R4 | 7:3 比例 LLM 不严守, 跟 v1.1.3 6:4 一样 | prompt 写"7:3 但据搜索结果实际分布调整"软约束; UI 排序按 score desc, 国内/海外混排 |
| R5 | FALLBACK 触发条件只查 LLM 返空表格, 不查"过滤后 0" | 已识别; v2 把"过滤后 0 也走 FALLBACK"逻辑加上 |
| R6 | FALLBACK 数据时效性 (硬编码 2026-07-14 写) | fallback 时显示"陈旧但正确"数据, 比空白好; 季度更新 |
| R7 | `DAILY_LLM_CALL_LIMIT=60` 临界, 6 次全刷/天余量 | 凌晨 3 点定时 + 手动 3-4 次, 临近临界; v2 视情况放宽到 80 |

## 5. 验证方式 (8 检查)

用户跑 (AI 不主动跑, 贴命令):

```bash
cd G:\ai-hub-project\ai-hub

# 1) v1.1.5 主要测试
npx vitest run tests/unit/lib/sources-ranking-llm.test.ts
npx vitest run tests/unit/stores/infra.store.test.ts
npx vitest run tests/unit/views/InfraView.test.ts
npx vitest run tests/unit/components/infra/

# 2) 全套
npm test

# 3) lint
npm run lint

# 4) typecheck
npm run typecheck

# 5) 端到端
npm run dev
# 浏览器进 http://localhost:5173/infra
#   期望:
#   - header 有 "🔄 刷新全部" 按钮, 点击 → 3 section 并行刷 (loading 时禁用)
#   - RankingList 二维表格, 8 维 (末位 '工具调用'), score 排序 desc (10 排前)
#   - CampaignList 6 group 分桶, 5 query 后 LLM 返多活动
#   - PricingBoard 表格 + "刷新价格" 按钮, 点击 → LLM 联网抓
#   - 凌晨 3 点定时不变 (main.ts 已装配 startDailyScheduler)
#   - meta.source 'llm-fetched-v1.1.5' 显示 "LLM 抓取" 蓝 chip

# 6) prompt 验证
#   - 改 RANKING_SYSTEM prompt, 验证 LLM 返的 model 列表是 2026 最新 (e.g. gpt-5.6 / claude-opus-4.8 / glm-5.2)
#   - 验证 FALLBACK 触发: 在 LLM mock 返空 → 5 个默认活动 / 9 个默认价格

# 7) 同步刷新验证
#   - 点 "刷新全部" → 3 section 同步更新 (loading 一次性)
#   - 单 section refresh 按钮保留 (省配额)

# 8) 老模型防御验证
#   - 故意让 LLM mock 返 'gpt-4' / 'claude-3-opus' / 'deepseek-v3' / 'step-1v'
#   - 验证 ranking 和 pricing 表格都不显示这些老 model
```

## 6. 决策记录

| 决策 | 日期 | 选项 | 选定 | 理由 |
|---|---|---|---|---|
| position → score 字段重命名 | 2026-07-14 | (a) 保留 position (b) 改 score 语义反转 (c) 改 score 语义不变 | (b) 改 score 语义反转 | 用户明确 "10=最强, 之前 1=最强 反过来"; 排序由 asc → desc, 颜色区间不变 |
| 8 维度末位 | 2026-07-14 | (a) cost (b) tool (c) 加第 9 维 | (b) 替换 cost 为 tool | 用户明确 "8 维里加 tool"; 加第 9 维破坏 EXPECTED_RANKING_COUNT=80 |
| 国内:海外比例 | 2026-07-14 | (a) 7:3 (b) 6:4 (c) 5:5 | (a) 7:3 | 用户明确 (强化中国主导, v1.1.3 6:4 → 7:3) |
| Prompt 风格 | 2026-07-14 | (a) 自由 prompt (b) 系统化 `##` 结构化 | (b) 系统化 | 用户提供了完整新 prompt; "真实性 > 数量" 哲学更适合 M3 长输出 |
| 查询数 + maxResults | 2026-07-14 | (a) 加 query (b) 加 maxResults (c) 两者都加 | (c) 两者都加 | 用户反馈 "搜索太局限" — 加 query 拿多角度, 加 maxResults 拿更多素材 |
| 老模型防御 | 2026-07-14 | (a) regex 黑名单 (b) prompt 强调 (c) UI 过滤 | (a) regex 黑名单 | 用户反馈 "10 个不是最新的模型" — prompt 强调不够, 需要硬过滤保底 |
| FALLBACK 兜底 | 2026-07-14 | (a) 不兜底 (b) FALLBACK_CAMPAIGNS + FALLBACK_PRICING | (b) 兜底 | 用户反馈 "厂商活动/价格还是没有" — LLM 返空时 UI 不能空白 |
| pricing filter | 2026-07-14 | (a) 严格 AND (b) 放宽 OR | (b) OR | LLM 经常只返 inputPrice (outputPrice 算服务价), 旧版丢太多行 |
| 同步刷新 | 2026-07-14 | (a) 3 组件各自 refresh 按钮 (b) 页面级 "刷新全部" 按钮 (c) 两者都加 | (c) 两者都加 | 用户反馈 "没有同步刷新" — 一次点击 3 section 同步; 单 section refresh 按钮保留 (省配额) |
| 配额日限 | 2026-07-14 | (a) 30 (b) 60 (c) 80 | (b) 60 | 查询数翻倍 + maxResults 升 15, 30 不够; 60 留余量; 80 没必要 (用不完) |
| 诊断日志 | 2026-07-14 | (a) 不打 (b) 打 raw LLM 输出 (c) 打错误堆栈 | (b) 打 raw LLM 输出 | 排查"为什么 LLM 没返" / "markdown 表格坏了" 必备; 错误堆栈无信息 |

## 7. 关联

- v1.1.3 提案: `docs/proposals/2026-07-14-infra-ranking-v3.md` (accepted, superseded by v4)
- v1.1.2 提案: `docs/proposals/2026-07-13-infra-ranking-v2.md` (superseded by v3)
- 实施改动: 5 文件 (M2c sources-ranking-llm.ts / M7 PricingBoard.vue / M7 RankingList.vue / M9 InfraView.vue / types/source.ts) + 3 测试文件
- 用户关键纠正 (v1.1.3 → v1.1.5):
  - "GLM 5.2 排低了" → 新 RANKING_SYSTEM 4 维度评分依据 (40%+30%+20%+10%) 让 LLM 据搜索结果决策
  - "10 个不是最新的模型" → OLD_MODEL_PATTERNS 硬过滤
  - "8 维里加 tool" → 8 维度末位 cost → tool
  - "厂商活动/价格没有同步刷新" → PricingBoard refresh 按钮 + 页面级 "刷新全部" 按钮
  - "LLM 价格市场 (实时抓取) 还是没有" → FALLBACK_PRICING 兜底 + filter 放宽 OR
- 关联 handoff: M2c-sources-pricing v1.1.5, M7-ui-infra v1.1.5, M8-stores v1.1.5
