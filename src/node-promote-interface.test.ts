// @vitest-environment node
// D2：提升参数写进子图/蓝图定义（名字/类型/默认值/顺序 + 稳定内部定位），随定义保存并驱动实例渲染。
import { describe, expect, it } from 'vitest'
import {
  promoteWidgetToDefinition,
  readPromotedParams,
  writePromotedParams,
} from './node-promote.ts'
import { buildShellRows, buildInterfaceView, applyInterfaceConnect } from './node-subgraph-interface.ts'

const specOf = (type: unknown, key: string): any => {
  if (type === 'demo.city' && key === 'city') return [['北京', '上海'], { widget_type: 'select', label: '城市' }]
  if (type === 'demo.city' && key === 'mode') return ['auto', { widget_type: 'text', label: '模式' }]
  return null
}

function baseDef(): Record<string, any> {
  return {
    id: 'bp_city',
    name: '城市流程',
    display_name: '城市流程',
    category: '用户',
    version: 1,
    inputs: [],
    outputs: [],
    nodes: [{
      id: 'n_city',
      type: 'demo.city',
      data: { label: '城市节点', widgetValues: { city: '北京', mode: 'auto' } },
    }],
    links: [],
  }
}

describe('D2 · 提升参数写进定义并驱动实例渲染', () => {
  it('① 提升参数写入定义并可读回（名字/类型/默认值/顺序完整）', () => {
    const r1 = promoteWidgetToDefinition(baseDef(), {
      nodeId: 'n_city', widgetKey: 'city', name: '城市', type: 'select', defaultValue: '北京', order: 1,
    })
    expect(r1.added).toBe(true)
    const r2 = promoteWidgetToDefinition(r1.def, {
      nodeId: 'n_city', widgetKey: 'mode', name: '模式', type: 'text', defaultValue: 'auto', order: 0,
    })
    expect(r2.added).toBe(true)
    const def = r2.def
    const params = readPromotedParams(def)
    expect(params.map((p) => p.order)).toEqual([0, 1])
    expect(params.map((p) => p.name)).toEqual(['模式', '城市'])
    expect(params[1]).toMatchObject({
      name: '城市', type: 'select', defaultValue: '北京', order: 1,
      promotedFrom: { nodeId: 'n_city', widgetKey: 'city' },
    })
    expect(params[0]).toMatchObject({
      name: '模式', type: 'text', defaultValue: 'auto', order: 0,
      promotedFrom: { nodeId: 'n_city', widgetKey: 'mode' },
    })
    // HDA 1:1 拆轴：新形态写 paramInterface，提升参数不占 inputs 端口
    expect(Array.isArray(def.paramInterface)).toBe(true)
    expect((def.paramInterface as unknown[]).length).toBe(2)
    expect((def.inputs as any[]).length).toBe(0)
    expect(def.promotedParams).toBeUndefined()
    // 幂等：重复提升不重复写入
    const again = promoteWidgetToDefinition(def, {
      nodeId: 'n_city', widgetKey: 'city', name: '城市', type: 'select', defaultValue: '北京', order: 1,
    })
    expect(again.added).toBe(false)
    expect(readPromotedParams(again.def)).toHaveLength(2)
  })

  it('② 保存再加载后提升参数仍在并按顺序/默认值/类型驱动实例渲染', () => {
    let def: Record<string, any> = baseDef()
    def = promoteWidgetToDefinition(def, {
      nodeId: 'n_city', widgetKey: 'city', name: '城市', type: 'select', defaultValue: '上海', order: 1,
    }).def as Record<string, any>
    def = promoteWidgetToDefinition(def, {
      nodeId: 'n_city', widgetKey: 'mode', name: '模式', type: 'text', defaultValue: '手动', order: 0,
    }).def as Record<string, any>
    // 模拟保存到定义文件再读回
    const loaded = JSON.parse(JSON.stringify(def)) as Record<string, any>
    const params = readPromotedParams(loaded)
    expect(params.map((p) => p.name)).toEqual(['模式', '城市'])
    expect(params.map((p) => p.defaultValue)).toEqual(['手动', '上海'])
    // 只靠定义里的提升参数列表（inputs 清空）也要长出实例控件：顺序按 order、默认值/类型取持久化值
    const renderDef = { ...loaded, inputs: [] }
    const rows = buildShellRows(renderDef, { specOf })
    expect(rows.map((r) => r.label)).toEqual(['模式', '城市'])
    expect(rows.map((r) => r.type)).toEqual(['text', 'select'])
    expect(rows.map((r) => r.defaultValue)).toEqual(['手动', '上海'])
    expect(rows.map((r) => r.order)).toEqual([0, 1])
    expect(rows.map((r) => r.widget?.key)).toEqual(['mode', 'city'])
    // 带 inputs 的加载结果同样按持久化顺序/默认值/类型渲染，接口视图端口顺序也按 order
    const rows2 = buildShellRows(loaded, { specOf })
    expect(rows2.map((r) => r.label)).toEqual(['模式', '城市'])
    expect(rows2.map((r) => r.defaultValue)).toEqual(['手动', '上海'])
    expect(rows2.map((r) => r.type)).toEqual(['text', 'select'])
    // 拆轴：参数接口不出现在边界块/端口表（端口只描述连线口）
    const view = buildInterfaceView(loaded, { getHandleIds: () => new Set() })
    const inPorts = view.ports.filter((p) => p.dir === 'in')
    expect(inPorts.map((p) => p.label)).toEqual([])
    // 但参数接口仍驱动实例控件行
    expect(rows2.map((r) => r.paramKey)).toEqual(['mode', 'city'])
  })

  it('③ 内部节点改名后仍按稳定 id 定位源参数', () => {
    let def: Record<string, any> = baseDef()
    def = promoteWidgetToDefinition(def, {
      nodeId: 'n_city', widgetKey: 'city', name: '城市', type: 'select', defaultValue: '北京', order: 0,
    }).def as Record<string, any>
    // 内部节点改显示名（label/title/displayName）而不动 id
    def.nodes[0].data.label = '新城市节点'
    def.nodes[0].data.title = '新城市节点'
    def.nodes[0].data.displayName = '新城市节点'
    const loaded = JSON.parse(JSON.stringify(def)) as Record<string, any>
    const param = readPromotedParams(loaded)[0]
    expect(param.promotedFrom).toEqual({ nodeId: 'n_city', widgetKey: 'city' })
    const row = buildShellRows(loaded, { specOf }).find((r) => r.portId === param.id)
    expect(row?.widget).toMatchObject({ nodeId: 'n_city', key: 'city' })
    expect(row?.state).toBe('idle')
    expect(row?.src).toContain('新城市节点')
    // 再改一次名，定位仍走 id 不走中文标题
    const renamed = {
      ...loaded,
      nodes: [{ ...loaded.nodes[0], data: { ...loaded.nodes[0].data, label: '又改了个名' } }],
    }
    expect(readPromotedParams(renamed)[0].promotedFrom.nodeId).toBe('n_city')
    const row2 = buildShellRows(renamed, { specOf }).find((r) => r.portId === param.id)
    expect(row2?.widget).toMatchObject({ nodeId: 'n_city', key: 'city' })
    expect(row2?.src).toContain('又改了个名')
  })

  it('④ 旧定义（输入口挂 promotedFrom）只读迁移：读得出参数并照常渲染，写回迁到 paramInterface', () => {
    const oldDef = {
      id: 'bp_legacy', name: '老流程', display_name: '老流程', category: '用户', version: 2,
      inputs: [{ id: 'in_1', label: '城市', promotedFrom: { nodeId: 'n1', widgetKey: 'city' } }],
      outputs: [],
      nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }],
      links: [],
    }
    // 旧形态只读兼容：读出参数接口条目
    const migrated = readPromotedParams(oldDef)
    expect(migrated).toHaveLength(1)
    expect(migrated[0]).toMatchObject({ id: 'in_1', name: '城市', source: 'internal', promotedFrom: { nodeId: 'n1', widgetKey: 'city' } })
    const loaded = JSON.parse(JSON.stringify(oldDef))
    expect(readPromotedParams(loaded)[0]).toMatchObject({ id: 'in_1', promotedFrom: { nodeId: 'n1', widgetKey: 'city' } })
    const rows = buildShellRows(loaded, { specOf })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ dir: 'in', portId: 'in_1', label: '城市', state: 'idle' })
    expect(rows[0].widget).toMatchObject({ nodeId: 'n1', key: 'city' })
    // 写回时产出新形态：paramInterface 有、旧 inputs.promotedFrom 迁出，其余字段不破坏
    const written = writePromotedParams(oldDef, migrated)
    expect(Array.isArray(written.paramInterface)).toBe(true)
    expect((written.paramInterface as unknown[]).length).toBe(1)
    expect(written.promotedParams).toBeUndefined()
    expect(written.inputs).toEqual([])
    expect(written.nodes).toEqual(oldDef.nodes)
    expect(written.links).toEqual(oldDef.links)
    expect(readPromotedParams(written)[0]).toMatchObject({ id: 'in_1', name: '城市' })
    // 拆轴后旧参数不再是连线端口（不出现在边界块端口表）
    const view = buildInterfaceView(loaded, { getHandleIds: () => new Set() })
    expect(view.ports.filter((p) => p.dir === 'in').map((p) => p.id)).toEqual([])
  })

  it('⑤ 边界块提升走同一份定义持久化结构（promotedParams 随 inputs 一起写）', () => {
    const def: Record<string, any> = baseDef()
    const r = applyInterfaceConnect(def, {
      source: '__sg_input__', sourceHandle: 'sg-new:out', target: 'n_city', targetHandle: 'widget:city',
    }, {
      widgetOf: (t: unknown, k: string) => t === 'demo.city' && k === 'city',
      socketOf: () => false,
    })
    expect(r.changed).toBe(true)
    // 拆轴：边界块提升走同一份参数接口（paramInterface），不再往 inputs 塞端口
    expect(Array.isArray(def.paramInterface)).toBe(true)
    expect(def.promotedParams).toBeUndefined()
    expect(def.inputs).toEqual([])
    const params = readPromotedParams(def)
    expect(params).toHaveLength(1)
    expect(params[0]).toMatchObject({
      name: '城市节点.city', type: 'STRING', defaultValue: '北京', order: 0,
      promotedFrom: { nodeId: 'n_city', widgetKey: 'city' },
    })
  })
})
