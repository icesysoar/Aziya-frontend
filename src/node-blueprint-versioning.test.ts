// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { sealBlueprintDef, collectBlueprintParams, blueprintVersionDiff, blueprintUpgradeNotice, applyBlueprintVersionChoice, readonlySnapshot } from './node-blueprint-versioning.ts'
import { blueprintRefNode, hydrateBlueprintRefs, blueprintParamDefOf, blueprintParamValuesOf } from './node-blueprint-ref.ts'
import { planParamRows } from './node-param-plan.ts'

const specOf = (type: unknown, key: string): any => {
  if (type !== 'demo.city' || key !== 'city') return null
  return [['北京', '上海'], { widget_type: 'select', label: '城市' }]
}

function makeSub() {
  return {
    id: 'bp_city',
    name: '城市子图',
    version: 1,
    inputs: [{ id: 'p_city', type: 'STRING', promotedFrom: { nodeId: 'n1', widgetKey: 'city' } }],
    outputs: [],
    nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }],
    links: [],
    groups: [],
  }
}

describe('07 创建：参数面板定义与版本一起封进定义', () => {
  it('从内部控件规格收出参数行，并带上默认值', () => {
    const r = collectBlueprintParams(makeSub(), { specOf })
    expect(r.def.input_order?.optional).toEqual(['city'])
    expect(r.defaults).toEqual({ city: '北京' })
    const rows = planParamRows(r.def, r.defaults)
    expect(rows).toHaveLength(1)
    expect(rows[0].label).toBe('城市')
    expect(rows[0].key).toBe('city')
  })

  it('seal 后定义自带 params / defaults / version / schema，旧档无 params 也能补', () => {
    const sealed = sealBlueprintDef(makeSub(), { specOf }) as Record<string, any>
    expect(sealed.version).toBe(1)
    expect(sealed.schema).toBe(1)
    expect(sealed.params.input.optional.city[1].label).toBe('城市')
    expect(sealed.defaults.city).toBe('北京')
    expect(sealed.nodes).toHaveLength(1)
  })

  it('纯数据口（widget_type=none）不伪装成可填参数', () => {
    const sub = makeSub()
    const specNone = () => [null, { widget_type: 'none' }] as any
    expect(collectBlueprintParams(sub, { specOf: specNone }).def.input_order?.optional).toEqual([])
  })
})

describe('07 复制：引用节点脱离原图也能读出参数与版本', () => {
  it('一次 JSON 往返后仍有面板定义与值，不依赖原图节点类型', () => {
    const sealed = sealBlueprintDef(makeSub(), { specOf }) as any
    const ref = blueprintRefNode(sealed, { x: 10, y: 20 })
    ref.data.widgetValues = { p_city: '上海' }
    const copied = JSON.parse(JSON.stringify([ref]))[0]
    expect(blueprintParamDefOf(copied)).toEqual(sealed.params)
    expect(blueprintParamValuesOf(copied)).toEqual({ city: '上海' })
    expect(copied.data.bpVersion).toBe(1)
  })

  it('参数值没改时读定义里的默认值', () => {
    const sealed = sealBlueprintDef(makeSub(), { specOf }) as any
    const ref = blueprintRefNode(sealed, { x: 0, y: 0 })
    expect(blueprintParamValuesOf(ref)).toEqual({ city: '北京' })
  })
})

