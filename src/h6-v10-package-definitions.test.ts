// @vitest-environment node
// H6 V10：四个规范节点的定义（外壳 / 参数接口 / 预设 / 内部原子图）归正式节点包持有
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { executeGraph } from './core-execution-engine.ts'
import { H6_CANONICAL_TYPES, H6_PRESET_IDS } from './h6-canonical-alias.ts'
import { nodeCodeSpecOf } from './node-code-spec.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import { getNodeCapability, capabilityToNodeDef } from './node-capability.ts'
import { nodeCapability, registerShellPackage, unregisterShellPackage, type ShellPackageManifest } from './shell-package-runtime.ts'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)
const manifest = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')) as ShellPackageManifest

interface PackageHdaDefinition {
  subgraph: { id?: string; nodes: Array<Record<string, any>>; links?: Array<Record<string, any>>; [key: string]: any }
  appearance: {
    default: { shape?: string; label?: string; [key: string]: any }
    presets?: Record<string, { shape?: string; label?: string }>
  }
}

async function packageModule(): Promise<{ register: (ctx: any) => void }> {
  return import(`${pathToFileURL(path.join(PKG_DIR, 'index.mjs')).href}?t=${Date.now()}`) as Promise<{ register: (ctx: any) => void }>
}

async function packageSpecs(): Promise<Record<string, PackageHdaDefinition>> {
  const mod = await import(`${pathToFileURL(path.join(PKG_DIR, 'subgraphs.mjs')).href}?t=${Date.now()}`) as Record<string, any>
  return {
    'canonical::session-list::1': { subgraph: mod.H6_SESSION_LIST_SUBGRAPH, appearance: mod.H6_SESSION_LIST_APPEARANCE },
    'canonical::conversation::1': { subgraph: mod.H6_CONVERSATION_SUBGRAPH, appearance: mod.H6_CONVERSATION_APPEARANCE },
    'canonical::composer::1': { subgraph: mod.H6_COMPOSER_SUBGRAPH, appearance: mod.H6_COMPOSER_APPEARANCE },
    'canonical::context::1': { subgraph: mod.H6_CONTEXT_SUBGRAPH, appearance: mod.H6_CONTEXT_APPEARANCE },
  }
}

