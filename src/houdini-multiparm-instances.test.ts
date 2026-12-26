// @vitest-environment node
// houdini-multiparm-instances.test.ts — 票 01（G5）：重复参数组（multiparm）真实例增删
// 验收：默认 1 份 → 可加到 3 份、每份独立取值；删除只删当前份、最后一份按钮不可用；
// 保存重开份数与各份值原样还原；参数计划登记 multiparm，编辑器接通增删。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  addMultiparmInstance, expandMultiparmParms, layoutHoudiniParameters,
  multiparmCountKey, multiparmInstanceKey, removeMultiparmInstance,
  type HoudiniParm,
} from './houdini-parameter-layout.ts'
import { planParamRows } from './node-param-plan.ts'

const FOLDER = '备用输入'

const templates = (): HoudiniParm[] => [
  { key: 'spare_name', label: '名称', value: 'box', control: 'text', folder: FOLDER, folderType: 'multiparm' },
  { key: 'spare_type', label: '类型', value: 'geo', control: 'text', folder: FOLDER, folderType: 'multiparm' },
  { key: 'other', label: '其他', value: 1, control: 'number', folder: '其他', folderType: 'collapsible' },
]

const parmCellsOf = (rows: ReturnType<typeof layoutHoudiniParameters>) =>
  rows.filter((r) => r.kind === 'parm-row').flatMap((r) => r.cells || [])

describe('multiparm 实例：默认 1 份，可加到 3 份，每份独立值', () => {
  it('默认显示 1 份默认实例；加一份/再加一份后各份独立取值互不干扰', () => {
    // 1) 没存过任何份数 ⇒ 默认 1 份
    const rows1 = layoutHoudiniParameters(templates(), { values: {} })
    const head1 = rows1.find((r) => r.kind === 'folder-head' && r.folderType === 'multiparm')
    expect(head1?.multiparm).toEqual({ folder: FOLDER, count: 1, canAdd: true, canRemove: false })
    expect(parmCellsOf(rows1).map((c) => c.parm.key)).toEqual([
      'spare_name#1', 'spare_type#1', 'other',
    ])
    expect(parmCellsOf(rows1).find((c) => c.parm.key === 'spare_name#1')?.parm.value).toBe('box')
    const firstRow1 = rows1.find((r) => r.kind === 'parm-row' && r.cells?.[0]?.parm.key === 'spare_name#1')
    expect(firstRow1?.multiparmInstance).toEqual({
      folder: FOLDER, index: 1, count: 1, first: true, canRemove: false,
    })

    // 2) 加一份 → 2 份；再加一份 → 3 份
    const [parms2, v2] = addMultiparmInstance(templates(), FOLDER, {})
    expect(v2[multiparmCountKey(FOLDER)]).toBe(2)
    expect(parmCellsOf(layoutHoudiniParameters(parms2, { values: v2 })).map((c) => c.parm.key)).toEqual([
      'spare_name#1', 'spare_type#1', 'spare_name#2', 'spare_type#2', 'other',
    ])
    const [, v3] = addMultiparmInstance(templates(), FOLDER, v2)
    expect(v3[multiparmCountKey(FOLDER)]).toBe(3)
    const rows3 = layoutHoudiniParameters(templates(), { values: v3 })
    const head3 = rows3.find((r) => r.kind === 'folder-head' && r.folderType === 'multiparm')
    expect(head3?.multiparm?.count).toBe(3)
    expect(head3?.multiparm?.canRemove).toBe(true)
    expect(parmCellsOf(rows3).filter((c) => c.parm.key.startsWith('spare_name#'))).toHaveLength(3)

    // 3) 每份独立值：改第 2 份不影响第 1、3 份
    const edited: Record<string, unknown> = {
      ...v3,
      [multiparmInstanceKey('spare_name', 1)]: 'A',
      [multiparmInstanceKey('spare_name', 2)]: 'B',
      [multiparmInstanceKey('spare_name', 3)]: 'C',
      [multiparmInstanceKey('spare_type', 2)]: 'light',
    }
    const valuesByName = new Map(
      parmCellsOf(layoutHoudiniParameters(templates(), { values: edited }))
        .filter((c) => c.parm.key.startsWith('spare_name#'))
        .map((c) => [c.parm.key, c.parm.value]),
    )
    expect(valuesByName.get('spare_name#1')).toBe('A')
    expect(valuesByName.get('spare_name#2')).toBe('B')
    expect(valuesByName.get('spare_name#3')).toBe('C')
    const typeOf = (key: string) => parmCellsOf(layoutHoudiniParameters(templates(), { values: edited }))
      .find((c) => c.parm.key === key)?.parm.value
    expect(typeOf('spare_type#1')).toBe('geo')
    expect(typeOf('spare_type#2')).toBe('light')
    expect(typeOf('spare_type#3')).toBe('geo')

    // 4) 已展开副本再次进展开器保持幂等（不会被当模板二次展开）
    const once = expandMultiparmParms(templates(), edited)
    expect(expandMultiparmParms(once, edited).map((p) => p.key)).toEqual(once.map((p) => p.key))
  })
})

