// @vitest-environment jsdom
// 守卫：Board 就地改 block.widgetValues 必须经写回网落到 node.data.widgetValues
// 真机根因：blockPayload 是合成副本，普通对象不进 Vue 深响应 ⇒ textarea 改码不落真相源，
// 「运行代码」仍执行默认 return 1 + 2。本测试先钉住这条通用写回链。
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'

const mockBoardRenderer = () =>
    defineComponent({
      props: ['block'],
      setup(props) {
        return () =>
          h(
            'button',
            {
              'data-test': 'edit-code',
              onClick: () => {
                ;(props.block as any).widgetValues.code = 'return 6 * 7'
              },
            },
            'edit',
          )
      },
    })

vi.mock('./node-board-renderers.ts', () => ({
  getBoardRendererFromCache: () => mockBoardRenderer(),
  getBoardRendererForNode: () => mockBoardRenderer(),
  resolveBoardRenderers: async () => {},
}))

import { NodeContent } from './node-content.ts'
import { registerNodeCapability, unregisterNodeCapability } from './node-capability.ts'

describe('NodeContent · Board 写回网', () => {
  it('Board 就地改 block.widgetValues.code 会同步到 node.data.widgetValues', async () => {
    const type = 'test.board-writeback'
    const unreg = registerNodeCapability({
      type,
      canvas: { title: '写回测试', icon: 'puzzle' },
      app: { panel: {} },
      usage: { block: 'shell:test:board-writeback' },
      data: { defaults: { code: 'return 1 + 2' } },
    })
    try {
      const node: any = {
        id: 'n1',
        type,
        data: { widgetValues: { code: 'return 1 + 2' } },
      }
      const w = mount(NodeContent, { props: { node } })
      await nextTick()
      await w.find('[data-test="edit-code"]').trigger('click')
      await nextTick()
      expect(node.data.widgetValues.code, 'Board 写码未落回节点真相源').toBe('return 6 * 7')
      w.unmount()
    } finally {
      if (unreg) unreg()
      unregisterNodeCapability(type)
    }
  })
})
