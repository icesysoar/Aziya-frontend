// @vitest-environment node
// houdini-parameter-layout.test.ts — Houdini 21 Parameter Editor 唯一布局规则守门
import { describe, expect, it } from 'vitest'
import {
  buildHoudiniParameterFolders, layoutHoudiniParameters, houdiniParmHit,
  pruneEmptyFolders, type HoudiniParm,
} from './houdini-parameter-layout.ts'

const parms = (): HoudiniParm[] => [
  { key: 'mode', label: '模式', value: '手动', folder: 'Deformation', folderType: 'collapsible' },
  { key: 'ux', label: 'Up X', value: 0, folder: 'Deformation/Bend', folderType: 'collapsible', joinnext: true },
  { key: 'uy', label: 'Up Y', value: 1, folder: 'Deformation/Bend', joinnext: true },
  { key: 'uz', label: 'Up Z', value: 0, folder: 'Deformation/Bend' },
  { key: 'flag', label: 'Guess from Group', value: true, folder: 'Deformation', nolabel: true, joinnext: true },
  { key: 'grp', label: 'Group', value: '', folder: 'Deformation' },
  { key: 'bend', label: 'Bend', value: 0, folder: 'Params', folderType: 'tabs', folderGroup: 'Main' },
  { key: 'twist', label: 'Twist', value: 0, folder: 'Capture', folderType: 'tabs', folderGroup: 'Main' },
  { key: 'gone', label: '隐藏项', value: 1, hiddenwhen: true },
]

describe('Houdini 21 · 参数编辑器固定规则', () => {
  it('Folder 树按声明顺序建节点，hiddenwhen 不进树', () => {
    const tree = buildHoudiniParameterFolders(parms())
    expect(tree.map((n) => n.kind === 'folder' ? `${n.key}:${n.type}` : n.kind)).toEqual([
      'Deformation:collapsible', 'Params:tabs', 'Capture:tabs',
    ])
    const def = tree[0] as any
    expect(def.children.map((c: any) => c.key || c.parm.key)).toEqual(['mode', 'Deformation/Bend', 'flag', 'grp'])
    expect(def.children[1].children.map((c: any) => c.parm.key)).toEqual(['ux', 'uy', 'uz'])
  })

  it('joinnext 把相邻参数合进同一行（Up Vector 三格同排），nolabel 只关标签', () => {
    const rows = layoutHoudiniParameters(parms())
    const vector = rows.find((r) => r.kind === 'parm-row' && r.cells?.some((c) => c.parm.key === 'ux'))
    expect(vector?.cells?.map((c) => c.parm.key)).toEqual(['ux', 'uy', 'uz'])
    const checkbox = rows.find((r) => r.kind === 'parm-row' && r.cells?.some((c) => c.parm.key === 'flag'))
    expect(checkbox?.cells?.map((c) => [c.parm.key, c.showLabel])).toEqual([['flag', false], ['grp', true]])
  })

  it('相邻同组 Tabs 自动合页签组，只展开选中那个', () => {
    const rows = layoutHoudiniParameters(parms(), { activeTab: { Main: 'Capture' } })
    const group = rows.find((r) => r.folderGroup === 'Main')
    expect(group?.tabs).toEqual([{ key: 'Params', label: 'Params' }, { key: 'Capture', label: 'Capture' }])
    expect(rows.some((r) => r.cells?.some((c) => c.parm.key === 'twist'))).toBe(true)
    expect(rows.some((r) => r.cells?.some((c) => c.parm.key === 'bend'))).toBe(false)
  })

  it('折叠 Folder 只出头不出子行', () => {
    const rows = layoutHoudiniParameters(parms(), { collapsed: new Set(['Deformation']) })
    expect(rows.some((r) => r.key === 'Deformation' && r.collapsed)).toBe(true)
    expect(rows.some((r) => r.cells?.some((c) => c.parm.key === 'mode'))).toBe(false)
  })

  it('搜索保留树结构但裁掉无命中的 Folder 与行', () => {
    const rows = layoutHoudiniParameters(parms(), { filter: 'Up Y' })
    expect(rows.some((r) => r.key === 'Deformation')).toBe(true)
    expect(rows.some((r) => r.key === 'Deformation/Bend')).toBe(true)
    expect(rows.some((r) => r.cells?.map((c) => c.parm.key).join(',') === 'uy')).toBe(true)
    expect(rows.some((r) => r.cells?.some((c) => c.parm.key === 'mode'))).toBe(false)
    expect(rows.some((r) => r.folderGroup === 'Main')).toBe(false)
    expect(houdiniParmHit({ key: 'x', label: '城市', value: '北京' }, '北京')).toBe(true)
    expect(pruneEmptyFolders(parms(), layoutHoudiniParameters(parms()), 'zzz-no-hit')).toEqual([])
  })
})

