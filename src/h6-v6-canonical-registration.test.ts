// @vitest-environment node
// H6 V6：4 个规范身份正式登记 + 外观预设接缝（先立 RED 断言）
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseAssetRef } from './shell-asset-version.ts'
import { checkPackageContract } from './shell-package-contract.ts'
import { H6_CANONICAL_TYPES, H6_OPALIAS, H6_PRESET_IDS, applyH6AliasDeprecation, resolveH6CanonicalType } from './h6-canonical-alias.ts'
import { applyH6Preset, h6TristateParmsOf, nodeCodeSpecOf } from './node-code-spec.ts'
import { auditH6V5Drift, h6V5KernelSignature } from './h6-v5-drift-gate.ts'
import { upgradeH6LegacyDoc } from './h6-legacy-upgrade.ts'
import { executeGraph } from './core-execution-engine.ts'

import { registerH6FixtureCodeSpecs } from './h6-test-fixtures.ts'
import { hasLocalSampleNode } from './test-env-fixtures.ts'
registerH6FixtureCodeSpecs()

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const APPEARANCE_PATH = './h6-preset-appearance.ts'
const appearanceModule = async (): Promise<any> => import(APPEARANCE_PATH)
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)

function aliasDefs(): Record<string, any> {
  const defs: Record<string, any> = {}
  for (const a of H6_OPALIAS) {
    defs[a.alias] = { type: a.alias, title: a.alias, widgets: {}, inputs: {}, outputs: {} }
  }
  return defs
}

function canonicalDefs(): Record<string, any> {
  const defs = aliasDefs()
  for (const id of CANONICAL_IDS) {
    const spec = nodeCodeSpecOf(id)!
    defs[id] = {
      type: id,
      title: spec.shell.label,
      category: '规范',
      parmInterface: spec.shell.parmInterface,
      widgets: {},
      inputs: { IN: { type: 'STRING', label: '输入', required: false } },
      outputs: { OUT: { type: 'STRING', label: '输出' } },
    }
  }
  applyH6AliasDeprecation(defs)
  return defs
}