describe('multiparm 删除与持久化：只删当前份、最后一份不可删、保存重开还原', () => {
  it('删中间份只少那一份（后续各份前移）；最后一份拒绝删除且删除按钮禁用；保存重开还原', () => {
    // 3 份、各份不同值
    const saved3: Record<string, unknown> = {
      [multiparmCountKey(FOLDER)]: 3,
      [multiparmInstanceKey('spare_name', 1)]: 'A',
      [multiparmInstanceKey('spare_name', 2)]: 'B',
      [multiparmInstanceKey('spare_name', 3)]: 'C',
      [multiparmInstanceKey('spare_type', 1)]: 'geo',
      [multiparmInstanceKey('spare_type', 3)]: 'light',
    }
    // 保存 → 重开：份数与各份值原样还原
    const reopened = JSON.parse(JSON.stringify(saved3)) as Record<string, unknown>
    const reopenedRows = layoutHoudiniParameters(templates(), { values: reopened })
    expect(reopenedRows.find((r) => r.kind === 'folder-head' && r.folderType === 'multiparm')?.multiparm?.count).toBe(3)
    const reopenedNames = parmCellsOf(reopenedRows)
      .filter((c) => c.parm.key.startsWith('spare_name#'))
      .map((c) => c.parm.value)
    expect(reopenedNames).toEqual(['A', 'B', 'C'])

    // 删第 2 份：只删 B，C 前移到第 2 份
    const [parms2, v2] = removeMultiparmInstance(templates(), FOLDER, saved3, 2)
    expect(v2[multiparmCountKey(FOLDER)]).toBe(2)
    const rows2 = layoutHoudiniParameters(parms2, { values: v2 })
    const names2 = parmCellsOf(rows2)
      .filter((c) => c.parm.key.startsWith('spare_name#'))
      .map((c) => [c.parm.key, c.parm.value])
    expect(names2).toEqual([['spare_name#1', 'A'], ['spare_name#2', 'C']])
    const types2 = parmCellsOf(rows2)
      .filter((c) => c.parm.key.startsWith('spare_type#'))
      .map((c) => c.parm.value)
    expect(types2).toEqual(['geo', 'light'])

    // 删到只剩 1 份：再删被拒绝、份数不变、删除按钮不可用
    const [, v1] = removeMultiparmInstance(templates(), FOLDER, v2, 1)
    expect(v1[multiparmCountKey(FOLDER)]).toBe(1)
    const [parmsStill, vStill] = removeMultiparmInstance(templates(), FOLDER, v1, 1)
    expect(vStill[multiparmCountKey(FOLDER)]).toBe(1)
    const rowsStill = layoutHoudiniParameters(parmsStill, { values: vStill })
    expect(rowsStill.find((r) => r.kind === 'folder-head' && r.folderType === 'multiparm')?.multiparm).toMatchObject({
      count: 1, canAdd: true, canRemove: false,
    })
    const onlyRow = rowsStill.find((r) => r.kind === 'parm-row' && r.cells?.[0]?.parm.key === 'spare_name#1')
    expect(onlyRow?.multiparmInstance).toMatchObject({ index: 1, count: 1, first: true, canRemove: false })

    // 参数计划：multiparm 模板行登记 folder + 当前份数，且不污染控件 props
    const def = {
      name: 'trial',
      input_order: { required: [], optional: ['spare_name'] },
      input: {
        required: {},
        optional: {
          spare_name: ['STRING', { widget_type: 'STRING', folder: FOLDER, folderType: 'multiparm' }],
        },
      },
    }
    const planRow = planParamRows(def, { [multiparmCountKey(FOLDER)]: 3 })[0]
    expect(planRow.multiparm).toEqual({ folder: FOLDER, count: 3 })
    expect('folderType' in planRow.props).toBe(false)
    expect('multiparm' in planRow.props).toBe(false)

    // 编辑器接通：加/删按钮真实调用纯函数、最后一份绑定 disabled、布局吃 values
    const editor = readFileSync(resolve(process.cwd(), 'src/ui-HoudiniParamEditor.vue'), 'utf8')
    for (const hook of [
      'addMultiparmInstance(', 'removeMultiparmInstance(', 'values: props.values',
      'addMultiparm(row.multiparm.folder)', 'removeMultiparm(row.multiparmInstance.folder, row.multiparmInstance.index)',
      ':disabled="!row.multiparmInstance.canRemove"', 'hpe-row__del',
    ]) {
      expect(editor).toContain(hook)
    }
  })
})