describe('票10B · 折叠组头摘要值（header parm）', () => {
  it('折叠的组头带首个可见参数摘要「label: value」', () => {
    const rows = layoutHoudiniParameters(parms(), { collapsed: new Set(['Deformation']) })
    const head = rows.find((r) => r.key === 'Deformation')
    expect(head?.collapsed).toBe(true)
    expect(head?.summary, '折叠组头要带摘要').toBe('模式: 手动')
  })

  it('展开的组头不带摘要（摘要是折叠态的代偿读数）', () => {
    const rows = layoutHoudiniParameters(parms())
    const head = rows.find((r) => r.key === 'Deformation')
    expect(head?.collapsed).toBe(false)
    expect(head?.summary).toBeUndefined()
  })

  it('子层组折叠时摘要取自己子树的首参数（不是外层组的）', () => {
    const rows = layoutHoudiniParameters(parms(), { collapsed: new Set(['Deformation/Bend']) })
    const head = rows.find((r) => r.key === 'Deformation/Bend')
    expect(head?.summary).toBe('Up X: 0')
  })

  it('multiparm 组不叠加摘要（份数读数已由 multiparm 徽章承担）', () => {
    const mp: HoudiniParm[] = [
      { key: 'spare_name', label: '名称', value: 'box', control: 'text', folder: '备用输入', folderType: 'multiparm' },
    ]
    const rows = layoutHoudiniParameters(mp, { values: {}, collapsed: new Set(['备用输入']) })
    const head = rows.find((r) => r.key === '备用输入')
    expect(head?.folderType).toBe('multiparm')
    expect(head?.summary, 'multiparm 组不出摘要').toBeUndefined()
  })

  it('空值参数的摘要只出 label，不留悬空冒号', () => {
    const list: HoudiniParm[] = [
      { key: 'grp', label: 'Group', value: '', folder: 'D', folderType: 'collapsible' },
      { key: 'x', label: 'X', value: 1, folder: 'D' },
    ]
    const rows = layoutHoudiniParameters(list, { collapsed: new Set(['D']) })
    expect(rows.find((r) => r.key === 'D')?.summary).toBe('Group')
  })

  it('搜索时摘要取子树内首个命中参数；prune 行为不变', () => {
    const rows = layoutHoudiniParameters(parms(), { collapsed: new Set(['Deformation']), filter: 'Up Y' })
    const head = rows.find((r) => r.key === 'Deformation')
    expect(head?.summary, '摘要要跟着搜索命中走').toBe('Up Y: 1')
    // prune 不受影响：无命中的组头仍被裁
    expect(rows.some((r) => r.folderGroup === 'Main')).toBe(false)
    expect(pruneEmptyFolders(parms(), layoutHoudiniParameters(parms()), 'zzz-no-hit')).toEqual([])
  })

  it('子树全隐藏/无参数的组不出摘要', () => {
    const list: HoudiniParm[] = [
      { key: 'gone', label: '隐藏项', value: 1, folder: 'D', folderType: 'collapsible', hiddenwhen: true },
    ]
    const rows = layoutHoudiniParameters(list, { collapsed: new Set(['D']) })
    expect(rows.find((r) => r.key === 'D')?.summary).toBeUndefined()
  })
})
