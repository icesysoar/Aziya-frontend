// HDA 式参数界面覆盖层 + 定义归一（纯函数验收）
import { describe, expect, it } from 'vitest'
import type { HoudiniParm } from './houdini-parameter-layout.ts'
import { layoutHoudiniParameters } from './houdini-parameter-layout.ts'
import {
  applyParmInterface,
  applyParmInterfaceLayers,
  clearParmOverride,
  mergeParmInterfaces,
  moveParmInInterface,
  normalizeParmInterface,
  normalizeParmInterfaceDoc,
  setParmOverride,
  sortParmsByInterface,
  type ParmInterface,
} from './houdini-parm-interface.ts'
import { defaultOfWidget, houdiniParmsOfNodeDef } from './houdini-parm-from-def.ts'

const p = (key: string, over: Partial<HoudiniParm> = {}): HoudiniParm => ({ key, label: key, ...over })

describe('Houdini 参数界面覆盖层：normalize', () => {
  it('非对象 / 非法字段一律收紧掉，不把坏数据带进渲染', () => {
    expect(normalizeParmInterface(null)).toEqual({})
    expect(normalizeParmInterface('x')).toEqual({})
    expect(normalizeParmInterface([])).toEqual({})
    expect(normalizeParmInterface({ order: ['a', 'a', 3, '', ' b '] })).toEqual({ order: ['a', 'b'] })
    expect(normalizeParmInterface({ entries: { a: { label: '  新名  ', folderType: 'bogus', nope: 1 } } }))
      .toEqual({ entries: { a: { label: '新名' } } })
    expect(normalizeParmInterface({ entries: { a: { hidden: false, joinnext: true } } }))
      .toEqual({ entries: { a: { joinnext: true } } })
  })
})

describe('Houdini 参数界面覆盖层：排序与覆盖', () => {
  it('order 只挪列出的 key 到前面，未列出的保持原声明顺序排后', () => {
    const parms = [p('a'), p('b'), p('c')]
    const out = applyParmInterface(parms, { order: ['c'] })
    expect(out.map((x) => x.key)).toEqual(['c', 'a', 'b'])
    expect(parms.map((x) => x.key)).toEqual(['a', 'b', 'c'])
  })

  it('entries 覆盖 label / 分组 / 布局开关；隐藏项被剔除', () => {
    const parms = [p('a', { label: '甲', folder: '原组' }), p('b', { nolabel: true }), p('c')]
    const out = applyParmInterface(parms, {
      entries: {
        a: { label: '新甲', folder: '自定义组', joinnext: true },
        b: { hidden: true },
        c: { nolabel: true },
      },
    })
    expect(out.map((x) => x.key)).toEqual(['a', 'c'])
    expect(out[0].label).toBe('新甲')
    expect(out[0].folder).toBe('自定义组')
    expect(out[0].joinnext).toBe(true)
    expect(out[1].nolabel).toBe(true)
  })

  it('覆盖结果直接喂布局器：重排后同一 folder 成组、隐藏项不出行', () => {
    const base = [p('k1', { folder: 'G' }), p('k2'), p('k3', { folder: 'G' })]
    const iface: ParmInterface = {
      order: ['k3', 'k1', 'k2'],
      entries: { k2: { hidden: true } },
    }
    const rows = layoutHoudiniParameters(applyParmInterface(base, iface), { values: {} })
    // 第一行是组头 G，随后 k3、k1 两行；k2 被隐藏不出行
    expect(rows[0].kind).toBe('folder-head')
    const cells = rows.filter((r) => r.kind !== 'folder-head').flatMap((r) => r.cells || [])
    expect(cells.map((c) => c.parm.key)).toEqual(['k3', 'k1'])
  })

  it('setParmOverride：改字段、空串清字段、清空的 entry 自动删除', () => {
    let iface = setParmOverride({}, 'a', { label: '甲', hidden: true })
    expect(iface).toEqual({ entries: { a: { label: '甲', hidden: true } } })
    iface = setParmOverride(iface, 'a', { label: '' })
    expect(iface).toEqual({ entries: { a: { hidden: true } } })
    // hidden:false 等于没有这条覆盖 —— normalize 后整条 entry 清掉
    iface = setParmOverride(iface, 'a', { hidden: false })
    expect(iface).toEqual({})
  })

  it('setParmOverride 保留已有顺序，不改别的 entry', () => {
    const raw = { order: ['b', 'a'], entries: { b: { nolabel: true } } }
    const next = setParmOverride(raw, 'a', { label: 'A2' })
    expect(next.order).toEqual(['b', 'a'])
    expect(next.entries).toEqual({ b: { nolabel: true }, a: { label: 'A2' } })
  })

  it('moveParmInInterface：按当前有效顺序上移/下移，越界不动', () => {
    const keys = ['a', 'b', 'c']
    const down = moveParmInInterface({}, keys, 'a', 1)
    expect(down.order).toEqual(['b', 'a', 'c'])
    expect(sortParmsByInterface(keys.map((k) => ({ key: k })), down).map((x) => x.key)).toEqual(['b', 'a', 'c'])
    // 在已有 order 基础上再挪
    const next = moveParmInInterface(down, keys, 'c', -1)
    expect(next.order).toEqual(['b', 'c', 'a'])
    // 顶部再上移 / 底部再下移：返回规范化后的原样
    expect(moveParmInInterface(next, keys, 'b', -1)).toEqual(next)
    expect(moveParmInInterface(next, keys, 'a', 1)).toEqual(next)
    // 未知 key 不动
    expect(moveParmInInterface(next, keys, 'zz', 1)).toEqual(next)
  })
})

