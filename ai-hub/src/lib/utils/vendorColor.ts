// src/lib/utils/vendorColor.ts
// M7 vendor color helper (纯函数, 无 store/composable 副作用)
// PRD v1.5 §4.4 L2 pricing + bible v1.2 §H
//
// 职责: 给 PricingRecord['vendor'] 映射一个 Tailwind 背景/文字 class 对
// 约束:
// - 4 vendor + unknown fallback 5 case
// - 纯函数 (输入输出确定), 单测覆盖

import type { PricingRecord } from '@/types/source'

/** vendor 颜色映射 (M7 v1.4 拍板) */
const VENDOR_COLORS: Record<PricingRecord['vendor'], { bg: string; text: string; label: string }> = {
  ark:       { bg: 'bg-blue-500',    text: 'text-blue-100',    label: '火山方舟' },
  minimax:   { bg: 'bg-violet-500',  text: 'text-violet-100',  label: 'Minimax Plus' },
  openai:    { bg: 'bg-gray-500',    text: 'text-gray-100',    label: 'OpenAI' },
  anthropic: { bg: 'bg-orange-500',  text: 'text-orange-100',  label: 'Anthropic' }
}

/** unknown vendor 兜底 (PRD §9 不禁, 防御性编程) */
const UNKNOWN_COLOR = { bg: 'bg-gray-400', text: 'text-gray-100', label: 'Unknown' }

/**
 * 取 vendor 对应的 Tailwind class 对
 * - bg-* 用作 chip 背景, text-* 用作 chip 文字
 * - 未知 vendor 返 fallback (不抛)
 */
export function getVendorColor(vendor: string): { bg: string; text: string; label: string } {
  return VENDOR_COLORS[vendor as PricingRecord['vendor']] ?? UNKNOWN_COLOR
}

/**
 * 仅取 label (供显示用, 与 getVendorColor 解耦)
 */
export function getVendorLabel(vendor: string): string {
  return getVendorColor(vendor).label
}
