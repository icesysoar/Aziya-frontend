// @vitest-environment jsdom
// 守卫：DIY 1:1 板节点（data.h6BoardSource='legacy'）在 NodeContent 根部带 node-content--legacy-source，
// 供 ui-DockNodePanel 的 CSS 隐藏壳的参数折叠区（应用态版面交还原版板）。
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'

vi.mock('./node-board-renderers.ts', () => ({
  getBoardRendererFromCache: () => defineComponent({ name: 'StubBoard', render: () => h('div', 'board') }),
  getBoardRendererForNode: () => defineComponent({ name: 'StubBoard2', render: () => h('div', 'board') }),
  resolveBoardRenderers: async () => {},
}))

import { NodeContent } from './node-content.ts'
import { registerNodeCapability, unregisterNodeCapability } from './node-capability.ts'

describe('NodeContent · DIY 1:1 板源标记', () => {
  it('h6BoardSource=legacy 时根部带 node-content--legacy-source；未标记节点不带', async () => {
    const type = 'test.legacy-source'
    const unreg = registerNodeCapability({
      type,
      canvas: { title: '板源标记测试', icon: 'puzzle' },
      app: { panel: {} },
      usage: { block: 'shell:test:legacy-source' },
      data: { defaults: {} },
    })
    try {
      const legacy = mount(NodeContent, {
        props: { node: { id: 'n1', type, data: { h6BoardSource: 'legacy' } } as any },
      })
      expect(legacy.find('.node-content--legacy-source').exists()).toBe(true)
      legacy.unmount()

      const plain = mount(NodeContent, {
        props: { node: { id: 'n2', type, data: {} } as any },
      })
      expect(plain.find('.node-content--legacy-source').exists()).toBe(false)
      plain.unmount()
    } finally {
      if (unreg) unreg()
      unregisterNodeCapability(type)
    }
  })

  it('DockNodePanel 对 legacy 板隐藏参数折叠区并去 10px 内衬（满幅交还原版板）', async () => {
    const { readFileSync } = await import('node:fs')
    const css = readFileSync('src/ui-DockNodePanel.vue', 'utf8')
    expect(css).toMatch(/\.node-content--legacy-source\s+\.node-content__params\)\s*\{\s*display:\s*none/)
    expect(css).toMatch(/\.alpha-node-page--legacy-source\s+\.alpha-node-page__body\)\s*\{\s*padding:\s*0/)
  })
})
