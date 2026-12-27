// @vitest-environment node
// H6 V1：实例级参数接口两级收紧 + promotedFrom 断链判红（先立闸后迁移）
import { describe, expect, it } from 'vitest'
import {
  applyParmInterface,
  instanceParmInterfaceViolations,
  mergeParmInterfacesByScope,
  moveParmInInterface,
  normalizeParmInterface,
  setParmOverride,
} from './houdini-parm-interface.ts'
import {
  promoteWidgetToDefinition,
  readPromotedParams,
  resolvePromotedValue,
  validatePromotedFrom,
} from './node-promote.ts'

describe('H6 V1 · 实例级参数接口仅 hidden + spare', () => {
  it('实例层写 label / folder / order 判越权，类型层写同样字段合法', () => {
    const bad = {
      order: ['b', 'a'],
      entries: { a: { label: '实例改名', folder: '实例分组', folderType: 'tabs', joinnext: true, nolabel: true, hidden: true } },
    }
    expect(instanceParmInterfaceViolations(bad)).toEqual([
      'order',
      'entries.a.label',
      'entries.a.folder',
      'entries.a.folderType',
      'entries.a.joinnext',
      'entries.a.nolabel',
    ])
    expect(instanceParmInterfaceViolations({ entries: { a: { hidden: true }, b: { hidden: true } } })).toEqual([])
    expect(instanceParmInterfaceViolations({})).toEqual([])
  })

  it('normalizeParmInterface(instance) 收紧掉越权字段，只留 hidden', () => {
    const norm = normalizeParmInterface({
      order: ['b', 'a'],
      entries: {
        a: { label: '实例改名', folder: '实例分组', joinnext: true, hidden: true },
        b: { hidden: false, nolabel: true },
      },
    }, 'instance')
    expect(norm).toEqual({ entries: { a: { hidden: true } } })
  })

  it('setParmOverride / moveParmInInterface 在 instance 作用域拒绝越权写', () => {
    const base = { order: ['b', 'a'], entries: { a: { hidden: true } } }
    expect(setParmOverride(base, 'a', { label: '越权' }, 'instance')).toEqual({ entries: { a: { hidden: true } } })
    expect(setParmOverride(base, 'a', { folder: '越权组' }, 'instance')).toEqual({ entries: { a: { hidden: true } } })
    expect(setParmOverride(base, 'b', { hidden: true }, 'instance')).toEqual({
      entries: { a: { hidden: true }, b: { hidden: true } },
    })
    expect(setParmOverride(base, 'a', { hidden: null }, 'instance')).toEqual({})
    expect(moveParmInInterface(base, ['a', 'b'], 'a', 1, 'instance')).toEqual({ entries: { a: { hidden: true } } })
    // 类型级仍可写 label / folder / order
    expect(setParmOverride(base, 'a', { label: '类型改名' }, 'type').entries?.a.label).toBe('类型改名')
    expect(moveParmInInterface(base, ['a', 'b'], 'a', 1, 'type').order).toEqual(['b', 'a'])
  })

  it('三层按作用域合并：包声明 + 类型级_all + 实例级仅 hidden；类型级顺序/改名仍生效', () => {
    const merged = mergeParmInterfacesByScope(
      { entries: { a: { folder: '包组' } } },
      { order: ['b', 'a'], entries: { a: { label: '类型改名' } } },
      { order: ['a', 'b'], entries: { a: { label: '实例越权', hidden: true } } },
    )
    expect(merged).toEqual({
      order: ['b', 'a'],
      entries: { a: { folder: '包组', label: '类型改名', hidden: true } },
    })
    const parms = [{ key: 'a', label: '甲' }, { key: 'b', label: '乙' }]
    expect(merged.entries?.a).toEqual({ folder: '包组', label: '类型改名', hidden: true })
    // 实例 hidden 生效 → a 被剔除；类型级的顺序与改名在合并层仍完整保留
    expect(applyParmInterface(parms, merged).map((x) => [x.key, x.label, x.folder])).toEqual([
      ['b', '乙', undefined],
    ])
    expect(applyParmInterface(parms, { ...merged, entries: { ...merged.entries, a: { folder: '包组', label: '类型改名' } } })
      .map((x) => [x.key, x.label, x.folder])).toEqual([
      ['b', '乙', undefined],
      ['a', '类型改名', '包组'],
    ])
  })
})

describe('H6 V1 · promotedFrom 断链判红', () => {
  const def = () => ({
    id: 'hda_composer',
    nodes: [
      { id: 'atom_input', type: 'atom.input', data: { widgetValues: { placeholder: '输入…' } } },
      { id: 'atom_send', type: 'atom.send', data: { widgetValues: { send_label: '发送' } } },
    ],
    paramInterface: [
      { key: 'placeholder', importedFrom: { nodeId: 'atom_input', widgetKey: 'placeholder' } },
      { key: 'ghost', importedFrom: { nodeId: 'atom_gone', widgetKey: 'x' } },
      { key: 'bad_key', importedFrom: { nodeId: 'atom_send', widgetKey: 'no_such_widget' } },
    ],
  })

  it('validatePromotedFrom 对断链 nodeId 与 widgetKey 各判红一条，合法来源不报', () => {
    expect(validatePromotedFrom(def())).toEqual([
      { id: 'ghost', nodeId: 'atom_gone', widgetKey: 'x', reason: 'missing-node' },
      { id: 'bad_key', nodeId: 'atom_send', widgetKey: 'no_such_widget', reason: 'missing-widget' },
    ])
    const clean = def()
    clean.paramInterface = clean.paramInterface.slice(0, 1)
    expect(validatePromotedFrom(clean)).toEqual([])
    // 新建参数（promotedFrom 空）不参与来源索引，不判红
    clean.paramInterface.push({ key: 'standalone', importedFrom: { nodeId: '', widgetKey: '' } })
    expect(validatePromotedFrom(clean)).toEqual([])
  })

  it('断链提升当场拒绝，不写进 paramInterface；正常提升仍幂等', () => {
    const r1 = promoteWidgetToDefinition(def(), { nodeId: 'atom_gone', widgetKey: 'x' })
    expect(r1.added).toBe(false)
    expect(r1.param).toBeNull()
    const r2 = promoteWidgetToDefinition(def(), { nodeId: 'atom_send', widgetKey: 'no_such_widget' })
    expect(r2.added).toBe(false)
    const r3 = promoteWidgetToDefinition(def(), { nodeId: 'atom_send', widgetKey: 'send_label' })
    expect(r3.added).toBe(true)
    expect(readPromotedParams(r3.def).some((p) => p.promotedFrom.nodeId === 'atom_send' && p.promotedFrom.widgetKey === 'send_label')).toBe(true)
  })

  it('resolvePromotedValue 为唯一取值口：连线值 > 自身值', () => {
    expect(resolvePromotedValue('wired', true, 'widget')).toEqual({ value: 'wired', source: 'wire' })
    expect(resolvePromotedValue('wired', false, 'widget')).toEqual({ value: 'widget', source: 'widget' })
  })
})
