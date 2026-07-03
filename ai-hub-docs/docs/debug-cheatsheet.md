# Debug 速查卡 (用户 + AI 协作用)

> **目的**: 出了 bug 一秒就知道怎么抓数据给 AI。
>
> **读者**: 产品 Owner (用户) + 任何 AI Agent
>
> **关联**: `docs/module-specs/M0-bootstrap.md` (技术基础) · `docs/ai-workflow.md` §6 · PRD v1.4 §10.5-§10.7
>
> **版本**: v1.0 (2026-07-03)

---

## 1. 30 秒速查 (出问题先看这)

```
1. URL 后加 ?debug=*           →  打开所有模块 debug 日志
2. 复现 bug 一次
3. Settings → 调试面板 → 导出 logs.json
4. 把 logs.json + 复现 URL + traceId (如有) 发给 AI
5. 等 AI 修
6. 自己再次复现,确认修复
```

---

## 2. URL 调试参数 (浏览器地址栏)

| URL | 效果 |
|---|---|
| `https://ai-hub/?debug=*` | 全模块 debug 日志 (开发常用) |
| `https://ai-hub/?debug=M1a,M3` | 只开 M1a 和 M3 的日志 |
| `https://ai-hub/?mock=llm` | LLM 走 mock,不真打 API (省钱 + 测 UI) |
| `https://ai-hub/?mock=sources` | 数据源走本地 JSON,不走外部网络 |
| `https://ai-hub/?mock=llm&mock=sources` | 同时 mock 两路 |
| `https://ai-hub/?reset=db` | 清空 IndexedDB + LocalStorage,然后跳转 |

**可组合**: `?debug=M1a&mock=llm&reset=db` (开发场景)

**保留状态**: 加 `?debug=*` 后访问任意页面都会持续输出日志,不用每次都加。

---

## 3. Settings 调试面板

### 3.1 进入路径

```
首页 → 顶部右上的 ⚙️ (Settings) → 右上角 "🐛 调试" 折叠
```

### 3.2 调试面板功能

- **顶部 info bar**: 显示当前 URL flags (`debug=*, mock=none, reset=off`)
- **模块 tab**: M0 / M1a / M1b / ... / M9,点切换
- **日志列表**: 当前模块最近 50 条,按时间倒序
- **一键导出 logs.json**: 整个项目所有模块的日志打包下载
- **一键清空 IndexedDB**: 弹确认 → 清空 → 自动刷新
- **一键清空所有日志**: 仅清日志,不动数据
- **跳转复制 traceId**: 鼠标悬停日志行,自动出现 "复制 traceId" 按钮

### 3.3 日志条目格式

```
[2026-07-15T10:30:00.123Z] [INFO] [M1a] [tr-1783044000000-x4f2k9] classify start {count: 10}
  ↑ 时间                  ↑ 级别  ↑模块  ↑ traceId              ↑ 消息        ↑ meta
```

- **级别**: DEBUG / INFO / WARN / ERROR
- **traceId**: 同一请求的所有日志共享 (parser → LLM → storage 全链路)

---

## 4. 标准 debug 流程 (用户视角)

### 4.1 用户遇到 bug

**场景**: "刚才 Daily Brief 没显示新内容" / "Weekly Insight 生成失败" / "页面卡死"

### 4.2 第一步: 重现 + 打开 debug

```
1. URL 末尾加 ?debug=* (或 ?debug=M1a,M3)
2. 刷新页面
3. 重新触发 bug (点按钮 / 等定时器)
4. 看 console 是否有 ERROR 级日志
```

### 4.3 第二步: 抓数据 (找不到原因时)

```
1. Settings → 调试面板 → "导出 logs.json"
2. 文件名: ai-hub-logs-{YYYY-MM-DD}.json
3. 如果你知道大概哪个模块出错,只导那个模块的 logs
4. 如果你不知道,把整个项目日志导出
```

### 4.4 第三步: 给 AI 的标准消息模板

