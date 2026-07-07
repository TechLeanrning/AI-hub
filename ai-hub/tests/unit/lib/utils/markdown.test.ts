// tests/unit/lib/utils/markdown.test.ts
// M6 markdown utility: 安全渲染 + 链接 target=_blank

import { describe, it, expect } from 'vitest'
import { renderMarkdown } from '@/lib/utils/markdown'

describe('M6 markdown', () => {
  it('纯文本 → <p>', () => {
    const html = renderMarkdown('Hello world')
    expect(html).toContain('<p>Hello world</p>')
  })

  it('链接 → 自动加 target=_blank (HTTP URL)', () => {
    const html = renderMarkdown('[外部](https://example.com)')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('链接 → 非 HTTP 链接不加 target (相对路径)', () => {
    const html = renderMarkdown('[相对](/path)')
    expect(html).not.toContain('target="_blank"')
  })

  it('HTML 标签 → 不渲染 (html: false 安全)', () => {
    const html = renderMarkdown('<script>alert("xss")</script>')
    // <script> 标签被 escape 成 &lt;script&gt;, 不会作为 HTML 执行
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    // "alert" 是文本 (被渲染在 <p> 内), 不执行任何 JS
    expect(html).toContain('alert')
  })

  it('## 标题 → <h2>', () => {
    const html = renderMarkdown('## 子标题')
    expect(html).toContain('<h2>子标题</h2>')
  })

  it('列表 → <ul><li>', () => {
    const html = renderMarkdown('- a\n- b\n- c')
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>a</li>')
    expect(html).toContain('<li>b</li>')
    expect(html).toContain('<li>c</li>')
  })

  it('代码块 → <pre><code>', () => {
    const html = renderMarkdown('```\nfoo bar\n```')
    expect(html).toContain('<pre>')
    expect(html).toContain('<code>')
    expect(html).toContain('foo bar')
  })

  it('空字符串 → 空字符串', () => {
    expect(renderMarkdown('')).toBe('')
  })
})
