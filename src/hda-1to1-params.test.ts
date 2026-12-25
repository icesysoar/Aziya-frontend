// @vitest-environment node
// hda-1to1-params.test.ts — HDA 1:1 参数接口拆轴与元数据（SPEC §4.3）
import { describe, expect, it } from 'vitest'
import {
  createStandaloneParam, promoteWidgetToDefinition, readPromotedParams, writePromotedParams,
} from './node-promote.ts'
import { buildShellRows, buildInterfaceView, applyInterfaceConnect, applyInterfaceDisconnect } from './node-subgraph-interface.ts'
import { canonicalBlueprintDef, definitionFromContainer } from './node-blueprint-ref.ts'
import { contentSnapshotOfDef, withBlueprintHdaMeta, initialBlueprintHdaMeta } from './blueprint-hda.ts'

const specOf = (type: unknown, key: string): any => {
  if (type === 'demo.city' && key === 'city') return [['北京', '上海'], { widget_type: 'select', label: '城市' }]
  if (type === 'demo.city' && key === 'mode') return ['auto', { widget_type: 'text', label: '模式' }]
  return null
}

function baseDef(): Record<string, any> {
  return {
    id: 'bp_params', name: '参数流程', display_name: '参数流程', category: '用户', version: 1,
    inputs: [{ id: 'data_in', name: '数据', label: '数据', type: 'STRING', from: { nodeId: 'n_city', handle: 'in' } }],
    outputs: [],
    nodes: [{
      id: 'n_city', type: 'demo.city',
      data: { label: '城市节点', widgetValues: { city: '北京', mode: 'auto' } },
    }],
    links: [],
  }
}

