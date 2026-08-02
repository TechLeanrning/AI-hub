import js from '@eslint/js'
import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

// ESLint 9 flat config
// 替代规格 §4.10 的 .eslintrc.cjs (eslint 8 风格) — 2026 年 eslint 8 已 EOL
export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**']
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.{ts,vue}'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        sourceType: 'module'
      }
    },
    rules: {
      // ⭐ 强制用 lib/debug-logger,禁止 console (logger.ts 内部除外)
      'no-console': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      'vue/multi-word-component-names': 'off',
      // 允许 ts 模块声明
      '@typescript-eslint/no-empty-object-type': 'off'
    }
  },
  {
    // logger.ts 是 console 的唯一合法使用者
    files: ['src/lib/debug-logger.ts'],
    rules: {
      'no-console': 'off'
    }
  },
  {
    // WeeklyDetail.vue 用 v-html 渲染 markdown, markdown-it 配置 html: false
    // 已经保证 XSS 防护 (script 等被 escape), v-html 是设计决定 (M6 handoff §4.2)
    // v1.1.43: WeeklyList.vue 同样用 v-html 渲染流式 markdown (同一 markdown-it 实例)
    files: ['src/components/weekly/WeeklyDetail.vue', 'src/components/weekly/WeeklyList.vue'],
    rules: {
      'vue/no-v-html': 'off'
    }
  }
]
