import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { H6_CANONICAL_TYPES, H6_OPALIAS, H6_PRESET_IDS, resolveH6CanonicalType } from './h6-canonical-alias.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { applyH6Preset, nodeCodeSpecOf } from './node-code-spec.ts'

import { registerH6FixtureCodeSpecs } from './h6-test-fixtures.ts'
registerH6FixtureCodeSpecs()

const gate = () => import('./h6-v5-drift-gate.ts' as string)
const upgrade = () => import('./h6-legacy-upgrade.ts' as string)
const REAL_WORKBUDDY_DOC = path.resolve('node-packages/workbuddy-workflow/workflows/workbuddy.json')
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)

function canonicalDefs(): Record<string, any> {
  const defs: Record<string, any> = {}
  for (const id of CANONICAL_IDS) defs[id] = { type: id, codeSpec: nodeCodeSpecOf(id) }
  for (const a of H6_OPALIAS) {
    defs[a.alias] = { type: a.alias, deprecated: `已由 ${a.canonical} 替代`, h6Opalias: a.canonical, h6PresetId: a.presetId }
  }
  return defs
}

function styleDoc(): any {
  return {
    page: 'h6-style',
    nodes: [{
      id: 'n1',
      type: 'canonical::composer::1',
      position: { x: 0, y: 0 },
      data: {
        nodeType: 'canonical::composer::1',
        h6PresetId: 'workbuddy',
        h6UpgradeVersion: 1,
        color: '#ff0000',
        bgColor: '#123456',
        shape: 'squared',
        parmInterface: { entries: { show_attach: { hidden: true } } },
      },
    }],
    edges: [],
  }
}

