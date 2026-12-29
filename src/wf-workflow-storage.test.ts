// @vitest-environment node
// 外观描述符持久化接线：serializeNodes 的 data 白名单必须放行 blockAppearance。
// 编辑器经 update-node-meta → patchNodeData 把描述符写进 node.data.blockAppearance，
// 存盘白名单漏这一格 = 「屏上改了、保存即丢」。三条判据：存在且深等于源；深拷贝
// （改源不伤已序列化输出）；没描述符不写键（存量文档形状不变）。
import { describe, expect, it } from 'vitest'
import { serializeNodes } from './wf-workflow-storage.ts'

function sampleAppearance() {
  return {
    skin: 'spacious',
    parts: { head: 'tabs', welcome: 'hero', composer: 'card' },
    tokens: { radius: 'lg', brand: 'WorkBuddy', nav: true },
  }
}

function appearanceNode(id: string, appearance: unknown) {
  return {
    id,
    type: 'x',
    position: { x: 0, y: 0 },
    data: { nodeType: 'x', blockAppearance: appearance },
  }
}

describe('外观描述符落盘（data.blockAppearance）', () => {
  it('写侧认得 blockAppearance：嵌套描述符完整落盘、与源深等', () => {
    const appearance = sampleAppearance()
    const [saved] = serializeNodes([appearanceNode('a', appearance)])
    expect(saved.data.blockAppearance).toEqual(appearance)
  })

  it('深拷贝落盘：序列化之后再改源对象，输出不受影响', () => {
    const appearance = sampleAppearance()
    const [saved] = serializeNodes([appearanceNode('a', appearance)])
    appearance.parts.head = 'MUTATED'
    appearance.tokens.brand = 'MUTATED'
    appearance.tokens.nav = false
    expect(saved.data.blockAppearance).toEqual(sampleAppearance())
    expect(saved.data.blockAppearance).not.toBe(appearance)
  })

  it('没描述符不写这个键，存量文档形状不变', () => {
    const [saved] = serializeNodes([
      { id: 'b', type: 'x', position: { x: 0, y: 0 }, data: { nodeType: 'x' } },
    ])
    expect('blockAppearance' in saved.data).toBe(false)
  })
})