// @vitest-environment jsdom
// h6-v27-parms-and-blueprint.test.ts — 属性栏 HDA 可调 + 外观直改移除 + 蓝图态切应用隔离
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { h6SessionListSubgraph, h6ConversationSubgraph, h6ComposerSubgraph, h6ContextSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'

const ROOT = process.cwd()
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const SUBS = [
  ['canonical::session-list::1', h6SessionListSubgraph()],
  ['canonical::conversation::1', h6ConversationSubgraph()],
  ['canonical::composer::1', h6ComposerSubgraph()],
  ['canonical::context::1', h6ContextSubgraph()],
] as const

describe('H6 V27 · 属性栏可调与蓝图隔离', () => {
  it('1. 4 型 HDA 提升参数进属性栏参数行，值读 widgetValues 且可编辑落盘', async () => {
    const mod = await import('./h6-hda-parms.ts')
    for (const [type, sub] of SUBS) {
      const specs = (sub.paramInterface || []) as Array<{ key: string; label: string; defaultValue: unknown }>
      expect(specs.length, `${type} 提升参数`).toBeGreaterThan(0)
      const node = { type, data: { subgraph: sub, widgetValues: { [specs[0].key]: '改过的值' } } }
      const rows = mod.hdaParmRowsOf(node)
      expect(rows.map((r: { key: string }) => r.key), `${type} 参数顺序`).toEqual(specs.map((s) => s.key))
      expect(rows[0].value, `${type} 首参读实例值`).toBe('改过的值')
      expect(rows[0].defaultValue, `${type} 首参默认值`).toBe(specs[0].defaultValue)
      const w = mount(HoudiniParamEditor, { props: { parms: rows, values: {} } })
      expect(w.findAll('.hpe-row').length, `${type} 参数行已渲染`).toBeGreaterThan(0)
      w.unmount()
    }
  })

  it('2. 已保存形态不出现外观预设直改按钮排', () => {
    const panel = read('src/ui-RightPanel.vue')
    expect(panel).not.toContain('data-h6-preset-switch')
    expect(panel).not.toContain('onH6PresetSwitch')
  })

  it('3. 属性栏信息页显示 HDA 节点样式预览，不再只有空标题', () => {
    const panel = read('src/ui-RightPanel.vue')
    expect(panel).toMatch(/hdaParmRowsOf|hdaParamSpecsOf/)
    expect(panel).toMatch(/previewNode[\s\S]*hda/)
    const content = read('src/node-content.ts')
    expect(content).toMatch(/if \(hda\)[\s\S]*resultArea/)
  })

  it('4. 进入应用态前退出子图视图栈，杜绝原子节点泄漏', () => {
    const app = read('src/App.vue')
    expect(app).toMatch(/function exitSubgraphForAppView[\s\S]*alpha-exit-subgraph-all/)
    expect(app).toMatch(/async function switchToPageMode\(\) \{\s*exitSubgraphForAppView\(\)/)
    expect(app).toMatch(/onModeSwitch[\s\S]*exitSubgraphForAppView\(\)/)
  })

  it('5. HDA 蓝图壳接口与名牌可见，不被 6px 与 display:none 抹掉', () => {
    const css = read('src/node-alpha-node-layout-fix.css')
    expect(css).not.toMatch(/\.alpha-node--bp-tile \.alpha-node__port-label \{ display: none; \}/)
    const handle = css.match(/\.node-editor-shell \.alpha-node--bp-tile \.alpha-node__handle \{[^}]*\}/)?.[0] || ''
    expect(handle).toContain('var(--an-node-port-size)')
  })
})