```markdown
## Bug 报告

### 一句话描述
[Daily Brief 页打开后看不到新内容]

### 复现步骤
1. 打开 https://ai-hub/?debug=*
2. 等 10 秒定时器触发
3. 看到 console 有 [ERROR] [M3] 日志

### 期望行为
[Daily Brief 应该显示最近 24h 的情报]

### 实际行为
[空白页,只显示 "暂无数据"]

### 已采集的数据
- logs.json: [附件路径]
- traceId: tr-1783044000000-x4f2k9
- 浏览器: Chrome 124 / Firefox 124 / Safari 17
- 复现 URL: https://ai-hub/?debug=M3

### 已尝试
[已刷新 / 已清缓存 / 已切换浏览器]
```

**为什么要给 traceId**: 让 AI 可以 5 秒内定位到具体函数,不用看完整日志。

### 4.5 第四步: AI 修复后,用户验证

```
1. AI 改完代码 + commit + push
2. 用户拉代码 + 重启 dev server
3. URL 加 ?debug=* 重新触发
4. 确认:
   □ console 没有新的 ERROR
   □ UI 表现符合预期
   □ handoff/M[N]*.md 多了新的一行 (§6 AI 修改记录)
5. 关闭 ?debug=*,正常使用
```

---

## 5. AI 视角的标准 debug 流程

> AI 收到用户 bug 报告后,按这个流程排查 (PRD §10.10.2)。

### 5.1 接收到 bug

**必收**:
- logs.json (用户导出)
- 复现 URL (含 ?debug flags)
- traceId (如有)
- 用户的主观描述 (一句话)

### 5.2 排查顺序

```
1. 打开 logs.json,grep "ERROR" 行
2. 找到 ERROR 行,记下 模块名 + traceId
3. grep 该 traceId,串联所有模块日志
4. 定位失败链路: parser 调用 → LLM 调用 → 返回解析 → 入库
5. 读该模块的 docs/handoff/M[N]-*.md
   - §2 对外接口 (确认你理解的接口对不对)
   - §4 已知坑 (90% 的 bug 在这能找到)
   - §6 修改记录 (看最近 AI 改了什么)
6. 只读该模块目录的代码 (不要读其他模块)
7. 定位 bug 后,按"修改半径"自检 (PRD §10.8.3)
8. 最小修改 + 追加 handoff §6
9. 让用户重新跑 ?debug=* 验证
```

### 5.3 排查时的反模式 (❌)

- **不要** 看完整项目代码 (用 traceId 定位)
- **不要** 顺手改其他模块
- **不要** 改测试数据让测试通过 (要修代码)
- **不要** 在没有 logs 的情况下猜 (让用户提供)
- **不要** 反复改同一处 (3 次改不好 = 思路不对,停下来重读代码)

### 5.4 排查卡住时的跑路

```
□ 已经读了对的 handoff §4 已知坑 → 跳到 §6 看最近改动
□ 已经看了 traceId 串联的日志 → 跳到代码层
□ 看了代码 5 分钟还不懂 → 看相邻模块 (同一层) 的实现对比
□ 看不懂相邻模块 → 看 tests/unit/ 里的测试用例
□ 测试用例也跑不通 → 重新读模块的 docs/module-specs/M[N]-*.md
□ 仍然不懂 → 停下来给用户报告: "我卡在 XXX,需要更多信息: YYY"
```

**不要瞎改**。停下来比瞎改重要 100 倍。

---

## 6. 常见问题速查 (FAQ)

### Q1: 我开了 ?debug=*,但 console 没日志

**检查**:
- [ ] URL 后真的有 `?debug=*` (不是 `&debug=*`)
- [ ] 浏览器 console 是不是过滤了 (把 level 调到 "All")
- [ ] 是不是 DevTools 开了 "Preserve log"
- [ ] 是不是引用的模块没创建 logger (检查 src/lib/debug-logger.ts 是否存在)

### Q2: 我导出的 logs.json 是空的

**原因**: 未触发任何日志输出。

**解决**:
- [ ] 触发一次操作 (抓取/分类/搜索)
- [ ] ?debug=* 必须开
- [ ] 至少操作一次后,日志才会进 localStorage

### Q3: ?reset=db 后,所有设置都丢了

**预期行为**: 这是**故意的**。`?reset=db` 等于"重置整个本地状态"。

**替代**:
- 想只清日志? → Settings → 调试面板 → "清空所有日志"
- 想只清数据保留配置? → Settings → 数据 → "清空情报数据"

### Q4: traceId 看不到