describe('H6 V6 规范身份登记', () => {
  it('1. 三段规范长名放行，非法三段仍判红', () => {
    const ok = parseAssetRef('canonical::conversation::1')
    expect(ok).toEqual({ base: 'canonical::conversation', version: '1', raw: 'canonical::conversation::1' })
    for (const id of CANONICAL_IDS) expect(parseAssetRef(id)).not.toBeNull()
    for (const bad of ['canonical::conversation::v1', 'canonical::unknown::1', 'canonical::conversation::1::2', 'my.hello::1::2']) {
      expect(parseAssetRef(bad), bad).toBeNull()
    }
  })

  it('2. R15 契约对 4 长名放行、非法规范名判红', () => {
    // 本机样包在场时照旧用它；干净检出改用仓内同构模板包（契约副本逐字同源），断言不弱化
    const base = hasLocalSampleNode()
      ? path.join(ROOT, 'node-packages', 'example-node')
      : path.join(ROOT, 'node-packages', '_template', 'my-node')
    const manifest = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'))
    const wf = JSON.parse(fs.readFileSync(path.join(base, 'workflows', 'my-hello.json'), 'utf8'))
    const tmp = path.join(__dirname, '.tmp-v6-r15', `${Date.now()}`)
    fs.mkdirSync(path.join(tmp, 'workflows'), { recursive: true })
    try {
      fs.copyFileSync(path.join(base, 'PACKAGE-CONTRACT.md'), path.join(tmp, 'PACKAGE-CONTRACT.md'))
      fs.copyFileSync(path.join(base, 'index.mjs'), path.join(tmp, 'index.mjs'))
      fs.copyFileSync(path.join(base, 'server.mjs'), path.join(tmp, 'server.mjs'))
      const check = (types: string[], nodeTypes: string[]) => {
        fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ ...manifest, id: 'v6-r15-check', types, workflows: ['workflows/w.json'] }))
        fs.writeFileSync(path.join(tmp, 'workflows', 'w.json'), JSON.stringify({ ...wf, page: 'v6-r15-check', nodes: nodeTypes.map((t, i) => ({ ...wf.nodes[0], id: `n${i}`, type: t, data: { nodeType: t } })) }))
        return checkPackageContract(tmp)
      }
      const good = check(CANONICAL_IDS, CANONICAL_IDS)
      expect(good.errors.join('; ')).not.toContain('R15')
      const bad = check(['canonical::conversation::v1'], ['canonical::conversation::v1'])
      expect(bad.errors.join('; ')).toContain('R15')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('3. 本地 4 型规范包过契约闸，types 恰 4 长名', () => {
    expect(fs.existsSync(path.join(PKG_DIR, 'package.json'))).toBe(true)
    const r = checkPackageContract(PKG_DIR)
    expect(r.errors.join('; '), r.errors.join('; ')).toBe('')
    expect(r.ok).toBe(true)
    for (const id of CANONICAL_IDS) expect(r.types, `manifest.types 缺 ${id}`).toContain(id)
    expect(r.types.every((t: string) => (CANONICAL_IDS as string[]).includes(t) || t.startsWith('core.'))).toBe(true)
    expect(r.workflows.length).toBeGreaterThanOrEqual(1)
  })

  it('4. 规范包只声明外观与接口，不自带执行器与私有样式', async () => {
    const src = fs.readFileSync(path.join(PKG_DIR, 'index.mjs'), 'utf8')
    expect(src).not.toMatch(/\bexecute\s*[:(]/)
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b\d+px\b|rgba?\(/)
    const mod = await import(pathToFileURL(path.join(PKG_DIR, 'index.mjs')).href)
    const defs: Record<string, any> = {}
    mod.register({ registerNode: (d: any) => { defs[d.type] = d }, log: { info: () => {} } })
    expect(Object.keys(defs).filter((k) => k.startsWith('canonical::')).sort()).toEqual(CANONICAL_IDS.slice().sort())
    for (const id of CANONICAL_IDS) {
      expect(defs[id].execute).toBeUndefined()
      if (defs[id].subgraph) {
        expect(defs[id].codeSpec, `${id} HDA 不应再带旧 codeSpec`).toBeUndefined()
        continue
      }
      expect(defs[id].parmInterface).toEqual(nodeCodeSpecOf(id)!.shell.parmInterface)
    }
  })

  it('5. 4 型登记 + 24 旧别名标注不丢，V5 防漂移审计 0 问题', () => {
    const defs = canonicalDefs()
    for (const a of H6_OPALIAS) {
      expect(defs[a.alias].deprecated).toBeTruthy()
      expect(defs[a.alias].h6Opalias).toBe(a.canonical)
      expect(defs[a.alias].h6PresetId).toBe(a.presetId)
    }
    const audit = auditH6V5Drift({ defs })
    expect(audit.issues, audit.issues.join('; ')).toEqual([])
    expect(audit.checked.defs).toBe(28)
  })

  it('6. 外观预设接缝：4 型 × 5 预设与唯一真源一致，老图 shape 优先保留', async () => {
    const mod = await appearanceModule()
    for (const id of CANONICAL_IDS) {
      for (const preset of H6_PRESET_IDS) {
        const expected = applyH6Preset(nodeCodeSpecOf(id)!, preset).shell
        const got = mod.h6ShellAppearanceOf(id, { h6PresetId: preset })
        expect(got.shape, `${id}@${preset}`).toBe(expected.shape)
        expect(got.label, `${id}@${preset}`).toBe(expected.label)
        expect(got.presetId, `${id}@${preset}`).toBe(preset)
        expect(mod.h6ShellAppearanceOf(id, { h6PresetId: preset, shape: 'diamond' }).shape).toBe('diamond')
      }
      expect(mod.h6ShellAppearanceOf(id, {}).presetId).toBe('fifth')
    }
  })

  it('7. 外观预设接缝：三态参数树同源，实例隐藏覆盖仍生效', async () => {
    const mod = await appearanceModule()
    const id = CANONICAL_IDS[0]
    const spec = nodeCodeSpecOf(id)!
    const parms = (spec.shell.parmInterface?.order || []).map((k) => ({ key: String(k), label: String(k), type: 'text' })) as any
    const expected = h6TristateParmsOf(spec, 'workbuddy', parms)
    expect(mod.h6PresetParmsOf(id, { h6PresetId: 'workbuddy' }, parms)).toEqual(expected)
    const hidden = mod.h6PresetParmsOf(id, { h6PresetId: 'workbuddy', parmInterface: { entries: { title: { hidden: true } } } }, parms)
    expect(hidden.map((p: any) => p.key)).not.toContain('title')
  })

  it('8. 升级真图登记后审计 0 问题、外观逐节点可取且不走样', async () => {
    const realPath = 'C:/Users/Soara/AppData/Local/Programs/Aziya/node-packages/chat-workflow/workflows/chat.json'
    if (!fs.existsSync(realPath)) return
    const raw = JSON.parse(fs.readFileSync(realPath, 'utf8'))
    const { doc } = upgradeH6LegacyDoc(raw) as any
    const audit = auditH6V5Drift({ defs: canonicalDefs(), docs: [doc] })
    expect(audit.issues, audit.issues.join('; ')).toEqual([])
    const mod = await appearanceModule()
    const upgraded = doc.nodes.filter((n: any) => resolveH6CanonicalType(n.type)?.canonical)
    expect(upgraded.length).toBeGreaterThan(0)
    for (const n of upgraded) {
      const r = resolveH6CanonicalType(n.type)!
      const appearance = mod.h6ShellAppearanceOf(r.canonical, n.data)
      expect(appearance.presetId).toBe(n.data.h6PresetId)
      if (n.data.shape) expect(appearance.shape).toBe(n.data.shape)
      const spec = nodeCodeSpecOf(r.canonical)!
      expect(h6V5KernelSignature(applyH6Preset(spec, appearance.presetId))).toBe(h6V5KernelSignature(spec))
    }
  })

  it('9. 登记后老图真 cook 输出逐例一致', async () => {
    const before = [
      { id: 'a', type: 'wb.input-box', position: { x: 0, y: 0 }, data: { nodeType: 'wb.input-box', widgetValues: { text: 'hi' } } },
      { id: 'b', type: 'wb.conversation-content', position: { x: 0, y: 0 }, data: { nodeType: 'wb.conversation-content', widgetValues: { title: 'T' } } },
    ]
    const edges = [{ id: 'e1', source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' }]
    const executors: Record<string, any> = {
      'wb.input-box': async (inputs: any) => ({ OUT: `in:${inputs?.IN ?? ''}` }),
      'wb.conversation-content': async (inputs: any) => ({ OUT: `conv:${inputs?.IN ?? ''}` }),
    }
    const run = (nodes: any[]) => executeGraph(nodes, edges, {
      executors,
      getNodeDef: (t: string) => (executors[t] ? { type: t } : null),
      resolveExecutorOverride: undefined,
    } as any)
    const oldRes = await run(before)
    const { doc } = upgradeH6LegacyDoc({ nodes: before, edges }) as any
    const newRes = await run(doc.nodes)
    expect(oldRes.errors).toEqual([])
    expect(newRes.errors).toEqual([])
    expect([...newRes.results.entries()]).toEqual([...oldRes.results.entries()])
  })

  it('10. 新建规范节点默认 fifth 预设，切换预设不改内核', async () => {
    const mod = await appearanceModule()
    for (const id of CANONICAL_IDS) {
      const base = mod.h6ShellAppearanceOf(id, {})
      const switched = mod.h6ShellAppearanceOf(id, { h6PresetId: 'trae' })
      expect(base.presetId).toBe('fifth')
      expect(switched.presetId).toBe('trae')
      expect(h6V5KernelSignature(applyH6Preset(nodeCodeSpecOf(id)!, 'fifth'))).toBe(h6V5KernelSignature(applyH6Preset(nodeCodeSpecOf(id)!, 'trae')))
    }
  })
})
