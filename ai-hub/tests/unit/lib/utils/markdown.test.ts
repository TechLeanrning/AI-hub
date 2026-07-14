// tests/unit/lib/utils/markdown.test.ts
// M6 markdown utility: 安全渲染 + 链接 target=_blank
// v1.1.3 扩: parseMarkdownTable — MiniMax-M3 LLM 响应解析

import { describe, it, expect } from 'vitest'
import { renderMarkdown, parseMarkdownTable } from '@/lib/utils/markdown'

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

describe('M2c-llm parseMarkdownTable (v1.1.3)', () => {
  it('基本表格: 2 行 × 2 列 → 2 obj', () => {
    const t = `| name | age |
|---|---|
| Alice | 30 |
| Bob | 25 |`
    expect(parseMarkdownTable(t)).toEqual([
      { name: 'Alice', age: '30' },
      { name: 'Bob', age: '25' }
    ])
  })

  it('M3 真实输出 (含中文 + 长 reason) → 完整解析', () => {
    const t = `| vendor | model | coding | reason |
|---|---|---|---|
| deepseek | deepseek-v3.1 | 1 | 开源旗舰, 编程强 |
| anthropic | claude-opus-4.1 | 2 | 推理强, 价高 |`
    expect(parseMarkdownTable(t)).toEqual([
      { vendor: 'deepseek', model: 'deepseek-v3.1', coding: '1', reason: '开源旗舰, 编程强' },
      { vendor: 'anthropic', model: 'claude-opus-4.1', coding: '2', reason: '推理强, 价高' }
    ])
  })

  it('容忍前后非表格内容 (前言/总结)', () => {
    const t = `以下是排名分析:

| vendor | model |
|---|---|
| deepseek | v3.1 |

总结: 仅供参考.`
    expect(parseMarkdownTable(t)).toEqual([
      { vendor: 'deepseek', model: 'v3.1' }
    ])
  })

  it('separator 容忍 :---: / --- / :--- 等变体', () => {
    const t = `| a | b |
|:---:|---:|
| 1 | 2 |`
    expect(parseMarkdownTable(t)).toEqual([{ a: '1', b: '2' }])
  })

  it('空表格 (只有 header, 没数据行) → []', () => {
    const t = `| vendor | title |
|---|---|`
    expect(parseMarkdownTable(t)).toEqual([])
  })

  it('找不到表格 → []', () => {
    expect(parseMarkdownTable('纯文本, 无表格')).toEqual([])
    expect(parseMarkdownTable('')).toEqual([])
  })

  it('cell 缺位 (列数不足) → 填空字符串', () => {
    const t = `| a | b | c |
|---|---|---|
| 1 | 2 |`
    expect(parseMarkdownTable(t)).toEqual([{ a: '1', b: '2', c: '' }])
  })
})