**检查**:
- [ ] 该日志级别 ≥ INFO (DEBUG 级别在 ?debug=* 下才看得到)
- [ ] traceId 是从 AsyncLocalStorage / 全局变量取的,如果中间断了会显示 `tr-xxx-?`

### Q5: AI 改完 bug 没好

**流程**:
1. 不要第三次找同一个 AI 接着改
2. 重新导出 logs.json
3. 换一个 AI 试试 (Sonnet → Opus → GPT-5 多视角排查)
4. 或者: 让原 AI 重新读 §10.8.3 自检清单,看他是不是改错了地方

---

## 7. 高级用法 (开发常用)

### 7.1 持久化打开 debug (不想每次加 URL)

```bash
# .env.local
VITE_DEBUG_DEFAULT=*          # 启动时自动开
VITE_DEBUG_DEFAULT=M1a,M3     # 只开指定模块
```

或者在 Settings 调试面板顶部有个 "持久化开关" (v2 计划)。

### 7.2 用 traceId 跨模块串联

假设你的场景是"抓取 → 分类 → 入库":

```
[10:30:00.001] [INFO] [M2a] [tr-x4f2k9] hn fetch start
[10:30:00.123] [INFO] [M2a] [tr-x4f2k9] hn fetch done, 5 items
[10:30:00.456] [INFO] [M3]  [tr-x4f2k9] classify start, count=5
[10:30:01.789] [INFO] [M1a] [tr-x4f2k9] ark chat call, model=doubao-seed-2-0-pro
[10:30:02.012] [ERROR] [M1a] [tr-x4f2k9] ark returned 500
[10:30:02.013] [ERROR] [M3] [tr-x4f2k9] classify failed
```

**一眼看出**: M2a 抓了 5 条,M3 调用 M1a,M1a 返回 500。**问题在 M1a**。

### 7.3 故意制造日志来验证

```typescript
// 在 DevTools console 里可以直接调
window.__ai_hub_test_log__?.('M1a', 'manual test', { foo: 'bar' })
```

(这是 v2 计划,M0 阶段不实现)

---

## 8. 工具栏

### 8.1 用户级

- **chrome://settings/siteData** → 清该站点所有存储
- **F12 → Application → Storage → Clear site data** → 同上
- **F12 → Network → Disable cache** → 调试时禁用缓存
- **F12 → Performance** → 卡顿时录一段火焰图

### 8.2 AI 级

```bash
# 在 ai-hub/ 目录下
npm run test:M[N]            # 只跑某模块的测试 (vitest 配置)
npm run test:debug           # 跑测试时开 inspector (vitest --inspect-brk)
npm run dev:debug            # vite 启 dev server + inspector
```

---

## 9. 不能 debug 的情况 (转人工)

| 情况 | 原因 | 行动 |
|---|---|---|
| 整个页面空白 | 入口错误 / 关键文件丢失 | 拉最新代码 + `npm install` + `npm run dev` |
| 浏览器报白屏 OOM | IndexedDB 满 (50MB 上限) | `?reset=db` 清空 |
| 服务端没接 (线上版) | v1 是纯前端,没有服务端 | 不适用 |
| 配额不足导致 LLM 报错 | Ark / Minimax 配额耗尽 | Settings 调试面板查"用量" |

---

## 附录 A: 关键文件位置速查

| 想看什么 | 路径 |
|---|---|
| 调试面板实现 | `src/components/common/DebugPanel.vue` |
| 调试 store | `src/stores/debug.store.ts` |
| Logger 实现 | `src/lib/debug-logger.ts` |
| Trace 实现 | `src/lib/debug-trace.ts` |
| Error boundary | `src/lib/debug-error-boundary.ts` |
| URL 解析 | `src/lib/debug-url.ts` |
| 测试用例 | `tests/unit/lib/debug-*.test.ts` |
| M0 模块规格 | `docs/module-specs/M0-bootstrap.md` |

---

## 附录 B: 版本历史

| 版本 | 日期 | 改动 |
|---|---|---|
| v1.0 | 2026-07-03 | 初版,基于 M0-bootstrap 同步编写 |

---

> **本文档是活的**,M0 实施后发现新调试场景随时追加。

> **维护**: 任何模块上线后,如果产生了新的 debug 模式,都要回到这里更新。