describe('HDA 1:1 · 参数接口元数据与拆轴', () => {
  it('paramInterface 经定义形状判据/快照/容器定义往返不丢（白名单收下新字段）', () => {
    let def: Record<string, any> = baseDef()
    def = promoteWidgetToDefinition(def, {
      nodeId: 'n_city', widgetKey: 'city', name: '城市', type: 'select', defaultValue: '北京', order: 0,
    }).def
    // 手工补元数据（对应类型属性 Parameters 页字段）
    const written = writePromotedParams(def, readPromotedParams(def).map((p) => ({
      ...p, group: '位置', help: '要清理的城市', disabledWhen: 'mode == "off"', hiddenWhen: 'hidden == true',
    })))
    const wrapped = withBlueprintHdaMeta(written as Record<string, unknown>, initialBlueprintHdaMeta('user', '1.0.0'))
    const canonical = canonicalBlueprintDef(JSON.parse(JSON.stringify(wrapped)))!
    expect(Array.isArray(canonical.paramInterface)).toBe(true)
    expect((canonical.paramInterface as unknown[]).length).toBe(1)
    const meta = readPromotedParams(canonical)[0]
    expect(meta).toMatchObject({
      id: 'city', name: '城市', group: '位置', help: '要清理的城市',
      disabledWhen: 'mode == "off"', hiddenWhen: 'hidden == true',
      promotedFrom: { nodeId: 'n_city', widgetKey: 'city' },
    })
    // 快照也保留参数接口（升级/历史版本比较要用）
    const snap = contentSnapshotOfDef(canonical) as Record<string, unknown>
    expect(Array.isArray(snap.paramInterface)).toBe(true)
    expect((snap.paramInterface as unknown[]).length).toBe(1)
    // 容器节点 → 定义也保留
    const fromContainer = definitionFromContainer({ data: { blueprintId: 'bp_params', blueprintName: '参数流程', subgraph: canonical } }, 'bp_params')!
    expect((fromContainer.paramInterface as unknown[]).length).toBe(1)
  })

  it('参数接口驱动控件行并消费元数据（label/group/hint/disablewhen/hiddenwhen），且不占端口', () => {
    let def: Record<string, any> = baseDef()
    def = promoteWidgetToDefinition(def, {
      nodeId: 'n_city', widgetKey: 'city', name: '城市', type: 'select', defaultValue: '北京', order: 0,
    }).def
    def = writePromotedParams(def, readPromotedParams(def).map((p) => ({
      ...p, group: '位置', help: '要清理的城市', disabledWhen: 'mode == "off"',
    })))
    const rows = buildShellRows(def, { specOf })
    const paramRow = rows.find((r) => r.portId === 'city')!
    expect(paramRow).toBeTruthy()
    expect(paramRow).toMatchObject({
      dir: 'in', label: '城市', paramKey: 'city', group: '位置',
      help: '要清理的城市', disabledWhen: 'mode == "off"',
      importedFrom: { nodeId: 'n_city', widgetKey: 'city' },
    })
    const specMeta = (paramRow.widget!.spec as any)[1]
    expect(specMeta).toMatchObject({
      label: '城市', group: '位置', hint: '要清理的城市', disablewhen: 'mode == "off"',
    })
    // 拆轴：参数不出现在端口表（边界块）里；同定义的普通连线输入口还在
    const view = buildInterfaceView(def, { getHandleIds: () => new Set() })
    const inPorts = view.ports.filter((p) => p.dir === 'in')
    expect(inPorts.map((p) => p.id)).toEqual(['data_in'])
    expect(inPorts.some((p) => p.id === 'city')).toBe(false)
  })

  it('新建参数（不绑定内部节点）：写入 paramInterface、按 order 排、可读回并渲染出行', () => {
    const r0 = createStandaloneParam(baseDef(), { key: 'threshold', label: '阈值', type: 'number', defaultValue: 3, order: 2 })
    expect(r0.added).toBe(true)
    const r1 = createStandaloneParam(r0.def, { key: 'note', label: '说明', type: 'text', defaultValue: '', order: 1, help: '输出备注' })
    expect(r1.added).toBe(true)
    const params = readPromotedParams(r1.def)
    expect(params.map((p) => p.id)).toEqual(['note', 'threshold'])
    expect(params[1]).toMatchObject({
      id: 'threshold', name: '阈值', type: 'number', defaultValue: 3, source: 'new',
      promotedFrom: { nodeId: '', widgetKey: '' },
    })
    expect(params[0]).toMatchObject({ id: 'note', name: '说明', help: '输出备注', source: 'new' })
    // 重复 key 不重复添加
    expect(createStandaloneParam(r1.def, { key: 'threshold', label: '阈值2' }).added).toBe(false)
    const rows = buildShellRows(r1.def, { specOf })
    expect(rows.map((r) => r.portId)).toEqual(['note', 'threshold'])
    expect(rows[1].paramKey).toBe('threshold')
    expect(rows[1].widget?.nodeId).toBe('')
    // 不占端口
    expect((r1.def.inputs as any[]).map((p) => p.id)).toEqual(['data_in'])
  })

  it('旧形态迁移：input 上 promotedFrom 读出参数；写回迁出端口但保留普通数据口与节点/连线', () => {
    const oldDef: Record<string, any> = {
      id: 'bp_old', name: '旧流程', display_name: '旧流程', category: '用户', version: 2,
      inputs: [
        { id: 'data_in', name: '数据', type: 'STRING', from: { nodeId: 'n_city', handle: 'in' } },
        { id: 'city_port', label: '城市', type: 'STRING', promotedFrom: { nodeId: 'n_city', widgetKey: 'city' } },
      ],
      outputs: [],
      nodes: baseDef().nodes,
      links: [{ id: 'l1', source: 'n_city', target: 'n_city' }],
    }
    const migrated = readPromotedParams(oldDef)
    expect(migrated).toHaveLength(1)
    expect(migrated[0]).toMatchObject({ id: 'city_port', name: '城市', promotedFrom: { nodeId: 'n_city', widgetKey: 'city' } })
    const written = writePromotedParams(oldDef, migrated)
    expect((written.paramInterface as any[]).length).toBe(1)
    expect((written.inputs as any[]).map((p) => p.id)).toEqual(['data_in'])
    expect((written.inputs as any[])[0].from).toEqual({ nodeId: 'n_city', handle: 'in' })
    expect(written.nodes).toEqual(oldDef.nodes)
    expect(written.links).toEqual(oldDef.links)
    // 迁移后参数行照常渲染（元数据由新形态驱动），普通数据口不被当成参数
    const rows = buildShellRows(written, { specOf })
    const paramRow = rows.find((r) => r.portId === 'city_port')!
    expect(paramRow).toMatchObject({ label: '城市', widget: { nodeId: 'n_city', key: 'city' } })
    const view = buildInterfaceView(written, { getHandleIds: () => new Set() })
    expect(view.ports.filter((p) => p.dir === 'in').map((p) => p.id)).toEqual(['data_in'])
  })

  it('边界块连线到控件 = 提升为参数接口并从输入口拆除；断开参数 = 从 paramInterface 撤销', () => {
    const def: Record<string, any> = baseDef()
    const r = applyInterfaceConnect(def, {
      source: '__sg_input__', sourceHandle: 'sg-out:data_in', target: 'n_city', targetHandle: 'widget:city',
    }, {
      widgetOf: (t: unknown, k: string) => t === 'demo.city' && k === 'city',
      socketOf: () => true,
    })
    expect(r.changed).toBe(true)
    expect((def.inputs as any[]).some((p) => p.id === 'data_in')).toBe(false)
    expect(readPromotedParams(def)).toHaveLength(1)
    expect(readPromotedParams(def)[0].promotedFrom).toEqual({ nodeId: 'n_city', widgetKey: 'city' })
    // 断掉这个参数的边界连线：paramInterface 撤销
    const paramId = readPromotedParams(def)[0].id
    const d = applyInterfaceDisconnect(def, { source: '__sg_input__', sourceHandle: `sg-out:${paramId}` })
    expect(readPromotedParams(def)).toHaveLength(0)
    expect(d.note).toContain('取消')
  })
})
