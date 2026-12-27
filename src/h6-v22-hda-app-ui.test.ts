// @vitest-environment jsdom
// H6 V22：HDA 节点在应用态/属性栏必须渲染原版完整界面，不得退化为空白外壳
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { register } from '../node-packages/h6-canonical-nodes/index.mjs'

const ROOT = path.join(__dirname, '..')
const TYPES = [
  'canonical::session-list::1',
  'canonical::conversation::1',
  'canonical::composer::1',
  'canonical::context::1',
]

function loadDefs(): Record<string, Record<string, any>> {
  const defs: Record<string, Record<string, any>> = {}
  register({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes', types: TYPES },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs() {},
    registerNode(d: Record<string, any>) { defs[String(d.type)] = d },
  } as never)
  return defs
}

function boardProps(type: string, preset = 'fifth'): Record<string, unknown> {
  const widgetValues = {}
  return {
    block: { id: 'h6_node', nodeId: 'h6_node', blockType: `shell:h6-canonical-nodes:${type}`, nodeType: type, title: '规范节点', widgetValues },
    node: { id: 'h6_node', type, data: { h6PresetId: preset, widgetValues } },
    widgetValues,
    inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
  }
}

describe('H6 V22 HDA 应用态界面（修白屏）', () => {
  const defs = loadDefs()

  it('1. 4 个 HDA 节点同时登记子图与 Board 渲染器', () => {
    for (const type of TYPES) {
      expect(defs[type]?.subgraph, `${type} 应有 HDA 子图`).toBeTruthy()
      expect(defs[type]?.appearance, `${type} 应有外观预设`).toBeTruthy()
      expect(typeof defs[type]?.renderBoard, `${type} 应有应用态 Board`).toBe('function')
    }
  })

  it('2. 4 块应用态面板挂载后渲染出原版真实内容，而非空白', () => {
    const expected = [
      ['canonical::session-list::1', '新建对话'],
      ['canonical::conversation::1', '开始和 Agent 聊聊'],
      ['canonical::composer::1', '给 Agent 说点什么…'],
      ['canonical::context::1', '暂无上下文'],
    ]
    for (const [type, text] of expected) {
      const def = defs[type]
      const wrapper = mount(defineComponent({ render: () => (def.renderBoard as (p: unknown) => unknown)(boardProps(type)) as never }))
      expect(wrapper.text(), `${type} 应显示「${text}」`).toContain(text)
      wrapper.unmount()
    }
  })

  it('3. NodeContent 对有 Board 的 HDA 节点走 Board 分支，不短路成空壳', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'node-content.ts'), 'utf8')
    const body = src.slice(src.indexOf('return () => {', src.indexOf("name: 'NodeContent'")))
    const boardAt = body.indexOf('const bt = blockType.value')
    const hdaAt = body.indexOf('const hda = hdaShellOf(node)')
    expect(boardAt, 'NodeContent 应有 Board 渲染分支').toBeGreaterThan(0)
    expect(hdaAt < boardAt, 'HDA 外壳短路不得排在 Board 分支之前').toBe(true)
  })
})