describe('H6 V5 RED: 防漂移闸门（唯一内核 / 别名 / 预设恒定 / Houdini 样式 / 实例级）', () => {
  it('判据0 基线：4 规范身份 / 24 别名 / 5 预设 / 36 形状真值未漂移', () => {
    expect(CANONICAL_IDS).toHaveLength(4)
    expect(H6_OPALIAS).toHaveLength(24)
    expect(H6_PRESET_IDS).toEqual(['fifth', 'workbuddy', 'deepseek', 'trae', 'evox'])
    expect(Object.keys(NODE_SHAPES)).toHaveLength(36)
    for (const a of H6_OPALIAS) expect(resolveH6CanonicalType(a.alias)?.canonical).toBe(a.canonical)
  })

  it('判据1 正：默认内置审计零问题（唯一内核 + 24 别名全覆盖 + 5 预设恒定 + Houdini 样式）', async () => {
    const { auditH6V5Drift }: any = await gate()
    const res = auditH6V5Drift()
    expect(res.issues).toEqual([])
    expect(res.ok).toBe(true)
    expect(res.checked.canonicals).toBe(4)
    expect(res.checked.aliases).toBe(24)
    expect(res.checked.presets).toBe(5)
    expect(res.checked.shapes).toBeGreaterThan(0)
  }, 20000)

  it('判据1 负：人为注入第 5 份同功能实现 → 精确判红 1 条', async () => {
    const { auditH6V5Drift }: any = await gate()
    const defs = canonicalDefs()
    defs['acme.alt-conversation'] = { type: 'acme.alt-conversation', h6Canonical: 'canonical::conversation::1' }
    const issues = auditH6V5Drift({ defs }).issues as string[]
    expect(issues).toEqual(['fifth-implementation:acme.alt-conversation'])
  })

  it('判据2 正：合规 defs（4 canonical + 24 已标注别名 + 普通业务节点）放行', async () => {
    const { auditH6V5Drift }: any = await gate()
    const defs = canonicalDefs()
    defs['dsh.engine'] = { type: 'dsh.engine', execute: () => ({}) }
    const res = auditH6V5Drift({ defs })
    expect(res.issues).toEqual([])
    expect(res.ok).toBe(true)
  })

  it('判据2 负：别名漏标 deprecated / 错预设 / 半迁移缺别名 def / 同桶第二版本各判红', async () => {
    const { auditH6V5Drift }: any = await gate()
    const noDeprecated = canonicalDefs()
    delete noDeprecated[H6_OPALIAS[0].alias].deprecated
    expect(auditH6V5Drift({ defs: noDeprecated }).issues).toEqual([`alias-not-deprecated:${H6_OPALIAS[0].alias}`])

    const wrongPreset = canonicalDefs()
    wrongPreset[H6_OPALIAS[0].alias].h6PresetId = 'evox'
    expect(auditH6V5Drift({ defs: wrongPreset }).issues).toEqual([`alias-preset-drift:${H6_OPALIAS[0].alias}`])

    const partial = canonicalDefs()
    delete partial[H6_OPALIAS[3].alias]
    expect(auditH6V5Drift({ defs: partial }).issues).toEqual([`missing-alias-def:${H6_OPALIAS[3].alias}`])

    const extraVersion = canonicalDefs()
    extraVersion['canonical::conversation::2'] = { type: 'canonical::conversation::2' }
    expect(auditH6V5Drift({ defs: extraVersion }).issues).toEqual(['extra-canonical-version:canonical::conversation::2'])

    const badSpec = canonicalDefs()
    badSpec['canonical::composer::1'].codeSpec = JSON.parse(JSON.stringify(nodeCodeSpecOf('canonical::composer::1')))
    badSpec['canonical::composer::1'].codeSpec.graph.nodes.pop()
    expect(auditH6V5Drift({ defs: badSpec }).issues.some((i: string) => i.startsWith('canonical-kernel-drift:'))).toBe(true)
  })

  it('判据3 正：5 预设 × 4 HDA 切时原子数/边数/签名恒定', async () => {
    const { h6V5KernelSignature }: any = await gate()
    for (const id of CANONICAL_IDS) {
      const base = nodeCodeSpecOf(id)!
      const sig = h6V5KernelSignature(base)
      for (const preset of H6_PRESET_IDS) {
        expect(h6V5KernelSignature(applyH6Preset(base, preset))).toBe(sig)
      }
    }
  })

  it('判据3 负：预设改内核节点数或边数 → 各判红 1 条', async () => {
    const { auditH6V5Drift }: any = await gate()
    const extraNode = JSON.parse(JSON.stringify(nodeCodeSpecOf('canonical::composer::1')))
    extraNode.presets.workbuddy.graph = { nodes: [] }
    expect(auditH6V5Drift({ specs: { ...Object.fromEntries(CANONICAL_IDS.map((id) => [id, nodeCodeSpecOf(id)])), 'canonical::composer::1': extraNode } }).issues)
      .toEqual(['preset-kernel-drift:canonical::composer::1@workbuddy'])
    const extraLink = JSON.parse(JSON.stringify(nodeCodeSpecOf('canonical::conversation::1')))
    extraLink.graph.links.push({ source: 'in', target: 'out' })
    expect(auditH6V5Drift({ specs: { ...Object.fromEntries(CANONICAL_IDS.map((id) => [id, nodeCodeSpecOf(id)])), 'canonical::conversation::1': extraLink } }).issues)
      .toContain('preset-kernel-drift:canonical::conversation::1@fifth')
  })

  it('判据4 正：Houdini 样式契约（形状白名单、Top/Bottom 锚点、皮带无贝塞尔、零私有色值/px/class/HTML）', async () => {
    const { auditH6V5Drift, h6V5StyleViolations }: any = await gate()
    expect(h6V5StyleViolations({ style: { color: 'var(--an-primary)' }, label: '输入栏' })).toEqual([])
    expect(auditH6V5Drift({ docs: [styleDoc()] }).issues).toEqual([])
  })

  it('判据4 负：私有色值 / px / class / HTML / 表外形状 / 贝塞尔 / 端口方向反转各判红', async () => {
    const { auditH6V5Drift, h6V5StyleViolations }: any = await gate()
    expect(h6V5StyleViolations({ h6Style: { color: '#ff00aa' } })).toEqual(['private-color:#ff00aa'])
    expect(h6V5StyleViolations({ h6Style: { width: '12px' } })).toEqual(['px-unit:12px'])
    expect(h6V5StyleViolations({ h6Style: { className: 'my-node' } })).toEqual(['class-override:className'])
    expect(h6V5StyleViolations({ h6Style: { label: '<b>hi</b>' } })).toEqual(['html-markup:<b>'])

    const badShape = JSON.parse(JSON.stringify(nodeCodeSpecOf('canonical::composer::1')))
    badShape.shell.shape = 'octagon'
    expect(auditH6V5Drift({ specs: { ...Object.fromEntries(CANONICAL_IDS.map((id) => [id, nodeCodeSpecOf(id)])), 'canonical::composer::1': badShape } }).issues)
      .toContain('unknown-shape:octagon')

    const bezier = auditH6V5Drift({ pathSamples: [{ d: 'M0,0C10,10 20,20 30,30' }] })
    expect(bezier.issues).toEqual(['bezier-path:M0,0C10,10 20,20 30,30'])

    const flippedShapes = JSON.parse(JSON.stringify(NODE_SHAPES))
    flippedShapes.squared.inputs = [[0.5, 0.385, 90]]
    flippedShapes.squared.outputs = [[0.5, -0.085, -90]]
    const flipped = auditH6V5Drift({ shapes: flippedShapes })
    expect(flipped.issues).toContain('port-direction:squared')
  })

  it('判据5 正：V4 保留外观（color/bgColor/shape/parmInterface hidden）不误伤', async () => {
    const { auditH6V5Drift }: any = await gate()
    expect(auditH6V5Drift({ docs: [styleDoc()] }).issues).toEqual([])
    const real = JSON.parse(fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8'))
    const { upgradeH6LegacyDoc }: any = await upgrade()
    const upgraded = upgradeH6LegacyDoc(real)
    expect(auditH6V5Drift({ docs: [upgraded.doc] }).issues).toEqual([])
  })

  it('判据5 负：实例级越权 order/label/folder 与新样式覆盖各判红', async () => {
    const { auditH6V5Drift }: any = await gate()
    const badOrder = structuredClone(styleDoc())
    badOrder.nodes[0].data.parmInterface = { order: ['show_attach'] }
    expect(auditH6V5Drift({ docs: [badOrder] }).issues).toEqual(['instance-parm-override:n1:order'])

    const badLabel = structuredClone(styleDoc())
    badLabel.nodes[0].data.parmInterface = { entries: { show_attach: { label: '改名' } } }
    expect(auditH6V5Drift({ docs: [badLabel] }).issues).toEqual(['instance-parm-override:n1:entries.show_attach.label'])

    const badStyle = structuredClone(styleDoc())
    badStyle.nodes[0].data.h6Style = { color: '#abc123', width: '20px', className: 'x', html: '<i>y</i>' }
    const issues = auditH6V5Drift({ docs: [badStyle] }).issues as string[]
    expect(issues).toEqual([
      'doc-style:n1:private-color:#abc123',
      'doc-style:n1:px-unit:20px',
      'doc-style:n1:class-override:className',
      'doc-style:n1:html-markup:<i>',
    ])
  })

  it('判据6：门禁登记 —— scripts/aziya-gates.mjs 必挂 h6-v5-drift-gate 判据套件', () => {
    const gates = fs.readFileSync(path.resolve('scripts/aziya-gates.mjs'), 'utf-8')
    expect(gates).toContain("'h6-v5-drift-gate'")
  })
})
