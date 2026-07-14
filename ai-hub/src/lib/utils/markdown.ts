// src/lib/utils/markdown.ts
// M6: Markdown 渲染 (PRD v1.4 §4.4 + M6-ui-weekly §4.1)
// 单文件 ~50 行: 包装 markdown-it, 加 target=_blank 链接处理, 安全 (html: false)
//
// 复用: M6 WeeklyDetail + 未来 M7 ResearchView
// 不引入新依赖 (markdown-it M0 已装)

import MarkdownIt from 'markdown-it'

const md = new MarkdownIt({
  html: false,        // 安全: 不允许 HTML
  linkify: true,      // 自动识别 URL
  typographer: true,  // 智能标点 (中文引号等)
  breaks: true        // 换行转 <br>
})

// 自定义链接: 外部 HTTP 链接加 target=_blank + rel=noopener noreferrer
const defaultLinkOpen = md.renderer.rules.link_open

function customLinkOpen(tokens: Parameters<NonNullable<typeof defaultLinkOpen>>[0], idx: number, options: Parameters<NonNullable<typeof defaultLinkOpen>>[2], env: Parameters<NonNullable<typeof defaultLinkOpen>>[3], self: Parameters<NonNullable<typeof defaultLinkOpen>>[4]): string {
  const token = tokens[idx]!
  const hrefIdx = token.attrIndex('href')
  if (hrefIdx >= 0 && token.attrs) {
    const href = token.attrs[hrefIdx]?.[1] ?? ''
    if (href.startsWith('http')) {
      token.attrSet('target', '_blank')
      token.attrSet('rel', 'noopener noreferrer')
    }
  }
  return defaultLinkOpen
    ? defaultLinkOpen(tokens, idx, options, env, self)
    : self.renderToken(tokens, idx, options)
}

md.renderer.rules.link_open = customLinkOpen

/**
 * 渲染 Markdown 文本为 HTML
 * @param text - markdown 源
 * @returns 渲染后的 HTML 字符串
 */
export function renderMarkdown(text: string): string {
  return md.render(text)
}

/**
 * v1.1.3: 从 markdown 表格抽出对象数组
 *
 * 输入示例 (M3 输出):
 * ```
 * | vendor | model | coding |
 * |---|---|---|
 * | deepseek | v3.1 | 1 |
 * | qwen | max | 2 |
 * ```
 *
 * 输出: `[{vendor: 'deepseek', model: 'v3.1', coding: '1'}, {vendor: 'qwen', model: 'max', coding: '2'}]`
 *
 * 容错:
 * - 找首个 `|` 起始的非空行作为 header
 * - 跳过 `|---|---|` separator
 * - 容忍前后空行 / 前言
 * - trim 每个 cell
 * - 自动剥除首尾空 cell (split 后第一个和最后是空)
 *
 * @param raw - LLM 响应原文 (可能含前后非表格内容)
 * @returns Record<string, string>[] — header 名 → cell 文本
 */
export function parseMarkdownTable(raw: string): Record<string, string>[] {
  const lines = raw.split('\n')

  // 找首个 | 起始行作为 header
  let headerIdx = -1
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]?.trim() ?? ''
    if (l.startsWith('|') && l.endsWith('|') && l.includes('|')) {
      headerIdx = i
      break
    }
  }
  if (headerIdx === -1) return []

  const headerLine = lines[headerIdx] ?? ''
  const headers = splitTableRow(headerLine)
  if (headers.length === 0) return []

  // 收集后续 | ... | 行, 跳过 separator (匹配 |---| 或 | :---: | 等)
  const dataLines: string[] = []
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const l = lines[i]?.trim() ?? ''
    if (!l.startsWith('|') || !l.endsWith('|')) {
      // 表格结束 (空行 / 非 | 行)
      if (dataLines.length > 0) break
      continue
    }
    if (/^\|[\s:|-]+\|$/.test(l)) {
      // separator 行, 跳过
      continue
    }
    dataLines.push(l)
  }

  return dataLines.map((line) => {
    const cells = splitTableRow(line)
    const obj: Record<string, string> = {}
    headers.forEach((h, i) => {
      obj[h] = cells[i] ?? ''
    })
    return obj
  })
}

/**
 * 内部: split `| a | b | c |` → ['a', 'b', 'c']
 * 自动剥首尾空 cell (来自首尾 |)
 */
function splitTableRow(line: string): string[] {
  // 切 | 后会有首尾空字符串
  const parts = line.split('|').map((s) => s.trim())
  if (parts[0] === '') parts.shift()
  if (parts[parts.length - 1] === '') parts.pop()
  return parts
}