describe('定义归一 houdiniParmsOfNodeDef', () => {
  const def = {
    input: {
      required: {
        alpha: ['STRING', { label: '甲', help: '甲说明', folder: '主组', joinnext: true }],
        beta: ['INT', { default: 3 }],
      },
      optional: {
        gamma: ['STRING', { nolabel: true }],
        port: ['STRING', { widget_type: 'none' }],
        hidden: ['STRING', { showWhen: { key: 'beta', equals: 999 } }],
      },
    },
    input_order: { required: ['alpha', 'beta'], optional: ['gamma', 'port', 'hidden'] },
  }

  it('读声明字段并保持顺序；纯端口(widget_type:none)不进参数树；hidewhen 隐藏项不进', () => {
    const parms = houdiniParmsOfNodeDef(def, { values: { alpha: 'x', beta: 7 } })
    expect(parms.map((x) => x.key)).toEqual(['alpha', 'beta', 'gamma'])
    expect(parms[0]).toMatchObject({
      label: '甲 *', help: '甲说明', folder: '主组', joinnext: true, value: 'x',
    })
    expect(parms[1]).toMatchObject({ label: 'beta *', value: 7, defaultValue: 3, resettable: true })
    expect(parms[2].nolabel).toBe(true)
  })

  it('已接线/接管标记为禁用并带已接线，备用参数排在正式参数之后', () => {
    const parms = houdiniParmsOfNodeDef(def, {
      values: {},
      isWired: (k) => k === 'alpha',
      takeoverOf: (k) => (k === 'beta' ? { driven: true, label: '壳参数' } : null),
      spareParams: [{ key: 'spare_one', label: '备用一', type: 'number', defaultValue: 5 }],
    })
    expect(parms.find((x) => x.key === 'alpha')).toMatchObject({ wired: true, disablewhen: true })
    expect(parms.find((x) => x.key === 'beta')).toMatchObject({ disablewhen: true })
    expect(parms[parms.length - 1]).toMatchObject({ key: 'spare_one', label: '备用一', value: 5 })
  })

  it('默认值判据与旧配置表单一致：meta.default 优先，选项数组无 widget_type 取首项', () => {
    expect(defaultOfWidget(['STRING', { default: 'hi' }])).toBe('hi')
    expect(defaultOfWidget([['a', 'b'], {}])).toBe('a')
    expect(defaultOfWidget(['STRING', {}])).toBeUndefined()
    expect(defaultOfWidget(null)).toBeUndefined()
  })

  it('三处共用同一棵参数树：applyParmInterface 后的顺序与 HPE 布局一致', () => {
    const base = houdiniParmsOfNodeDef(def, { values: {} })
    const ordered = applyParmInterface(base, { order: ['gamma', 'alpha'], entries: { beta: { hidden: true } } })
    const rows = layoutHoudiniParameters(ordered, { values: {} })
    const keys = rows.filter((r) => r.kind !== 'folder-head').flatMap((r) => (r.cells || []).map((c) => c.parm.key))
    expect(keys).toEqual(['gamma', 'alpha'])
  })
})

describe('HDA 三层覆盖合并：包声明 → 类型级定义 → 节点实例', () => {
  it('entries 逐字段合并，后层同名字段覆盖前层，其余字段保留', () => {
    const merged = mergeParmInterfaces(
      { entries: { a: { label: '包名', folder: '包组', nolabel: true } } },
      { entries: { a: { label: '类型名' }, b: { hidden: true } } },
      { entries: { a: { label: '实例名', joinnext: true } } },
    )
    expect(merged.entries?.a).toEqual({ label: '实例名', folder: '包组', nolabel: true, joinnext: true })
    expect(merged.entries?.b).toEqual({ hidden: true })
  })

  it('order 后层有则整体取代前层；空层不抹掉已有层', () => {
    const merged = mergeParmInterfaces(
      { order: ['c', 'b', 'a'] },
      {},
      { order: ['a', 'c', 'b'] },
    )
    expect(merged.order).toEqual(['a', 'c', 'b'])
    expect(mergeParmInterfaces({ order: ['b', 'a'] }, undefined, null).order).toEqual(['b', 'a'])
    expect(mergeParmInterfaces()).toEqual({})
  })

  it('applyParmInterfaceLayers 与逐层 apply 同果：类型级改顺序/标签，实例级隐藏叠加生效', () => {
    const base = [p('a', { label: '甲' }), p('b', { label: '乙' }), p('c', { label: '丙' })]
    const layers = [
      { entries: { a: { folder: '包组' } } },
      { order: ['c', 'a', 'b'], entries: { a: { label: '类型改名' } } },
      { entries: { b: { hidden: true } } },
    ]
    const out = applyParmInterfaceLayers(base, layers)
    expect(out.map((x) => x.key)).toEqual(['c', 'a'])
    expect(out.find((x) => x.key === 'a')).toMatchObject({ label: '类型改名', folder: '包组' })
    // 入参不被改写
    expect(base.map((x) => x.key)).toEqual(['a', 'b', 'c'])
  })

  it('normalizeParmInterfaceDoc：类型表只留合法类型键与非空覆盖', () => {
    expect(normalizeParmInterfaceDoc(null)).toEqual({})
    expect(normalizeParmInterfaceDoc([])).toEqual({})
    expect(normalizeParmInterfaceDoc({
      'demo.a': { order: ['b', 'a'], entries: { b: { hidden: true } } },
      'demo.empty': {},
      '   ': { order: ['x'] },
      'demo.bad': 'nope',
    })).toEqual({ 'demo.a': { order: ['b', 'a'], entries: { b: { hidden: true } } } })
  })
})
