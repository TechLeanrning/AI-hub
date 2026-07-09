---
id: 20260708-ark-search-source
title: 引入豆包联网搜索作为 M2b 第二数据源
status: draft
type: interface
created_at: 2026-07-08
decided_at: 
decided_by: 
related_prd_sections: ["§7.1", "§8.2", "§5.2", "§12.1"]
affected_modules: [M1a, M1c, M2b, M3, M8]
---

## §1 背景与现状

### 1.1 项目目标
ai-hub 是"少而精的 AI 认知更新系统"，5 分钟晨间仪式，每天 ≤10 条决策导向情报。联网搜索能力（M2b）是 fallback 数据源，触发于"周报搜索"和"价格变化/官方公告兜底"两个场景。

### 1.2 现有约束
- **M2b 当前实现**：调 MiniMax chat 模拟搜索（`src/lib/llm-minimax/adapters/search.ts`），让 m2.7 用 jsonMode 返回结构化 JSON 列表
- **M2b 配额**：20 次/周（PRD §5.2 行 251）
- **M1a 契约**：`search?` 字段为 undefined（handoff §4.2 行 96 明确"不实现 search()，联网搜索走 Minimax"）
- **ROUTE_TABLE**（`src/lib/llm-router.ts:67-74`）：search 任务 → minimax provider（M1c 唯一真相源）
- **RawItem.source** 联合类型（`types/intel.ts:8`）：`'hn' | 'github' | 'arxiv' | 'blog' | 'pricing' | 'llm-search'`，无 `'ark-search'`

### 1.3 触发本提案的事件
2026-07-08 排查 Ark Chat 401 时发现：用户 Ark key (`ark-87c58f7f-...`) 是 Agent Plan key，已实际验证能调豆包搜索 API（`test.py` 实测）和 Ark Chat `/api/plan/v3`（`test_arkchat.txt` 实测）。

进一步对比：
- MiniMax chat 模拟搜索：受 LLM 知识截止限制，**无法拿到实时数据**（如"今天深圳天气"型问题）
- 豆包搜索 API：调用 `open.feedcoopapi.com/search_api/web_search`，返回真实网页结果（标题/URL/摘要/发布时间）

**核心问题**：当前 M2b "联网搜索"名不副实，本质是 LLM 模拟而非真联网。要做"今天/本周新发布"等时间敏感场景，必须引入真搜索能力。

---

## §2 候选方案对比

| 方案 | 做法 | 月成本 | 优 | 缺 | 结论 |
|---|---|---|---|---|---|
| **A 维持现状** | M2b 继续走 MiniMax chat 模拟搜索 | ¥0 | 零改动 | 无法拿实时数据；weekly 搜索质量差 | **不推荐** |
| **B 豆包作为 M2b 第二数据源，独立 source id** | 1. 扩展 `RawItem.source` 联合加 `'ark-search'`<br>2. 新建 `src/lib/sources-ark-search.ts`（独立 Source）<br>3. M4 调度层把 2 个 source 合并到 `triggerFetch` 并行<br>4. M3 parser 适配新 source<br>5. 配额独立（豆包 API 有独立月度配额，需评估） | ¥0（共用 Ark key） | 数据质量最高；M2b 内不串接 = 不破模块边界；ROUTE_TABLE 不动 | L3 改全局类型；改 M3/M4/M8 至少 3 个模块；需 CHANGELOG BREAKING CHANGE | **推荐**（技术最干净）|
| **C 豆包作为 M2b fallback（隐藏路由）** | 1. `sources-llm-search.ts` 内 `searchByTemplate` 优先调豆包<br>2. 失败 → 兜底到 `searchIntel` (Minimax) | ¥0 | 改动量小 | 违反 ROUTE_TABLE 唯一性 + M1a 契约；M2b 跨"兄弟模块"耦合；§10.14 反模式 | **不推荐**（违规） |
| **D 推迟到 v2** | v1 维持 M2b 现状，v2 重新设计搜索架构 | ¥0 | 零 v1 风险 | weekly 搜索质量持续差；用户对"5 分钟仪式"满意度打折 | 备选 |

