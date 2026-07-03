import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{vue,ts}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // L0-L4 分类色 (M5-ui-intel.md §4.1)
        'cat-l0': { bg: '#f3e8ff', text: '#581c87', ring: '#a855f7' },
        'cat-l1': { bg: '#dbeafe', text: '#1e3a8a', ring: '#3b82f6' },
        'cat-l2': { bg: '#d1fae5', text: '#14532d', ring: '#10b981' },
        'cat-l3': { bg: '#fed7aa', text: '#7c2d12', ring: '#f97316' },
        'cat-l4': { bg: '#fee2e2', text: '#7f1d1d', ring: '#ef4444' }
      }
    }
  },
  plugins: []
} satisfies Config
