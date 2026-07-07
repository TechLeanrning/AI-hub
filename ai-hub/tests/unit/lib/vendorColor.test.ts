// tests/unit/lib/vendorColor.test.ts
// M7 vendorColor helper: 4 vendor + unknown fallback + getVendorLabel

import { describe, it, expect } from 'vitest'
import { getVendorColor, getVendorLabel } from '@/lib/utils/vendorColor'

describe('M7 vendorColor', () => {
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

    it('unknown vendor → 灰 fallback (不抛)', () => {
      const result = getVendorColor('notexist')
      expect(result.bg).toBe('bg-gray-400')
      expect(result.label).toBe('Unknown')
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

    it('unknown → Unknown', () => {
      expect(getVendorLabel('xxx')).toBe('Unknown')
    })
  })
})
