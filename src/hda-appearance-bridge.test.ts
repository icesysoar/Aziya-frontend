// @vitest-environment jsdom
// hda-appearance-bridge.test.ts — 模块栈口径/新鲜度 + 右栏外观预设切换条 + 原子/代码节点进外观体系
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import { useSubgraphNavigation } from './composable-use-subgraph-navigation.ts'
import { chainFromSubgraph } from './hda-module-compose.ts'
import { nodeDisplayNames } from './node-content.ts'
import { registerNodeAppearance, nodeAppearanceOf } from './h6-preset-appearance.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { clearModuleSpecs, registerModuleSpec, type ModuleSpec } from './hda-module-spec.ts'
import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'
import { h6ConversationSubgraph, h6SessionListSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'
import { H6_ATOM_TYPES } from '../node-packages/h6-canonical-nodes/atoms.mjs'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'
import { register as registerScript } from '../node-packages/core-script-run/index.mjs'

const ROOT = path.join(__dirname, '..')
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const canonicalManifest = JSON.parse(read('node-packages/h6-canonical-nodes/package.json'))
const scriptManifest = JSON.parse(read('node-packages/core-script-run/package.json'))

function setup(topNodes: any[]) {
  const nodes = ref<any[]>(JSON.parse(JSON.stringify(topNodes)))
  const edges = ref<any[]>([])
  const workflowName = ref('workbuddy')
  const vm = useSubgraphNavigation({
    nodes, edges, workflowName,
    batchUpdate: (fn: () => void) => fn(),
    setStatus: () => {},
  })
  return { vm, nodes, edges }
}

function hdaNode(id = 'wb_list_1') {
  const sub = h6SessionListSubgraph()
  return {
    id, type: 'canonical::session-list::1',
    data: { title: '对话列表', subgraph: sub, widgetValues: { title: '对话列表' }, inputs: sub.inputs, outputs: sub.outputs },
  }
}

let disposeAppearance: (() => void) | null = null
beforeEach(() => {
  setActivePinia(createPinia())
  try { localStorage.removeItem('aziya.hda-canvas-view.v1') } catch { /* no storage */ }
  clearModuleSpecs()
  if (disposeAppearance) { disposeAppearance(); disposeAppearance = null }
  disposeAppearance = registerNodeAppearance('canonical::session-list::1', H6_APPEARANCE_MODULES[0])
})
afterEach(() => {
  clearModuleSpecs()
  if (disposeAppearance) { disposeAppearance(); disposeAppearance = null }
  try { unregisterShellPackage(canonicalManifest.id) } catch { /* not registered */ }
  try { unregisterShellPackage(scriptManifest.id) } catch { /* not registered */ }
})

describe('T1 模块栈标题与快照新鲜度', () => {
  it('1. 栈行标题 = 连线图显示名（中文 label，不是裸类型名）', () => {
    const chain = chainFromSubgraph(h6SessionListSubgraph(), { hostType: 'canonical::session-list::1' })
    const titles = chain.modules.map((m) => m.title || '')
    expect(titles.some((t) => t.includes('输入收集'))).toBe(true)
    expect(titles.some((t) => t.includes('分支闸'))).toBe(true)
    expect(titles.every((t) => !t.startsWith('core.'))).toBe(true)
  })

  it('2. graph 档加节点后切到 stack 档立即可见', async () => {
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const s = setup([hdaNode()])
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hdaNode()))
    expect(s.vm.hdaCanvasView.value).toBe('graph')
    const before = s.vm.moduleChain.value!.modules.map((m) => m.id)
    s.nodes.value.push({ id: 'added_in_graph', type: 'core.script.run', data: { label: '新代码节点' } })
    expect(s.vm.moduleChain.value!.modules.map((m) => m.id)).toEqual(before)
    s.vm.setHdaCanvasView('stack')
    const after = s.vm.moduleChain.value!.modules.map((m) => m.id)
    expect(after).toContain('added_in_graph')
    expect(s.vm.moduleChain.value!.modules.find((m) => m.id === 'added_in_graph')?.title).toBe('新代码节点')
  })

  it('3. 栈行标题逐行严格等于连线图显示名（含 widgetValues.title 覆盖 data.label）', async () => {
    await registerShellPackage(canonicalManifest.id, { manifest: canonicalManifest, register: registerCanonical })
    const sub = h6ConversationSubgraph()
    const chain = chainFromSubgraph(sub, { hostType: 'canonical::conversation::1' })
    const graphNodes = (sub.nodes as Array<Record<string, unknown>>).map((n) => ({
      id: String(n.id), type: String(n.type), data: n.data as Record<string, unknown>,
    }))
    expect(chain.modules.map((m) => m.title)).toEqual(graphNodes.map((n) => nodeDisplayNames(n).title))
    // 真机复现：data.label='控件解析' 但 widgetValues.title='会话主区'，连线图念后者，栈行必须也念后者
    const overridden = {
      nodes: [{ id: 'header', type: 'core.widget.resolve', data: { label: '控件解析', widgetValues: { title: '会话主区' } } }],
      links: [],
    }
    const node = overridden.nodes[0]
    expect(nodeDisplayNames(node).title).toBe('会话主区')
    expect(chainFromSubgraph(overridden).modules[0].title).toBe('会话主区')
  })
})

describe('T3 原子与代码节点进外观体系', () => {
  it('1. 9 原子 + core.script.run 的 appearance 声明可经 nodeAppearanceOf 解析', async () => {
    await registerShellPackage(canonicalManifest.id, { manifest: canonicalManifest, register: registerCanonical })
    await registerShellPackage(scriptManifest.id, { manifest: scriptManifest, register: registerScript })
    for (const type of [...H6_ATOM_TYPES, 'core.script.run']) {
      const spec = nodeAppearanceOf(type)
      expect(spec, `${type} 缺 appearance 声明`).toBeTruthy()
      expect(spec!.default?.shape, `${type} 缺 default.shape`).toBeTruthy()
      expect(spec!.default?.label, `${type} 缺 default.label`).toBeTruthy()
      for (const p of ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']) {
        expect(spec!.presets?.[p]?.shape, `${type} 缺 ${p} 预设形状`).toBeTruthy()
        expect(spec!.presets?.[p]?.label, `${type} 缺 ${p} 预设名`).toBeTruthy()
      }
    }
  })

  it('2. core.script.run 出现在 usableModules（可拖入模块栈）', async () => {
    await registerShellPackage(canonicalManifest.id, { manifest: canonicalManifest, register: registerCanonical })
    await registerShellPackage(scriptManifest.id, { manifest: scriptManifest, register: registerScript })
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const hda = hdaNode()
    const s = setup([hda])
    s.vm.enterSubgraphFromEvent(subgraphEnterDetail(hda))
    const ids = (s.vm as any).usableModules().map((m: ModuleSpec) => m.id)
    expect(ids).toContain('core.script.run')
  })
})
