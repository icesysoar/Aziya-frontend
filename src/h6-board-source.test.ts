// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { defineComponent, h } from 'vue'
import { registerUsageRenderer } from './core-capability-renderers.ts'
import { resolveBoardRenderers, getBoardRendererForNode } from './node-board-renderers.ts'

const canonicalBoard = defineComponent({ name: 'TestCanonical', render: () => h('div', 'canonical') })
const legacyBoard = defineComponent({ name: 'TestLegacy', render: () => h('div', 'legacy') })

describe('H6 DIY 板源选择：canonical 升级节点可插回包自带 1:1 板', () => {
  it('默认仍解 canonical 板，h6BoardSource=legacy 才按 h6LegacyAlias 解包板', async () => {
    await resolveBoardRenderers()
    const off = [
      registerUsageRenderer('canonical::conversation::1', canonicalBoard),
      registerUsageRenderer('shell:demo-pkg:demo.chat', legacyBoard),
    ]
    try {
      const node = {
        id: 'n1',
        type: 'canonical::conversation::1',
        data: { h6Canonical: 'canonical::conversation::1', h6LegacyAlias: 'demo.chat' },
      }
      expect(getBoardRendererForNode(node, 'canonical::conversation::1')).toBe(canonicalBoard)
      const legacyNode = {
        ...node,
        data: { ...node.data, h6BoardSource: 'legacy' },
      }
      expect(getBoardRendererForNode(legacyNode, 'canonical::conversation::1')).toBe(legacyBoard)
    } finally {
      for (const dispose of off) dispose()
    }
  })

  it('alias 无对应包板时回落 canonical，不产生空渲染', async () => {
    await resolveBoardRenderers()
    const off = registerUsageRenderer('canonical::conversation::1', canonicalBoard)
    try {
      const node = {
        id: 'n2',
        type: 'canonical::conversation::1',
        data: { h6LegacyAlias: 'demo.missing', h6BoardSource: 'legacy' },
      }
      expect(getBoardRendererForNode(node, 'canonical::conversation::1')).toBe(canonicalBoard)
    } finally {
      off()
    }
  })
})
