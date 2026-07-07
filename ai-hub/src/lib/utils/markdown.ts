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
