---
id: 20260703-pnpm-to-npm
title: pnpm → npm 切换 (含 4 个文档统一替换)
status: accepted
type: process
created_at: 2026-07-03
decided_at: 2026-07-03
decided_by: 项目 Owner
related_prd_sections: ["§6.1", "§10.7", "§10.10"]
affected_modules: [M0, M1a, M1b, M1c, M1d, M2a, M2b, M2c, M3, M3b, M4, M5, M6, M7, M8, M9]
---

# Proposal: 20260703 pnpm → npm 切换

## 1. 背景与现状

### 1.1 项目目标
构建 Vue 3 + TypeScript 的 AI 情报系统 SPA,使用 AI 协作模式按模块独立交付。

### 1.2 现有约束
- 用户机器 (Windows, Node v24.14.1) 已装 npm 11.11.0
- **未装** pnpm
- 规格文档 (PRD §6.1 §10.7 §10.10 + ai-workflow.md + debug-cheatsheet.md + M0-bootstrap.md 等) 锁死 `pnpm X` 系列命令

### 1.3 触发本提案的事件
在准备 M0 实施时,`npm create vite@latest` 后需要 `pnpm install` 等命令。用户机器缺 pnpm,需要决策:
- 装 pnpm (文档 0 改动)
- 改文档 (pnpm → npm) (用户机器无需调整)

## 2. 候选方案对比

| 项 | A. 装 pnpm | **B. 改文档 (本次采用)** | C. 用 yarn |
|---|---|---|---|
| 做法 | `npm install -g pnpm` 后用 pnpm | 全文档 pnpm → npm | 装 yarn 后改用 |
| 月成本 | 0 (一次性 5 分钟) | 0 (一次性 20 分钟) | 0 (一次性 5 分钟) |
| 优点 | 保留规格原貌 | 零增量安装 | 传统 |
| 缺点 | 多装一个包 | 文档需走 §10.11 提案修改 | yarn 在 2026 年已不主流 |
| 结论 | ❌ 多余依赖 | **✅ 极简** | ❌ 选 pnpm 都不选 yarn |

## 3. 推荐方案

### 3.1 推荐理由
**根本论点**: 项目主目标不是"用什么包管理器",而是"AI 协作流水线"。包管理器只是工具,选最简洁的。

证据:
- 用户已装 npm,**多装 pnpm 是无谓的依赖**
- npm 11 完全兼容 package.json 的 scripts 语法
- npm run X 比 pnpm X 多 3 个字符,可忽略

### 3.2 关键决策点

| 决策 | 内容 |
|---|---|
| 包管理器 | **npm** (保持用户当前) |
| 影响面 | 4 个文档 19 处 (见 §4.1) |
| scripts 命名 | `pnpm X` → `npm run X` (除 `install`) |

### 3.3 触发重新评估的条件
| 触发条件 | 重新评估动作 |
|---|---|
| 加入团队协作,需要 monorepo | 评估回 pnpm workspace |
| 需要 npm 不支持的特性 (例如 pnpm 的 `pnpm dlx`) | 评估装 pnpm |
| Node 版本兼容性出 npm bug | 评估降级/升级 |

## 4. 决策 (实施细节)

### 4.1 接受后需要做的事
| 任务 | 优先级 | 状态 |
|---|---|---|
| 写本 proposal | P0 | ✅ 完成 |
| 改 `ai-hub-prd.md` (2 处 pnpm → npm) | P0 | 待实施 |
| 改 `docs/ai-workflow.md` (7 处 pnpm X → npm run X) | P0 | 待实施 |
| 改 `docs/debug-cheatsheet.md` (4 处) | P0 | 待实施 |
| 改 `docs/module-specs/M0-bootstrap.md` (4 处) | P0 | 待实施 |
| 写 M0-bootstrap handoff §6 (本次决策) | P1 | 待实施 |

### 4.2 不在本版本做的事
| 任务 | 原因 |
|---|---|
| 重新评估已废文档里的 `pnpm` | 历史记录保留 |

### 4.3 影响面 (实施时需更新的文件)

**修改**:
- `G:\ai-hub-docs\ai-hub-prd.md`
- `G:\ai-hub-docs\docs\ai-workflow.md`
- `G:\ai-hub-docs\docs\debug-cheatsheet.md`
- `G:\ai-hub-docs\docs\module-specs\M0-bootstrap.md`

**新建**:
- `G:\ai-hub-docs\docs\proposals\20260703-pnpm-to-npm.md` (本文件)

## 5. 风险评估

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 文档有遗漏未替换的 pnpm | 中 | 中 | grep 验证 |
| scripts 命名 `npm run X` 多 3 字符,易写错 | 低 | 低 | 配 IDE snippet |
| npm 11 与某些包不兼容 | 低 | 中 | npm 11 已稳定 1+ 年 |

## 6. 验证方式
| 时间点 | 检查项 | 通过标准 |
|---|---|---|
| 改完文档后 | `grep -rn "pnpm" /g/ai-hub-docs/` | 仅本 proposal 文件含 pnpm 历史 |
| M0 测试时 | `npm run test` | 全部通过 |
| M0 测试时 | `npm run dev` | 启动正常 |
| M0 测试时 | `npm run build` | 构建成功 |

## 7. 决策记录

| 日期 | 状态变化 | 决策人 | 一句话理由 |
|---|---|---|---|
| 2026-07-03 | draft → proposed | AI 创建 | 准备 M0 实施时发现 pnpm 不可用 |
| 2026-07-03 | proposed → accepted | 项目 Owner | 同意方案 B,优先极简 |

## 8. 附录

### 8.1 已替换的内容清单 (实施时填)

| 文件 | 替换前 | 替换后 | 数量 |
|---|---|---|---|
| `ai-hub-prd.md` | pnpm test | npm test | 2 |
| `docs/ai-workflow.md` | pnpm X | npm run X | 7 |
| `docs/debug-cheatsheet.md` | pnpm X | npm run X | 4 |
| `docs/module-specs/M0-bootstrap.md` | pnpm X | npm run X | 4 |
| **总计** | | | **17** (实际可能因多次出现微调) |

### 8.2 假设条件

| 假设 | 来源 | 是否需验证 |
|---|---|---|
| npm 11.11.0 与 Vite 5 兼容 | Node 24 + npm 11 标配 | ⚠️ M0 阶段验证 |
| npm scripts 支持 `:` 在名字里 (如 `test:M0`) | npm 官方 | ⚠️ M0 阶段验证 |
| Vite 默认生成的 tsconfig 拆 3 文件结构也可工作 | Vite 官方 | ⚠️ M0 阶段验证 |
| ESLint 8 + @vue/eslint-config-typescript 13 兼容 | npm view | ⚠️ M0 阶段验证 |

### 8.3 已用此 Proposal 的实施
- M0-bootstrap 实施 (2026-07-03)
- 未来所有 M1+ 模块都基于此决策