### 推荐：方案 B

理由：
1. **模块边界清晰**：豆包搜索作为独立数据源，跟 M2a/HN/GitHub/arXiv/Blogs 同级，由 M4/M8 统一调度
2. **ROUTE_TABLE 不污染**：M1c 只管 chat 任务路由，不管数据源；新数据源走 M4 source 注册表
3. **可测试性高**：独立 source = 独立 mock loader + 独立 unit test
4. **可回滚**：未来若豆包 API 改版或配额耗尽，禁用 source 即可，不影响 M2b
5. **对 M1a 零侵入**：M1a handoff §4.2 "不实现 search()" 约束保持有效，豆包搜索走独立 fetch 路径

---

## §3 推荐方案（方案 B）

### 3.1 关键决策点

1. **数据源 ID 命名**：`'ark-search'`（与 `RawItem.source` 联合类型新增值一致）
2. **复用 Ark API Key**：`VITE_ARK_API_KEY` 同时用于 chat 和搜索（节省 key 管理）
3. **配额管理**：
   - 豆包搜索 API 配额：待实测（见 §5.1 风险）
   - 不复用 M2b 的 20/周配额（独立计数，存 `meta.arkSearchCount`）
   - 守门逻辑：每周 ≤ X 次（X 待 §5.1 评估后定）
4. **M3 parser 适配**：`source === 'ark-search'` 走 L3 (行业新闻) 或 L4 (其他) 分类，跟 `source === 'llm-search'` 同款
5. **mock loader**：复用 `/tests/mocks/sources/llm-search-mock.json`（结构兼容）

### 3.2 触发条件（未来重新评估的信号）

| 触发条件 | 重新评估动作 |
|---|---|
| 豆包 API 月配额实测 < 5k 次 | 评估"豆包 → Minimax"降级方案（但保留 ROUTE_TABLE 一致性，部署在 M4 调度层） |
| 豆包搜索结果质量差（人工抽检 ≥ 30% 不相关） | 收紧 query 模板（增加关键词）；评估换 MiniMax web grounding（若开放） |
| v1.5 启动"今日热点"新功能需要 ≥ 100 次/日搜索 | 评估升 Ark Plan（成本 vs 配额）|
| Ark 改 baseUrl 路径（`/api/plan/v3` 失效） | 评估走 MiniMax 替代 |

### 3.3 实施时序

1. **Phase 1（写 spec + proposal 接受）**：
   - `docs/module-specs/M2b-ark-search.md` 新建
   - 扩 `types/intel.ts` `RawItem.source` 联合（**L3 破坏性**，需 CHANGELOG BREAKING）
   - 扩 `types/intel.ts` `Source.id` 联合（若当前有）
2. **Phase 2（实施 + 测试）**：
   - 新建 `src/lib/sources-ark-search.ts`（参考 M2a-llm-search 同款结构）
   - `src/lib/storage-queue.ts` 加 `bumpArkSearchCount/getArkSearchCount`（独立计数器）
   - `src/stores/intel.store.ts` 把 `arkSearchSource` 加入 `triggerFetch` 并行
   - `src/lib/parser-classify.ts` 适配新 source
   - 单测覆盖率 ≥ 85%（跟 M2b 同款）
3. **Phase 3（留痕）**：
   - `docs/handoff/M2b-ark-search.md` 新建
   - `docs/sessions/[实施日期].md` 记录实施过程
   - `CHANGELOG.md` 顶层加 BREAKING CHANGE 标记

---

## §4 决策（实施细节）

### 4.1 接受后需要做的事