describe('07 升级：旧工作流给出人话提示并说清会改什么', () => {
  it('差异列出新增参数、端口变化与版本', () => {
    const oldDef = sealBlueprintDef(makeSub(), { specOf }) as any
    const next = sealBlueprintDef({
      ...oldDef,
      version: 2,
      params: {
        input: { optional: { city: [['北京'], { widget_type: 'select', label: '城市' }], mode: ['快速', { widget_type: 'text', label: '模式' }] } },
        input_order: { required: [], optional: ['city', 'mode'] },
      },
      inputs: [...oldDef.inputs, { id: 'p_mode', type: 'STRING', promotedFrom: { nodeId: 'n1', widgetKey: 'mode' } }],
    }, { specOf }) as any
    const diff = blueprintVersionDiff(oldDef, next)
    expect(diff.from).toBe(1)
    expect(diff.to).toBe(2)
    expect(diff.changes.join('；')).toContain('新增参数：模式')
    expect(diff.changes.join('；')).toContain('新增输入口：p_mode')
  })

  it('旧版带快照时水合不悄悄换内容，只挂提示', () => {
    const oldDef = sealBlueprintDef(makeSub(), { specOf }) as any
    const next = { ...oldDef, version: 2, inputs: [...oldDef.inputs, { id: 'p_x' }] }
    const ref = blueprintRefNode(oldDef, { x: 0, y: 0 })
    ref.data.bpPinned = readonlySnapshot({ ...oldDef, version: 1 })
    const copied = JSON.parse(JSON.stringify([ref]))[0]
    const [hydrated] = hydrateBlueprintRefs([copied], { [oldDef.id]: next }) as any[]
    expect(hydrated.data.bpUpgrade.from).toBe(1)
    expect(hydrated.data.bpUpgrade.to).toBe(2)
    expect(hydrated.data.bpUpgrade.changes.join('；')).toContain('新增输入口：p_x')
    expect(hydrated.data.subgraph.version).toBe(1)
  })

  it('没有旧快照时不伪造旧内容，提示仍在', () => {
    const oldDef = sealBlueprintDef(makeSub(), { specOf }) as any
    const next = { ...oldDef, version: 2 }
    const ref = blueprintRefNode(oldDef, { x: 0, y: 0 })
    const [hydrated] = hydrateBlueprintRefs([ref], { [oldDef.id]: next }) as any[]
    expect(hydrated.data.bpUpgrade.to).toBe(2)
    expect(hydrated.data.subgraph.version).toBe(2)
    expect(blueprintUpgradeNotice(ref.data, next)).not.toBeNull()
  })
})

describe('07 回退：升级后还能回到旧版只读快照', () => {
  it('创建→复制→升级→回退全链跑通', () => {
    const oldDef = sealBlueprintDef(makeSub(), { specOf }) as any
    const next = sealBlueprintDef({ ...oldDef, version: 2, name: '城市子图 v2' }, { specOf }) as any
    const ref = blueprintRefNode(oldDef, { x: 0, y: 0 })
    ref.data.bpPinned = readonlySnapshot({ ...oldDef, version: 1 })
    const copied = JSON.parse(JSON.stringify([ref]))[0]
    const [hydrated] = hydrateBlueprintRefs([copied], { [oldDef.id]: next }) as any[]

    const up = applyBlueprintVersionChoice(hydrated.data, 'upgrade', next)
    expect(up.ok).toBe(true)
    expect(hydrated.data.bpVersion).toBe(2)
    expect(hydrated.data.subgraph.name).toBe('城市子图 v2')
    expect(hydrated.data.bpPinned.version).toBe(1)

    const down = applyBlueprintVersionChoice(hydrated.data, 'rollback')
    expect(down.ok).toBe(true)
    expect(hydrated.data.bpVersion).toBe(1)
    expect(hydrated.data.subgraph.name).toBe('城市子图')
    expect(hydrated.data.bpRolledBack).toBe(true)
    expect(hydrated.data.bpPinned.version).toBe(1)
    expect(hydrated.data.subgraph).not.toBe(hydrated.data.bpPinned)
  })

  it('内存里的旧版快照被深冻，误改会失败', () => {
    const snap = readonlySnapshot({ version: 1, nodes: [{ id: 'n1' }] })
    expect(Object.isFrozen(snap.nodes)).toBe(true)
  })

  it('没有快照时回退被拒并说清原因', () => {
    const data: Record<string, unknown> = { bpVersion: 2 }
    expect(applyBlueprintVersionChoice(data, 'rollback').ok).toBe(false)
    expect(applyBlueprintVersionChoice(data, 'rollback').note).toContain('没有旧版快照')
  })
})
