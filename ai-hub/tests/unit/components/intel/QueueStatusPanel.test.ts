// tests/unit/components/intel/QueueStatusPanel.test.ts
// M5 QueueStatusPanel: 队列状态展示 (pending/processing/done/failed 4 块)

import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import QueueStatusPanel from '@/components/intel/QueueStatusPanel.vue'
import type { QueueStats } from '@/lib/storage-queue'

const emptyStats: QueueStats = { pending: 0, processing: 0, done: 0, failed: 0, total: 0 }

describe('M5 QueueStatusPanel', () => {
  it('total=0 → 整个 panel 不渲染 (v-if)', () => {
    const w = mount(QueueStatusPanel, { props: { stats: emptyStats } })
    expect(w.find('[data-test="queue-status"]').exists()).toBe(false)
  })

  it('只 pending > 0 → 只显示待解析', () => {
    const w = mount(QueueStatusPanel, {
      props: { stats: { pending: 5, processing: 0, done: 0, failed: 0, total: 5 } }
    })
    expect(w.text()).toContain('待解析 5')
    expect(w.text()).not.toContain('处理中')
    expect(w.text()).not.toContain('完成')
    expect(w.text()).not.toContain('失败')
  })

  it('4 个状态都 > 0 → 全显示', () => {
    const w = mount(QueueStatusPanel, {
      props: { stats: { pending: 3, processing: 1, done: 10, failed: 2, total: 16 } }
    })
    expect(w.text()).toContain('待解析 3')
    expect(w.text()).toContain('处理中 1')
    expect(w.text()).toContain('完成 10')
    expect(w.text()).toContain('失败 2')
  })

  it('total > 0 但所有 4 个分项都是 0 → 不显示 (但 total > 0 算有内容)', () => {
    // 边界: total = 0 时 v-if 不渲染; total > 0 但分项全 0 → 容器渲染但分项 v-if 不显示
    // v-if="totalText > 0" 来自 M5 §3 spec, 当前实现是用 stats.total
    const w = mount(QueueStatusPanel, {
      props: { stats: { pending: 0, processing: 0, done: 0, failed: 0, total: 5 } }
    })
    // total > 0 → 容器渲染, 但分项全 0 → 4 个 v-if 全不命中 → 容器内容空
    expect(w.find('[data-test="queue-status"]').exists()).toBe(true)
    expect(w.text()).toBe('')
  })
})
