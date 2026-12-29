// @vitest-environment jsdom
// H6 V13：4 个规范节点在 HDA 形式下保留原版应用态 Board（5 套预设样式）
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { register } from '../node-packages/h6-canonical-nodes/index.mjs'

const ROOT = path.join(__dirname, '..')
const PKG = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const TYPES = ['canonical::context::1']

function loadDefs(): {
  defs: Record<string, Record<string, unknown>>
  published: unknown[]
} {
  const defs: Record<string, Record<string, unknown>> = {}
  const published: unknown[] = []
  register({
    h, defineComponent,
    panels: shellWorkbenchPanels,
    controls: {},
    manifest: { id: 'h6-canonical-nodes' },
    log: { info() {}, warn() {}, error() {} },
    publishOutputs(nodeId: string, outputs: unknown) { published.push({ nodeId, outputs }) },
    registerNode(d: Record<string, unknown>) { defs[String(d.type)] = d },
  } as never)
  return { defs, published }
}

function boardProps(type: string, opts: { preset?: string; widgetValues?: Record<string, unknown>; nodeId?: string } = {}): Record<string, unknown> {
  const nodeId = opts.nodeId || 'h6_node'
  const widgetValues = opts.widgetValues || {}
  return {
    block: { id: nodeId, nodeId, blockType: `shell:h6-canonical-nodes:${type}`, nodeType: type, title: '规范节点', widgetValues },
    node: { id: nodeId, type, data: { h6PresetId: opts.preset || 'fifth', widgetValues } },
    widgetValues,
    inputs: {},
    outputs: {},
    value: null,
    isRunning: false,
    controls: {},
  }
}

function mountBoard(type: string, opts: { preset?: string; widgetValues?: Record<string, unknown> } = {}) {
  const { defs } = loadDefs()
  const def = defs[type]
  const props = boardProps(type, opts)
  return mount(defineComponent({ render: () => (def.renderBoard as (e: unknown) => unknown)(props) as never }))
}

function renderedTitle(type: string, preset: string): string {
  const el = mountBoard(type, { preset }).find('.an-wb-chat__title, .an-wb__title')
  return el.exists() ? el.text() : ''
}

