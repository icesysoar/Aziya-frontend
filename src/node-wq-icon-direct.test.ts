// @vitest-environment node
// 真凶：wq-blueprint/shared/spec-shared.js 的 ICON_MAP 把节点声明的语义图标降级成通用图标
// （lock→param / zap→python / search,vault→data …），导致大量节点长一个样。
// 修复：canvas.icon 直通 spec.icon（壳目录已补齐所需字形）。
// 失败先行：当前 ICON_MAP 降级，测试应红。
import { describe, expect, it } from 'vitest'
import { wqCapability } from '../node-packages/wq-blueprint/shared/spec-shared.js'

const CASES: Array<[string, string]> = [
  ['lock', 'lock'],
  ['zap', 'zap'],
  ['search', 'search'],
  ['vault', 'vault'],
  ['pyramid', 'pyramid'],
  ['wrench', 'wrench'],
  ['gauge', 'gauge'],
  ['send', 'send'],
  ['database', 'database'],
  ['sparkles', 'sparkles'],
  ['text', 'text'],
  ['table', 'table'],
]

describe('WQ canvas.icon 直通 spec.icon（不再降级成通用图标）', () => {
  for (const [declared, want] of CASES) {
    it(`icon:'${declared}' → canvas.icon='${want}'`, () => {
      const cap = wqCapability({ type: 'wq/t', title: 't', icon: declared, description: '', widgets: {}, inputs: {}, outputs: {}, zone: '' })
      expect(cap.canvas.icon).toBe(want)
    })
  }
})
