import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { executeGraph } from './core-execution-engine.ts'
import { H6_OPALIAS, H6_CANONICAL_TYPES, H6_PRESET_IDS, H6_EXCLUDED_TYPES, resolveH6CanonicalType } from './h6-canonical-alias.ts'
import { applyH6Preset, nodeCodeSpecOf } from './node-code-spec.ts'

import { registerH6FixtureCodeSpecs } from './h6-test-fixtures.ts'
registerH6FixtureCodeSpecs()

const mod = () => import('./h6-legacy-upgrade.ts' as string)
const REAL_WORKBUDDY_DOC = path.resolve('node-packages/workbuddy-workflow/workflows/workbuddy.json')
const APPEARANCE_KEYS = ['color', 'bgColor', 'backgroundColor', 'iconColor', 'shape', 'parmInterface', 'width', 'height', 'sized', 'preMaxRect', 'title', 'widgetValues']
const LAYOUT_KEYS = ['appLayout', 'uiState', 'groups', 'comments', 'stashed', 'layoutRev', 'version', 'savedAt', 'page', 'name', 'notes']

function syntheticLegacyDoc(): any {
  const nodes = H6_OPALIAS.map((a, i) => ({
    id: `n_${i}`,
    type: a.alias,
    position: { x: 100 + i * 20, y: 50 + i * 10 },
    data: {
      nodeType: a.alias,
      title: `${a.family} 节点 ${i}`,
      color: i % 2 ? '#ff0000' : '#00ff00',
      bgColor: '#123456',
      shape: 'tabbed_left',
      parmInterface: { order: ['title'], entries: { title: { folder: '基础' } } },
      width: 300 + i,
      height: 220 + i,
      sized: true,
      preMaxRect: { x: 1, y: 2, w: 3, h: 4 },
      widgetValues: { title: `w${i}`, placeholder: `p${i}` },
    },
  }))
  for (const t of H6_EXCLUDED_TYPES.slice(0, 3)) {
    nodes.push({ id: `ex_${t}`, type: t, position: { x: 0, y: 0 }, data: { nodeType: t, widgetValues: { k: t } } } as any)
  }
  const edges = nodes.slice(0, -1).map((n, i) => ({
    id: `e_${i}`, source: n.id, target: nodes[i + 1].id,
    sourceHandle: 'type:OUT:JSON', targetHandle: 'type:IN:JSON',
  }))
  return { page: 'legacy-all', name: '24 别名老图', version: 3, appLayout: { left: 280 }, uiState: { mode: 'app' }, groups: [{ id: 'g1' }], comments: [{ id: 'c1' }], stashed: [], nodes, edges }
}