describe('H6 V10 四个节点定义归正式节点包', () => {
  it('1. 包内 subgraphs.mjs 持有 4 份 HDA 子图与外观定义，4 型齐全', async () => {
    const specs = await packageSpecs()
    expect(Object.keys(specs).sort()).toEqual(CANONICAL_IDS.slice().sort())
    for (const id of CANONICAL_IDS) {
      const hda = specs[id]
      expect(hda?.subgraph, `${id} 缺子图`).toBeTruthy()
      expect(hda?.appearance, `${id} 缺外观`).toBeTruthy()
      expect(hda?.subgraph?.nodes?.length, id).toBeGreaterThan(0)
      expect(hda?.appearance?.default?.label, id).toBeTruthy()
      for (const preset of H6_PRESET_IDS) {
        expect(hda?.appearance?.presets?.[preset]?.shape, `${id}@${preset} 缺预设 shape`).toBeTruthy()
      }
      const presetShapes = H6_PRESET_IDS.map((preset) => hda.appearance.presets?.[preset]?.shape)
      expect(presetShapes, `${id} 默认 shape 不在 5 预设内`).toContain(hda.appearance.default?.shape)
      expect(hda.appearance.default?.shape, `${id} 默认 shape 应与默认预设 fifth 一致`).toBe(hda.appearance.presets?.fifth?.shape)
    }
  })

  it('2. 壳代码不再内置这 4 份定义：未登记包时按身份查不到定义', async () => {
    const shellSrc = fs.readFileSync(path.join(ROOT, 'src', 'node-code-spec.ts'), 'utf8')
    for (const literal of [
      "'canonical::composer::1'",
      "'canonical::conversation::1'",
      "'canonical::session-list::1'",
      "'canonical::context::1'",
      '给 Agent 说点什么',
      'WorkBuddy 对话',
    ]) {
      expect(shellSrc, `壳内仍有定义数据: ${literal}`).not.toContain(literal)
    }
    for (const id of CANONICAL_IDS) {
      expect(nodeCodeSpecOf(id), `${id} 未登记包时应为空`).toBeNull()
      expect(h6ShellAppearanceOf(id, {}), `${id} 未登记包时外观应为空`).toBeNull()
    }
  })

  it('3. 包登记后 HDA 定义可用：nodeCodeSpecOf 为空，外观随包内 5 预设生效', async () => {
    try {
      const mod = await packageModule()
      await registerShellPackage(manifest.id, { ...mod, manifest } as any)
      const specs = await packageSpecs()
      for (const id of CANONICAL_IDS) {
        expect(nodeCodeSpecOf(id), id).toBeNull()
        const appearance = specs[id].appearance
        for (const preset of H6_PRESET_IDS) {
          const view = h6ShellAppearanceOf(id, { h6PresetId: preset })
          expect(view?.shape, `${id}@${preset}`).toBe(appearance.presets?.[preset]?.shape)
          expect(view?.label, `${id}@${preset}`).toBe(appearance.presets?.[preset]?.label)
        }
        const dflt = h6ShellAppearanceOf(id, {})
        expect(dflt?.shape, `${id} 默认 shape`).toBe(appearance.default.shape)
        expect(dflt?.label, `${id} 默认标题`).toBe(appearance.default.label)
      }
    } finally {
      unregisterShellPackage(manifest.id)
    }
  })

  it('4. 登记把包定义带进节点能力包与节点定义（HDA 子图随包下传）', async () => {
    try {
      const mod = await packageModule()
      await registerShellPackage(manifest.id, { ...mod, manifest } as any)
      const specs = await packageSpecs()
      for (const id of CANONICAL_IDS) {
        const cap = getNodeCapability(id)
        expect(cap, `${id} 缺能力包`).toBeTruthy()
        expect(cap?.codeSpec, `${id} HDA 不应再带 codeSpec`).toBeUndefined()
        const subgraph = (cap?.canvas as { subgraph?: unknown } | undefined)?.subgraph
        expect(subgraph, `${id} capability 缺子图`).toBeTruthy()
        expect(subgraph, `${id} capability 子图与包内不一致`).toEqual(specs[id].subgraph)
        const def = capabilityToNodeDef(id, cap!)
        expect(def?.subgraph, `${id} nodeDef 缺子图`).toBeTruthy()
        expect(def?.subgraph, `${id} nodeDef 子图与包内不一致`).toEqual(specs[id].subgraph)
        expect(def?.codeSpec, `${id} nodeDef HDA 不应带 codeSpec`).toBeUndefined()
      }
    } finally {
      unregisterShellPackage(manifest.id)
    }
  })

  it('5. 包定义经节点定义原样下传即可驱动内部原子真执行', async () => {
    try {
      const mod = await packageModule()
      await registerShellPackage(manifest.id, { ...mod, manifest } as any)
      const id = 'canonical::composer::1'
      const def = capabilityToNodeDef(id, getNodeCapability(id)!) as Record<string, any>
      expect(def.subgraph, 'composer HDA 缺子图').toBeTruthy()
      const started: string[] = []
      const res = await executeGraph([
        {
          id: 'c1',
          type: id,
          position: { x: 0, y: 0 },
          data: {
            nodeType: id,
            subgraph: JSON.parse(JSON.stringify(def.subgraph)),
            inputs: JSON.parse(JSON.stringify(def.subgraph.inputs || [])),
            outputs: JSON.parse(JSON.stringify(def.subgraph.outputs || [])),
            widgetValues: {},
          },
        },
      ], [], {
        onNodeStart: (nodeId: string) => started.push(nodeId),
      } as any)
      expect(res.errors, JSON.stringify(res.errors)).toEqual([])
      expect(started, '内部原子未执行').toContain('collect')
      expect(JSON.stringify([...res.results.values()])).toContain('附件')
    } finally {
      unregisterShellPackage(manifest.id)
    }
  })

  it('6. 卸载包后定义随包消失（定义生命周期跟包走）', async () => {
    const mod = await packageModule()
    await registerShellPackage(manifest.id, { ...mod, manifest } as any)
    expect(h6ShellAppearanceOf('canonical::context::1', { h6PresetId: 'fifth' })?.shape).toBe('circle')
    unregisterShellPackage(manifest.id)
    for (const id of CANONICAL_IDS) {
      expect(nodeCodeSpecOf(id), `${id} 卸载后仍残留`).toBeNull()
      expect(h6ShellAppearanceOf(id, {})).toBeNull()
    }
    expect(nodeCapability({ type: 'canonical::composer::1', title: '输入栏', widgets: {} } as any, manifest)).toBeTruthy()
  })
})