| 任务 | 优先级 | 状态 |
|---|---|---|
| 写 `docs/module-specs/M2b-ark-search.md` | P0 | ⏳ |
| 扩 `types/intel.ts` `RawItem.source` 联合 | P0 | ⏳ |
| 扩 `types/source.ts` `Source.id` 联合（若有） | P0 | ⏳ |
| 新建 `src/lib/sources-ark-search.ts` | P0 | ⏳ |
| 扩 `src/lib/storage-queue.ts` 配额计数 | P0 | ⏳ |
| 改 `src/stores/intel.store.ts` 接入新 source | P0 | ⏳ |
| 改 `src/lib/parser-classify.ts` 适配新 source | P0 | ⏳ |
| 单测（sources-ark-search.test.ts 覆盖 ≥ 85%） | P0 | ⏳ |
| `docs/handoff/M2b-ark-search.md` 新建 | P0 | ⏳ |
| `CHANGELOG.md` BREAKING CHANGE 标记 | P0 | ⏳ |
| 跑 `npm run test` + `npm run typecheck` | P0 | ⏳ |
| 端到端验证（dev server + 触发 fetch） | P0 | ⏳ |

### 4.2 不在本版本做的事

| 任务 | 原因 |
|---|---|
| 豆包搜索结果重排序（去重/相关度） | v1 用 raw 结果 + M3 分类；v2 评估 |
| 多关键词并行搜索 | v1 一次 query；v2 评估 |
| 搜索结果缓存（IndexedDB） | M2b 20/周配额已限频；v1 不需 |

### 4.3 影响面

```
**会被本决策影响的文件**:
- types/intel.ts                                    (L3 改 RawItem.source)
- types/source.ts                                   (L? 改 Source.id 联合, 待确认)
- src/lib/sources-ark-search.ts                     (新增)
- src/lib/storage-queue.ts                          (扩配额计数)
- src/stores/intel.store.ts                         (接入新 source)
- src/lib/parser-classify.ts                        (适配新 source)
- tests/unit/lib/sources-ark-search.test.ts         (新增)
- tests/unit/stores/intel.store.test.ts             (可能)
- docs/module-specs/M2b-ark-search.md               (新增)
- docs/handoff/M2b-ark-search.md                    (新增)
- docs/sessions/[实施日期].md                       (新增)
- CHANGELOG.md                                      (BREAKING CHANGE)
```

---

## §5 风险评估

### 5.1 技术风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 豆包 API 月配额实测低于预期 | 中 | 中 | 实施前先用 `test.py` 跑一周实测；超 5k/日就加"豆包 → Minimax"降级在 M4 调度层（不走 M2b 内部） |
| 豆包 API 改版/下线 | 低 | 高 | M2a-handoff §6 已记"单源失败 → safeCall 兜底返 []"；新 source 同款，零影响 |
| TS strict 编译失败（未扩展 RawItem.source 联合） | **高**（历史教训）| 中 | 实施前先 `npx tsc --noEmit` 检查；CI 加 lint 规则禁止 `source` 字段用枚举外值 |
| M3 parser 漏适配新 source | 中 | 中 | parser 单测加 case：`source: 'ark-search'` 走 L3 分类 |
| 搜索结果含中文/外文混合导致 token 消耗翻倍 | 低 | 低 | M3 已用 `maxTokens: 500/800` 限频，超 1.5x 进 M3 兜底 |

### 5.2 产品风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 豆包结果质量差（无关/广告/过时） | 中 | 中 | M3 二次过滤（low score 丢弃）；DebugPanel 暴露原始 result 给用户排错 |
| 用户混淆"豆包搜索"和"Minimax 搜索" | 低 | 低 | UI 统一用"联网搜索"标签；debug log 标注 `provider: ark-search / minimax` |
| 5 分钟仪式被打断（搜索结果爆炸） | 低 | 中 | M2b 配额守门 + L0 优先级过滤 + M3 score 排序保证 ≤10 条 |