describe('H6 V4 RED: 老图幂等升级写回 + 外观保留', () => {
  it('判据1：真实老工作流 4 节点升级为规范身份，零丢节点/边，预设与位置全等', async () => {
    const { upgradeH6LegacyDoc, auditH6Upgrade }: any = await mod()
    const before = JSON.parse(fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8'))
    const { doc, report } = upgradeH6LegacyDoc(before)
    expect(report.upgradedNodes).toBe(4)
    expect(doc.nodes.length).toBe(before.nodes.length)
    expect(doc.edges).toEqual(before.edges)
    for (const n of doc.nodes) {
      const r = resolveH6CanonicalType(before.nodes.find((x: any) => x.id === n.id).type)
      expect(n.type).toBe(r!.canonical)
      expect(n.data.nodeType).toBe(r!.canonical)
      expect(n.data.h6PresetId).toBe(r!.presetId)
      expect(n.position).toEqual(before.nodes.find((x: any) => x.id === n.id).position)
    }
    expect(auditH6Upgrade(before, doc).ok).toBe(true)
  })

  it('判据2：24 别名全覆盖 + 5 预设正确 + 排除类型原样不动', async () => {
    const { upgradeH6LegacyDoc, auditH6Upgrade }: any = await mod()
    const before = syntheticLegacyDoc()
    const { doc, report } = upgradeH6LegacyDoc(before)
    expect(report.upgradedNodes).toBe(24)
    expect(report.untouchedNodes).toBe(3)
    for (const [i, a] of H6_OPALIAS.entries()) {
      const n = doc.nodes[i]
      expect(n.type).toBe(a.canonical)
      expect(n.data.nodeType).toBe(a.canonical)
      expect(n.data.h6LegacyAlias).toBe(a.alias)
      expect(n.data.h6PresetId).toBe(a.presetId)
      expect(H6_PRESET_IDS).toContain(n.data.h6PresetId)
    }
    for (const t of H6_EXCLUDED_TYPES.slice(0, 3)) {
      const n = doc.nodes.find((x: any) => x.id === `ex_${t}`)
      expect(n).toEqual(before.nodes.find((x: any) => x.id === `ex_${t}`))
    }
    expect(auditH6Upgrade(before, doc).ok).toBe(true)
  })

  it('判据3：外观字段逐字段深等（含 color/bgColor/shape/parmInterface/尺寸/控件值）', async () => {
    const { upgradeH6LegacyDoc, H6_APPEARANCE_DATA_KEYS }: any = await mod()
    const before = syntheticLegacyDoc()
    const { doc } = upgradeH6LegacyDoc(before)
    expect(H6_APPEARANCE_DATA_KEYS).toEqual(expect.arrayContaining(APPEARANCE_KEYS))
    for (const [i, n] of doc.nodes.entries()) {
      for (const k of APPEARANCE_KEYS) expect(n.data[k], `node ${i} key ${k}`).toEqual(before.nodes[i].data[k])
    }
  })

  it('判据4：幂等 —— 连续两次升级逐字节一致，二次报告 upgradedNodes=0', async () => {
    const { upgradeH6LegacyDoc }: any = await mod()
    const before = JSON.parse(fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8'))
    const first = upgradeH6LegacyDoc(before)
    const second = upgradeH6LegacyDoc(first.doc)
    expect(JSON.stringify(second.doc)).toBe(JSON.stringify(first.doc))
    expect(second.report.upgradedNodes).toBe(0)
    const synth = syntheticLegacyDoc()
    const s1 = upgradeH6LegacyDoc(synth)
    const s2 = upgradeH6LegacyDoc(s1.doc)
    expect(JSON.stringify(s2.doc)).toBe(JSON.stringify(s1.doc))
  })

  it('判据5：真实写回 —— dry-run 不改盘，apply 后读回一致且连续两次写回逐字节一致', async () => {
    const { upgradeH6LegacyWorkflowFile, upgradeH6LegacyWorkflowsDir }: any = await mod()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-v4-'))
    try {
      const file = path.join(dir, 'workbuddy.json')
      const raw = fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8')
      fs.writeFileSync(file, raw, 'utf-8')
      const dry = upgradeH6LegacyWorkflowFile(file, false)
      expect(dry.changed).toBe(true)
      expect(fs.readFileSync(file, 'utf-8')).toBe(raw)
      const first = upgradeH6LegacyWorkflowFile(file, true)
      expect(first.changed).toBe(true)
      const written1 = fs.readFileSync(file, 'utf-8')
      const second = upgradeH6LegacyWorkflowFile(file, true)
      expect(second.changed).toBe(false)
      expect(fs.readFileSync(file, 'utf-8')).toBe(written1)
      const dirRun = upgradeH6LegacyWorkflowsDir(dir, true)
      expect(dirRun.scanned).toBe(1)
      expect(dirRun.changed).toBe(0)
      expect(fs.readFileSync(file, 'utf-8')).toBe(written1)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('判据6：1:1 布局对账 —— 顶层布局字段与节点位置全等，差异 = 0', async () => {
    const { upgradeH6LegacyDoc }: any = await mod()
    const before = syntheticLegacyDoc()
    const { doc } = upgradeH6LegacyDoc(before)
    for (const k of LAYOUT_KEYS) expect(doc[k], `layout ${k}`).toEqual(before[k])
    for (const [i, n] of doc.nodes.entries()) expect(n.position).toEqual(before.nodes[i].position)
    expect(Object.keys(doc).sort()).toEqual(Object.keys(before).sort())
  })

  it('判据7 负：外观改写 / 丢边 / 预设错配 / 残留 alias 各判红', async () => {
    const { upgradeH6LegacyDoc, auditH6Upgrade }: any = await mod()
    const before = syntheticLegacyDoc()
    const { doc } = upgradeH6LegacyDoc(before)
    const badColor = JSON.parse(JSON.stringify(doc)); badColor.nodes[0].data.color = '#000000'
    const badEdge = JSON.parse(JSON.stringify(doc)); badEdge.edges.pop()
    const badPreset = JSON.parse(JSON.stringify(doc)); badPreset.nodes[0].data.h6PresetId = 'unknown-preset'
    const badAlias = JSON.parse(JSON.stringify(doc)); badAlias.nodes[0].type = H6_OPALIAS[0].alias
    expect(auditH6Upgrade(before, badColor).ok).toBe(false)
    expect(auditH6Upgrade(before, badEdge).ok).toBe(false)
    expect(auditH6Upgrade(before, badPreset).ok).toBe(false)
    expect(auditH6Upgrade(before, badAlias).ok).toBe(false)
  })

  it('判据8：升级后执行兼容 —— 真 cook 结果与升级前逐字段相等，errors=0', async () => {
    const { upgradeH6LegacyDoc, h6ExecutionTypeOf }: any = await mod()
    const before = {
      page: 'cook', nodes: [
        { id: 'a', type: 'wb.input-box', position: { x: 0, y: 0 }, data: { nodeType: 'wb.input-box', widgetValues: { text: 'hi' } } },
        { id: 'b', type: 'wb.conversation-content', position: { x: 200, y: 0 }, data: { nodeType: 'wb.conversation-content', widgetValues: {} } },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', sourceHandle: 'type:MESSAGE:STRING', targetHandle: 'type:MESSAGE:STRING' }],
    }
    const { doc } = upgradeH6LegacyDoc(before)
    const executors: Record<string, any> = {
      'wb.input-box': (inputs: any, widgets: any) => ({ MESSAGE: `${widgets.text || ''}:${inputs.IN || ''}` }),
      'wb.conversation-content': (inputs: any) => ({ OUT: `render(${inputs.MESSAGE || ''})` }),
    }
    const run = (nodes: any[]) => executeGraph(nodes, before.edges, {
      executors,
      getNodeDef: (t: string) => (executors[t] ? { type: t } : null),
    } as any)
    const oldRes = await run(before.nodes)
    const newRes = await run(doc.nodes)
    expect(oldRes.errors).toEqual([])
    expect(newRes.errors).toEqual([])
    expect([...newRes.results.entries()]).toEqual([...oldRes.results.entries()])
    expect(h6ExecutionTypeOf(doc.nodes[0])).toBe('wb.input-box')
    expect(h6ExecutionTypeOf(before.nodes[0])).toBe('wb.input-box')
  })

  it('判据9：升级预设 id 与 NodeCodeSpec 外壳预设接缝一致，内核恒定', async () => {
    const { upgradeH6LegacyDoc }: any = await mod()
    const { doc } = upgradeH6LegacyDoc(JSON.parse(fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8')))
    for (const n of doc.nodes) {
      const spec = nodeCodeSpecOf(n.data.h6Canonical)
      expect(spec).toBeTruthy()
      expect(H6_CANONICAL_TYPES.map((c) => c.id)).toContain(n.data.h6Canonical)
      const a = applyH6Preset(spec!, n.data.h6PresetId)
      const b = applyH6Preset(spec!, 'fifth')
      expect(a.graph).toBe(b.graph)
      expect(a.internalName).toBe(b.internalName)
    }
  })
})
