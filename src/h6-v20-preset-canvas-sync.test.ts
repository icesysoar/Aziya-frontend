// @vitest-environment jsdom
// H6 V20：预设切换后画布瓦片与右栏/应用态读同一份外观（VueFlow data 替换写口）
import fs from 'node:fs'
import path from 'node:path'
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { useNodeOperations } from './composable-use-node-operations.ts'
import { h6PresetSwitchPatch } from './h6-preset-switch.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import { shapeForNodeType } from './node-shape-registry.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'
import { NODE_SHAPES } from './node-shapes.generated.ts'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))
const TYPE = 'canonical::conversation::1'

describe('H6 V20 预设切换画布同步', () => {
  it('1. 预设 patch 清掉 shape/title 后，经 patchNodeData 抵达 VueFlow 节点并解析出预设形状', async () => {
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST as never, register: registerCanonical as never } as never)
    try {
      const raw = { id: 'h6_conversation', type: TYPE, data: { h6PresetId: 'fifth', shape: 'tilted' } }
      const vfNode = { id: raw.id, type: raw.type, data: { ...raw.data } as Record<string, unknown> }
      const vf = {
        findNode: (id: string) => (id === vfNode.id ? vfNode : null),
        updateNodeData: (id: string, next: Record<string, unknown>, opts?: { replace?: boolean }) => {
          const target = vf.findNode(id)
          if (target && opts?.replace) target.data = next
        },
      }
      const nodes = ref([{ ...raw, data: { ...raw.data } }])
      const ops = useNodeOperations({ nodes, edges: ref([]), showRightPanel: ref(false), flowInstance: vf })
      const patch = h6PresetSwitchPatch(TYPE, vfNode.data, 'evox').patch
      expect(patch).toEqual({ h6PresetId: 'evox', shape: undefined, title: undefined })
      ops.onUpdateNodeMeta(raw.id, patch)
      expect(vfNode.data.h6PresetId).toBe('evox')
      expect(vfNode.data.shape).toBeUndefined()
      const view = h6ShellAppearanceOf(TYPE, vfNode.data)
      expect(view?.shape).toBe('diamond')
      expect(view?.label).toBe('EvoX 对话')
      expect(shapeForNodeType(TYPE, vfNode.data.shape || view?.shape)).toBe('diamond')
      expect(NODE_SHAPES.diamond).toBeTruthy()
    } finally {
      unregisterShellPackage(MANIFEST.id)
    }
  })

  it('2. 容器瓦片渲染器读同一份外观预设（形状与标题），不再只认 data.shape', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'node-blueprint-container-node.ts'), 'utf8')
    expect(src).toContain("import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'")
    expect(src).toContain('const shellView = h6ShellAppearanceOf(')
    expect(src).toContain('shapeName: tileShape')
    expect(src).toContain('shellView?.label')
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST as never, register: registerCanonical as never } as never)
    try {
      for (const [preset, shape, label] of [
        ['fifth', 'squared', '主对话'],
        ['workbuddy', 'tilted', 'WorkBuddy 对话'],
        ['deepseek', 'circle', 'DeepSeek 对话'],
        ['trae', 'tabbed_left', 'Trae 对话'],
        ['evox', 'diamond', 'EvoX 对话'],
      ]) {
        const view = h6ShellAppearanceOf(TYPE, { nodeType: TYPE, h6PresetId: preset })
        expect(view?.shape, preset).toBe(shape)
        expect(view?.label, preset).toBe(label)
      }
    } finally {
      unregisterShellPackage(MANIFEST.id)
    }
  })
})
