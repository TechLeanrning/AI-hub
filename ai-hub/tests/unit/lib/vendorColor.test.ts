// tests/unit/lib/vendorColor.test.ts
// M7 vendorColor helper: 10 vendor (v1.1.2 扩 4→10) + unknown fallback + getVendorLabel

import { describe, it, expect } from 'vitest'
import { getVendorColor, getVendorLabel } from '@/lib/utils/vendorColor'

describe('M7 vendorColor (v1.1.2: 10 vendor)', () => {
  describe('getVendorColor', () => {
    it('ark → 蓝', () => {
      expect(getVendorColor('ark').bg).toBe('bg-blue-500')
      expect(getVendorColor('ark').text).toBe('text-blue-100')
    })

    it('minimax → 紫', () => {
      expect(getVendorColor('minimax').bg).toBe('bg-violet-500')
      expect(getVendorColor('minimax').text).toBe('text-violet-100')
    })

    it('openai → 灰 (v1 占位, 无数据)', () => {
      expect(getVendorColor('openai').bg).toBe('bg-gray-500')
    })

    it('anthropic → 橙 (v1 占位, 无数据)', () => {
      expect(getVendorColor('anthropic').bg).toBe('bg-orange-500')
    })

    // v1.1.2 新增 6 vendor
    it('deepseek → 翠绿', () => {
      expect(getVendorColor('deepseek').bg).toBe('bg-emerald-500')
      expect(getVendorColor('deepseek').label).toBe('DeepSeek')
    })

    it('qwen → 紫', () => {
      expect(getVendorColor('qwen').bg).toBe('bg-purple-500')
      expect(getVendorColor('qwen').label).toBe('通义千问')
    })

    it('kimi → 粉', () => {
      expect(getVendorColor('kimi').bg).toBe('bg-pink-500')
      expect(getVendorColor('kimi').label).toBe('Kimi')
    })

    it('doubao → 青', () => {
      expect(getVendorColor('doubao').bg).toBe('bg-cyan-500')
      expect(getVendorColor('doubao').label).toBe('豆包')
    })

    it('glm → 玫红', () => {
      expect(getVendorColor('glm').bg).toBe('bg-rose-500')
      expect(getVendorColor('glm').label).toBe('智谱 GLM')
    })

    it('gemini → 黄', () => {
      expect(getVendorColor('gemini').bg).toBe('bg-yellow-500')
      expect(getVendorColor('gemini').label).toBe('Gemini')
    })

    // v1.1.3: unknown vendor label 改返原字符串 (让用户看到 LLM 真实返回的 vendor 名)
    it('unknown vendor → 灰 fallback (label 返原字符串, per proposal §2.5)', () => {
      const result = getVendorColor('notexist')
      expect(result.bg).toBe('bg-gray-400')
      expect(result.label).toBe('notexist')  // v1.1.3: 显示原 vendor 字符串
    })

    it('空字符串 vendor → fallback', () => {
      const result = getVendorColor('')
      expect(result.bg).toBe('bg-gray-400')
    })
  })

  describe('getVendorLabel', () => {
    it('ark → 火山方舟', () => {
      expect(getVendorLabel('ark')).toBe('火山方舟')
    })

    it('minimax → Minimax Plus', () => {
      expect(getVendorLabel('minimax')).toBe('Minimax Plus')
    })

    it('deepseek → DeepSeek', () => {
      expect(getVendorLabel('deepseek')).toBe('DeepSeek')
    })

    // v1.1.3: unknown vendor label 改返原字符串 (让用户看到 LLM 真实返回的 vendor 名)
    it('unknown → 原字符串 (per proposal §2.5)', () => {
      expect(getVendorLabel('xxx')).toBe('xxx')
    })
  })
})
