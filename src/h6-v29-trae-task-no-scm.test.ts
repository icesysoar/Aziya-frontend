// @vitest-environment jsdom
// H6 V29：Trae 任务节点不得复制源代码管理（更改/智能体审查/图形）；SCM 仍由独立 trae.git 节点承担
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { register } from '../node-packages/h6-canonical-nodes/index.mjs'
import { PRESET_STYLES } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'
import { resolveBoardStyle } from '../node-packages/h6-canonical-nodes/parts.mjs'

const ROOT = path.join(__dirname, '..')
const TYPE = 'canonical::session-list::1'

function renderTraeTask(): HTMLElement {
  const defs: Record<string, any> = {}
  register({
    h, defineComponent, panels: shellWorkbenchPanels, controls: {},
    manifest: { id: 'h6-canonical-nodes', types: [TYPE] },
    log: { info() {}, warn() {}, error() {} }, publishOutputs() {},
    registerNode(d: Record<string, any>) { defs[String(d.type)] = d },
  } as never)
  const widgetValues = {}
  const wrapper = mount(defineComponent({
    render: () => (defs[TYPE].renderBoard as (p: unknown) => unknown)({
      block: { id: 'h6_node', nodeId: 'h6_node', blockType: `shell:h6-canonical-nodes:${TYPE}`, nodeType: TYPE, title: '规范节点', widgetValues },
      node: { id: 'h6_node', type: TYPE, data: { h6PresetId: 'trae', widgetValues } },
      widgetValues, inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
    }) as never,
  }))
  return wrapper.element as HTMLElement
}

describe('H6 V29 Trae 任务节点还原', () => {
  it('1. Trae 预设退役后回落中性底子，不再带 scm 数据', () => {
    const s = (resolveBoardStyle as any)('trae')
    // 退役预设 id 不再是合法 preset：resolveBoardStyle 回落 neutral（head 回 default、品牌名清空）
    expect(s.sessionList.parts.head).toBe('default')
    expect(s.sessionList.parts.brand).toBe('')
    // Trae 样式表整体退役 —— scm 数据连同预设一起消失
    expect((PRESET_STYLES as any).trae).toBeUndefined()
  })

  it('2. Trae 任务面板不再渲染更改/发布 Branch/智能体审查/图形，列表保留新建入口与空态', () => {
    const el = renderTraeTask()
    expect(el.querySelector('[data-wb-scm]')).toBeNull()
    const text = el.textContent || ''
    for (const s of ['更改', '发布 Branch', '智能体审查', '图形']) expect(text).not.toContain(s)
    // Trae 品牌题名随预设退役消失；中性底子的会话列表保留「新建对话」入口与「暂无会话」空态
    expect(text).not.toContain('Trae 任务')
    expect(text).toContain('新建对话')
    expect(text).toContain('暂无会话')
  })

  it('3. 壳不再保留复制 SCM 的通用零件分支与样式', () => {
    const panels = fs.readFileSync(path.join(ROOT, 'src', 'workbench-panels.ts'), 'utf8')
    const types = fs.readFileSync(path.join(ROOT, 'src', 'workbench-panel-types.ts'), 'utf8')
    const css = fs.readFileSync(path.join(ROOT, 'src', 'workbench-panels.css'), 'utf8')
    expect(panels).not.toContain('scmBlock')
    expect(panels).not.toContain("head === 'scm'")
    expect(types).not.toContain('| \'scm\'')
    expect(types).not.toContain('WorkbenchScm')
    expect(css).not.toContain('.an-wb-scm{')
  })

  it('4. Trae 工作台源代码管理节点仍独立存在且映射 git 资产', () => {
    const asset = fs.readFileSync(path.join(ROOT, 'src', 'shell-agent-asset.ts'), 'utf8')
    expect(asset).toContain("'trae.git': 'git'")
  })
})