describe('H6 V13 规范节点应用态 Board（中性底子）', () => {
  it('1. 4 个规范节点 HDA 子图与原版 Board 并存', () => {
    const { defs } = loadDefs()
    for (const type of ['canonical::session-list::1', 'canonical::conversation::1', 'canonical::composer::1', 'canonical::context::1']) {
      expect(defs[type]?.subgraph, `${type} 应登记 HDA 子图`).toBeTruthy()
      expect(defs[type]?.appearance, `${type} 应登记外壳预设`).toBeTruthy()
      expect(typeof defs[type]?.renderBoard, `${type} 应登记应用态 Board`).toBe('function')
    }
  })

  it('2. 会话列表：HDA 子图 + 中性底子外观 + 原版 Board', () => {
    const { defs } = loadDefs()
    const def = defs['canonical::session-list::1']
    expect(def?.codeSpec, '会话列表不应带旧 codeSpec').toBeUndefined()
    expect(def?.subgraph, '会话列表应登记子图').toBeTruthy()
    expect(typeof def?.renderBoard, '会话列表应登记 Board').toBe('function')
    const presets = (def?.appearance as { presets?: Record<string, { shape?: string; label?: string }> })?.presets || {}
    expect(presets.fifth).toMatchObject({ shape: 'tabbed_left', label: '会话列表' })
    expect(mountBoard('canonical::session-list::1', { preset: 'trae' }).text()).toContain('新建对话')
  })

  it('3. 主对话：HDA 子图 + 中性底子外观 + 原版 Board', () => {
    const { defs } = loadDefs()
    const def = defs['canonical::conversation::1']
    expect(def?.codeSpec, '主对话不应带旧 codeSpec').toBeUndefined()
    expect(def?.subgraph, '主对话应登记子图').toBeTruthy()
    expect(typeof def?.renderBoard, '主对话应登记 Board').toBe('function')
    const presets = (def?.appearance as { presets?: Record<string, { shape?: string; label?: string }> })?.presets || {}
    expect(presets.fifth).toMatchObject({ shape: 'squared', label: '主对话' })
    expect(renderedTitle('canonical::conversation::1', 'workbuddy')).toBe('主对话')
    expect(renderedTitle('canonical::conversation::1', 'evox')).toBe('主对话')
  })

  it('4. 输入栏：HDA 子图 + 中性底子外观 + 原版 Board', () => {
    const { defs } = loadDefs()
    const def = defs['canonical::composer::1']
    expect(def?.codeSpec, '输入栏不应带旧 codeSpec').toBeUndefined()
    expect(def?.subgraph, '输入栏应登记子图').toBeTruthy()
    expect(typeof def?.renderBoard, '输入栏应登记 Board').toBe('function')
    const presets = (def?.appearance as { presets?: Record<string, { shape?: string; label?: string }> })?.presets || {}
    expect(presets.fifth).toMatchObject({ shape: 'tilted', label: '输入栏' })
    expect(renderedTitle('canonical::composer::1', 'workbuddy')).toBe('输入栏')
    expect(renderedTitle('canonical::composer::1', 'evox')).toBe('输入栏')
  })

  it('5. 上下文侧栏：HDA 子图 + 中性底子外观 + 原版 Board', () => {
    const { defs } = loadDefs()
    const def = defs['canonical::context::1']
    expect(def?.codeSpec, '上下文侧栏不应带旧 codeSpec').toBeUndefined()
    expect(def?.subgraph, '上下文侧栏应登记子图').toBeTruthy()
    expect(typeof def?.renderBoard, '上下文侧栏应登记 Board').toBe('function')
    const presets = (def?.appearance as { presets?: Record<string, { shape?: string; label?: string }> })?.presets || {}
    expect(presets.fifth).toMatchObject({ shape: 'circle', label: '上下文侧栏' })
    expect(renderedTitle('canonical::context::1', 'evox')).toBe('上下文侧栏')
  })

  it('6. 预设热切换：同一规范节点换 h6PresetId 后外观标题保持中性底子（选完即脱钩）', () => {
    const { defs } = loadDefs()
    expect(defs['canonical::context::1']?.appearance, '上下文侧栏应登记中性外观').toBeTruthy()
    expect(renderedTitle('canonical::context::1', 'fifth')).toBe('上下文侧栏')
    expect(renderedTitle('canonical::context::1', 'evox')).toBe('上下文侧栏')
    expect(renderedTitle('canonical::context::1', 'trae')).toBe('上下文侧栏')
  })

  it('7. 样式归壳：包内源码不写私有色值/px/内联 style/HTML，旧轨 code-specs 已退役', () => {
    for (const file of ['index.mjs', 'server.mjs', 'atoms.mjs', 'subgraphs.mjs', 'boards.mjs', 'preset-styles.mjs']) {
      const src = fs.readFileSync(path.join(PKG, file), 'utf8')
      expect(src, `${file} 出现私有色值`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(src, `${file} 出现 px 度量`).not.toMatch(/\b\d+(\.\d+)?px\b/)
      expect(src, `${file} 出现内联 style`).not.toMatch(/\bstyle\s*:/)
      expect(src, `${file} 出现 innerHTML/v-html`).not.toMatch(/innerHTML|v-html|dangerouslyUseHTMLString/)
    }
    expect(fs.existsSync(path.join(PKG, 'code-specs.mjs')), '旧轨 code-specs.mjs 仍存在').toBe(false)
    expect(fs.existsSync(path.join(PKG, 'boards.mjs')), '原版应用态 Board 缺失').toBe(true)
    expect(fs.existsSync(path.join(PKG, 'preset-styles.mjs')), '原版预设样式数据缺失').toBe(true)
    const indexSrc = fs.readFileSync(path.join(PKG, 'index.mjs'), 'utf8')
    expect(indexSrc, 'index.mjs 仍引用旧 codeSpec').not.toMatch(/CODE_SPECS|code-specs|codeSpec\b/)
  })

  it('8. 宿主把 node 递给 Board：NodeContent 的 Board 挂载点传 node（预设读得到）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'node-content.ts'), 'utf8')
    const block = src.slice(src.indexOf('h(comp, {'), src.indexOf('})', src.indexOf('h(comp, {')))
    expect(block).toMatch(/\bnode\b/)
  })
})
