// src/lib/utils/vendorColor.ts
// vendor 颜色 + label helper (纯函数, 无 store/composable 副作用)
// PRD v1.5 §4.4 L2 pricing + bible v1.2 §H
//
// v1.1.3 改造 (proposal 2026-07-14-infra-ranking-v3 §2.5):
//   - Vendor union → string (LLM 动态), Record<Vendor> → Record<string>
//   - 已知 vendor 配色保留 (UI 视觉一致性), 不在列表的 vendor 走 fallback
//   - 新增候选 vendor 配色: stepfun / yi / baichuan (LLM 可能选)
//   - 显式 type assertion `as Vendor` 去掉 (现在就是 string)

/** 已知 vendor 颜色映射 (含 v1.1.2 8 + v1.1.3 候选)
 * - 维护 list 给视觉一致性 (用户识别度)
 * - LLM 返回不在 list 的 vendor → UNKNOWN_COLOR 兜底
 */
const VENDOR_COLORS: Record<string, { bg: string; text: string; label: string }> = {
  // 海外 4 (v1.1.3 比例 6:4 候选)
  openai:    { bg: 'bg-gray-500',    text: 'text-gray-100',    label: 'OpenAI' },
  anthropic: { bg: 'bg-orange-500',  text: 'text-orange-100',  label: 'Anthropic' },
  gemini:    { bg: 'bg-yellow-500',  text: 'text-yellow-100',  label: 'Gemini' },
  mistral:   { bg: 'bg-red-500',     text: 'text-red-100',     label: 'Mistral' },

  // 国内 6 (v1.1.3 比例 6:4 候选)
  deepseek:  { bg: 'bg-emerald-500', text: 'text-emerald-100', label: 'DeepSeek' },
  qwen:      { bg: 'bg-purple-500',  text: 'text-purple-100',  label: '通义千问' },
  kimi:      { bg: 'bg-pink-500',    text: 'text-pink-100',    label: 'Kimi' },
  doubao:    { bg: 'bg-cyan-500',    text: 'text-cyan-100',    label: '豆包' },
  glm:       { bg: 'bg-rose-500',    text: 'text-rose-100',    label: '智谱 GLM' },
  stepfun:   { bg: 'bg-indigo-500',  text: 'text-indigo-100',  label: '阶跃星辰' },
  yi:        { bg: 'bg-teal-500',    text: 'text-teal-100',    label: '零一万物' },
  baichuan:  { bg: 'bg-lime-500',    text: 'text-lime-100',    label: '百川' },

  // LLM provider (应用内部用, 不是市场对比 vendor, 但仍可能出现在历史数据)
  ark:       { bg: 'bg-blue-500',    text: 'text-blue-100',    label: '火山方舟' },
  minimax:   { bg: 'bg-violet-500',  text: 'text-violet-100',  label: 'Minimax Plus' }
}

/** unknown vendor 兜底 (LLM 返回列表外的 vendor, 原样显示 + 灰底) */
const UNKNOWN_COLOR = { bg: 'bg-gray-400', text: 'text-gray-100', label: '' }

/**
 * 取 vendor 对应的 Tailwind class 对 + label
 * - bg-* 用作 chip 背景, text-* 用作 chip 文字
 * - 已知 vendor 返固定配色 (视觉一致性)
 * - 未知 vendor 返 fallback (label 是原字符串, 让用户看到 LLM 返回的真实值)
 */
export function getVendorColor(vendor: string): { bg: string; text: string; label: string } {
  const known = VENDOR_COLORS[vendor.toLowerCase()]
  if (known) return known
  return { ...UNKNOWN_COLOR, label: vendor }
}

/**
 * 仅取 label (供显示用, 与 getVendorColor 解耦)
 * - 已知 vendor → 中文 label (e.g. 'DeepSeek')
 * - 未知 vendor → 原字符串 (e.g. 'mistral-large-3')
 */
export function getVendorLabel(vendor: string): string {
  return getVendorColor(vendor).label
}