### 5.3 商业风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 豆包 API 计费政策变化 | 低 | 中 | 留 PDF 截图证据；季度 review |
| v1.5+ 升 Ark Plan 时豆包配额同步涨 | 低 | 低 | 已实证 Ark key 是 Agent Plan key（`/api/plan/v3` 验证过），升级路径明确 |

---

## §6 验证方式

| 时间点 | 检查项 | 通过标准 |
|---|---|---|
| 上线第 1 天 | 启动 dev server，触发 fetch，浏览器看 /brief 列表 | 豆包搜索结果作为 1-2 条 intelItem 出现，category=L3 |
| 上线第 1 天 | DebugPanel 看 M2b-ark 日志 | 每次 search 有 start/done 两行，含 traceId |
| 上线第 1 周 | 配额守门验证 | 跑 25 次 fetch，第 21 次后 arkSearchSource 返回 `[]`（不报错） |
| 上线第 1 周 | 搜索结果相关度（人工抽检） | ≥ 70% 结果与查询相关（手动 50 条样本） |
| 上线第 1 月 | 周报生成质量 | 至少 1 条 weekly insight 引用 ark-search 提供的本周新模型/新 API |

---

## §7 决策记录

| 日期 | 状态变化 | 决策人 | 一句话理由 |
|---|---|---|---|
| 2026-07-08 | draft → proposed | AI 创建 | 用户提供 test.py + test_arkchat.txt 验证豆包搜索 API 可用；现行 M2b 模拟搜索名不副实 |
| 2026-07-08 | proposed → deferred | Owner (暂定) | 当前 v1 任务优先 M5/M6/M7/M9 装配，豆包搜索等 v1.5 启动"今日热点"功能时再做 |

---

## §8 附录

### 8.1 实测数据

| 指标 | 数值 | 来源 | 时间 |
|---|---|---|---|
| Ark key (`ark-87c58f7f-...`) 调 `/api/v3/chat/completions` | 401 Unauthorized | `ai-hub-logs-2026-07-07.json` | 2026-07-07 |
| Ark key 调 `/api/plan/v3/chat/completions` | 200 OK，返回正常 | `test_arkchat.txt` (用户实测) | 2026-07-08 |
| Ark key 调 `open.feedcoopapi.com/search_api/web_search` | 200 OK，返回结构化结果 | `test.py` (用户实测) | 2026-07-08 |
| MiniMax m2.7 chat 模拟搜索 "今天深圳天气" | 答"无法提供实时天气"（受知识截止限制）| m2.7 行为 | 2026-07-08 |

### 8.2 假设条件

| 假设 | 来源 | 是否需验证 |
|---|---|---|
| 豆包 API 月配额足够（不耗尽）| 未知，需实测 | ⚠️ **待验证**（实施前必做） |
| 豆包搜索结果结构稳定（Title/Url/Content/Summary 字段名）| 推测（test.py 没贴完整 response） | ⚠️ **待验证** |
| Ark API Key 权限不区分 chat vs search | 实测 OK（2 个端点都通）| ✅ 已验证 |
| 豆包 API 计费与 chat 共享同一 key 的配额池 | 推测 | ⚠️ **待验证**（找 arkcli billing 确认） |
| 5 分钟仪式对搜索实时性有强需求 | 圣经 §A.1 + 用户口头反馈 | ✅ 已验证（用户发起本提案） |

---

## §9 模板之外的状态

- 本提案 **status: draft**（AI 创建，未走决策）
- 若用户接受 → 实施 §4.1 任务清单
- 若用户拒绝 → 关闭提案，回归 v1 维持现状
- 若用户推迟 → 标记 `deferred`，写明复评时间（建议 v1.5 启动时）

---

> **关联文档**：
> - PRD §7.1（路由表）· §8.2（M2b 设计）· §10.11（接口变更协议）
> - ai-workflow.md §5（Q5 新模块决策树）
> - sessions/2026-07-08.md（根因 + 回滚 + 未来 proposal 留痕）
