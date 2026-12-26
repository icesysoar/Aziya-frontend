// @vitest-environment jsdom
// context-menu-command-source.test.ts — 右键菜单命令来源与改前逐项对齐验收
import { describe, expect, it } from 'vitest'
import { buildCommandMenuItems, commandMenuName, commandShortcutHint, useContextMenu } from './composable-use-context-menu.ts'
import { SHELL_COMMANDS, getCommand } from './shell-command-registry.ts'
import { keymapDisplay } from './node-canvas-keymap.ts'

type NodeLike = { id: string; type: string; data: Record<string, any>; selected?: boolean }

function makeHarness(initialNodes: NodeLike[] = []) {
  const nodes = { value: initialNodes }
  const edges = { value: [] as any[] }
  const groups = { value: [] as any[] }
  const byCategory = { value: {} as Record<string, any> }
  const contexts: { value: { x?: number; y?: number; items: any[] } | null } = { value: null }
  const deps: Record<string, any> = {
    nodes, edges, groups, byCategory, contextMenu: contexts,
    setStatus: () => {}, pushHistory: () => {}, addGroup: () => {},
    onSetNodeColor: () => {}, onSetNodeShape: () => {}, onResetNode: () => {},
    onDuplicateNodes: () => {}, onConvertToSubgraph: () => {}, onCreateInstanceContainer: () => {},
    onUpdateBlueprint: () => {}, onReloadFromBlueprint: () => {}, onUnbundle: () => {},
    onExplodeContainer: () => {}, onToggleBlueprintLock: () => {},
    onToggleBypass: () => {}, onToggleNodeFlag: () => {}, onOpenNodePage: () => {},
    onFreezeNode: () => {}, onUnfreezeNode: () => {}, getLastResults: () => null, onRun: () => {},
    enterSubgraphFromEvent: () => {}, createGroupFromSelection: () => {},
    onInterfaceDisconnect: () => {}, alignSelection: () => {}, distributeHorizontally: () => {},
    autoLayout: () => {}, pasteClipboard: () => {}, pasteAtPointer: () => {},
    copySelection: () => {}, cutSelection: () => {}, flowPointAt: () => ({ x: 0, y: 0 }),
    getClipboard: () => null, onSave: () => {}, onSaveAsFile: () => {},
    onExportWorkflow: () => {}, onImportWorkflow: () => {},
  }
  const menu = useContextMenu(deps)
  const event = { preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }
  return { menu, nodes, edges, contexts, event }
}

function node(id: string, data: Record<string, any> = {}, selected = false): NodeLike {
  return { id, type: '测试节点', data, selected }
}

// 条目列表：分隔线记为 '-'，保证分组/顺序逐项可比
function labelList(items: any[]): string[] {
  return items.map((it) => (it === null || it === undefined ? '-' : String(it.label)))
}

describe('右键菜单改前逐项对齐（label / 分组 / 顺序）', () => {
  it('节点单选：条目 label 列表与分隔符顺序 100% 一致', () => {
    const n = node('n1')
    const { menu, contexts, event } = makeHarness([n])
    menu.onNodeContextMenu({ event, node: n })
    expect(labelList(contexts.value!.items)).toEqual([
      '复制 (Ctrl+C)',
      '剪切 (Ctrl+X)',
      '删除 (Delete)',
      '颜色',
      '形状',
      '存为蓝图（这颗）',
      '转换为实例子图（只收进本页）',
      '算到这里（连同它的上游）',
      '忽略 (Bypass)',
      '锁定（运行锁 Lock）',
      '静音（在图上但不参与计算 Template）',
      '设为输出节点（Display：跑图停在这颗）',
      '冻结（把上次结果定在这颗节点上）',
      '打开节点页（在画布左侧展开内容）',
      '重命名',
      '克隆 (Ctrl+D)',
      '重置（颜色/忽略/参数回默认）',
    ])
  })

  it('节点多选：条目 label 列表与分隔符顺序 100% 一致', () => {
    const a = node('a', {}, true)
    const b = node('b', {}, true)
    const { menu, contexts, event } = makeHarness([a, b])
    menu.onNodeContextMenu({ event, node: a })
    expect(labelList(contexts.value!.items)).toEqual([
      '复制 (2) (Ctrl+C)',
      '剪切 (2) (Ctrl+X)',
      '删除 (2) (Delete)',
      '颜色',
      '形状',
      '存为蓝图（选中的 2 颗）',
      '打组（把选中的 2 颗圈起来）',
      '算到这里 (2 颗及其上游)',
      '忽略 (2)',
      '锁定（运行锁 Lock）',
      '静音（在图上但不参与计算 Template）',
      '设为输出节点（Display：跑图停在这颗）',
      '冻结（把上次结果定在这颗节点上）',
      '打开节点页（在画布左侧展开内容）',
      '重命名 (2 颗，只能改一颗)',
      '克隆 (2) (Ctrl+D)',
      '重置（颜色/忽略/参数回默认）',
    ])
  })

  it('节点容器：子图入口/解散项出现位置与顺序 100% 一致', () => {
    const n = node('c1', { subgraph: { nodes: [], inputs: [] } })
    const { menu, contexts, event } = makeHarness([n])
    menu.onNodeContextMenu({ event, node: n })
    expect(labelList(contexts.value!.items)).toEqual([
      '进入子图编辑',
      '复制 (Ctrl+C)',
      '剪切 (Ctrl+X)',
      '删除 (Delete)',
      '颜色',
      '形状',
      '存为蓝图（这颗）',
      '转换为实例子图（只收进本页）',
      '暴露内部参数',
      '解散这个子图（里面的节点放回这一页）',
      '算到这里（连同它的上游）',
      '忽略 (Bypass)',
      '锁定（运行锁 Lock）',
      '静音（在图上但不参与计算 Template）',
      '设为输出节点（Display：跑图停在这颗）',
      '冻结（把上次结果定在这颗节点上）',
      '打开节点页（在画布左侧展开内容）',
      '重命名',
      '克隆 (Ctrl+D)',
      '重置（颜色/忽略/参数回默认）',
    ])
  })

  it('节点产物：产物四项 + 分隔线位置 100% 一致', () => {
    const n = node('p1', { widgetValues: { last_video: 'out.png' } })
    const { menu, contexts, event } = makeHarness([n])
    menu.onNodeContextMenu({ event, node: n })
    expect(labelList(contexts.value!.items)).toEqual([
      '在浏览器中打开产物',
      '复制保存路径',
      '重新归档到输出目录',
      '清除节点上的产物',
      '-',
      '复制 (Ctrl+C)',
      '剪切 (Ctrl+X)',
      '删除 (Delete)',
      '颜色',
      '形状',
      '存为蓝图（这颗）',
      '转换为实例子图（只收进本页）',
      '算到这里（连同它的上游）',
      '忽略 (Bypass)',
      '锁定（运行锁 Lock）',
      '静音（在图上但不参与计算 Template）',
      '设为输出节点（Display：跑图停在这颗）',
      '冻结（把上次结果定在这颗节点上）',
      '打开节点页（在画布左侧展开内容）',
      '重命名',
      '克隆 (Ctrl+D)',
      '重置（颜色/忽略/参数回默认）',
    ])
  })

  it('连线右键：条目与顺序 100% 一致', () => {
    const a = node('a', { title: 'A' })
    const b = node('b', { title: 'B' })
    const { menu, edges, contexts, event } = makeHarness([a, b])
    edges.value = [{ id: 'e1', source: 'a', target: 'b' }]
    menu.onEdgeContextMenu({ event, edge: edges.value[0] })
    expect(labelList(contexts.value!.items)).toEqual(['断开连线 (Delete)', '选中两端节点', '只断开这一条'])
  })

  it('空白右键（无选区）：条目 label 列表与分隔符顺序 100% 一致', () => {
    const { menu, contexts, event } = makeHarness([node('a')])
    menu.onPaneContextMenu({ event })
    expect(labelList(contexts.value!.items)).toEqual([
      '添加节点',
      '添加图',
      '粘贴 (Ctrl+V)',
      '排布 (L)',
      '自动布局 (Shift+L)',
      '对齐与布局 ▸',
      '位置书签',
      '-',
      '另存为 (导出文件)',
      '导出文档 (JSON)',
      '导入文档 (JSON)',
    ])
    const layout = contexts.value!.items.find((it: any) => it && it.label === '对齐与布局 ▸')
    expect(labelList(layout.submenu)).toEqual([
      '左对齐',
      '水平居中',
      '右对齐',
      '顶对齐',
      '垂直居中',
      '底对齐',
      '-',
      '水平等距分布',
      '自动布局',
    ])
  })

  it('空白右键（2 颗选区）：选区组、分隔线位置与顺序 100% 一致', () => {
    const a = node('a', {}, true)
    const b = node('b', {}, true)
    const { menu, contexts, event } = makeHarness([a, b])
    menu.onPaneContextMenu({ event })
    expect(labelList(contexts.value!.items)).toEqual([
      '算到这里（选中的 2 颗及其上游）',
      '忽略（选中的 2 颗）',
      '打组（把选中的 2 颗圈起来）',
      '-',
      '添加节点',
      '添加图',
      '粘贴 (Ctrl+V)',
      '排布 (L)',
      '自动布局 (Shift+L)',
      '对齐与布局 ▸',
      '位置书签',
      '-',
      '另存为 (导出文件)',
      '导出文档 (JSON)',
      '导入文档 (JSON)',
    ])
  })

  it('空白右键（1 颗选区）：不出现打组项，顺序 100% 一致', () => {
    const a = node('a', {}, true)
    const { menu, contexts, event } = makeHarness([a])
    menu.onPaneContextMenu({ event })
    expect(labelList(contexts.value!.items)).toEqual([
      '算到这里（选中的 1 颗及其上游）',
      '忽略（选中的 1 颗）',
      '-',
      '添加节点',
      '添加图',
      '粘贴 (Ctrl+V)',
      '排布 (L)',
      '自动布局 (Shift+L)',
      '对齐与布局 ▸',
      '位置书签',
      '-',
      '另存为 (导出文件)',
      '导出文档 (JSON)',
      '导入文档 (JSON)',
    ])
  })
})

describe('右键菜单命令来源 = SHELL_COMMANDS 总表', () => {
  it('命令菜名单名与快捷键提示从总表按 id 派生', () => {
    expect(commandMenuName('copy')).toBe('复制')
    expect(commandMenuName('cut')).toBe('剪切')
    expect(commandMenuName('paste')).toBe('粘贴')
    expect(commandMenuName('deleteSelected')).toBe('删除')
    expect(commandMenuName('duplicate')).toBe('克隆')
    expect(commandMenuName('group')).toBe('打组')
    expect(commandMenuName('autoLayout')).toBe('自动布局')
    expect(commandShortcutHint('copy')).toBe('Ctrl+C')
    expect(commandShortcutHint('cut')).toBe('Ctrl+X')
    expect(commandShortcutHint('paste')).toBe('Ctrl+V')
    expect(commandShortcutHint('deleteSelected')).toBe('Delete')
    expect(commandShortcutHint('duplicate')).toBe('Ctrl+D')
    expect(commandShortcutHint('group')).toBe('G')
    expect(commandShortcutHint('autoLayout')).toBe('Shift+L')
    expect(commandShortcutHint('autoLayoutSelected')).toBe('L')
    expect(commandShortcutHint('armLayoutMode')).toBe('A')
    expect(commandShortcutHint('armBoxSelect')).toBe('S')
  })

  it('节点剪贴板场景：label / disabled / commandId 由总表生成', () => {
    const one = buildCommandMenuItems('node-clipboard', { selectedCount: 1, multi: false })
    expect(one.map((it) => it.label)).toEqual(['复制 (Ctrl+C)', '剪切 (Ctrl+X)', '删除 (Delete)'])
    expect(one.map((it) => (it as any).commandId)).toEqual(['copy', 'cut', 'deleteSelected'])
    expect(one.every((it) => it.disabled === false)).toBe(true)
    const two = buildCommandMenuItems('node-clipboard', { selectedCount: 2, multi: true })
    expect(two.map((it) => it.label)).toEqual(['复制 (2) (Ctrl+C)', '剪切 (2) (Ctrl+X)', '删除 (2) (Delete)'])
    const zero = buildCommandMenuItems('node-clipboard', { selectedCount: 0, multi: false })
    expect(zero.every((it) => it.disabled === true)).toBe(true)
  })

  it('克隆/打组/粘贴/自动布局场景：label 与可见性不变', () => {
    expect(buildCommandMenuItems('node-duplicate', { selectedCount: 1, multi: false }).map((it) => it.label)).toEqual(['克隆 (Ctrl+D)'])
    expect(buildCommandMenuItems('node-duplicate', { selectedCount: 3, multi: true }).map((it) => it.label)).toEqual(['克隆 (3) (Ctrl+D)'])
    expect(buildCommandMenuItems('node-group', { selectedCount: 1, multi: false }).map((it) => it.label)).toEqual(['转换为实例子图（只收进本页）'])
    expect(buildCommandMenuItems('node-group', { selectedCount: 2, multi: true }).map((it) => it.label)).toEqual(['打组（把选中的 2 颗圈起来）'])
    expect(buildCommandMenuItems('pane-group', { selectedCount: 1 }).map((it) => it.label)).toEqual([])
    expect(buildCommandMenuItems('pane-group', { selectedCount: 2 }).map((it) => it.label)).toEqual(['打组（把选中的 2 颗圈起来）'])
    const pasteReady = buildCommandMenuItems('pane-paste', { clipboard: ['x'] })
    expect(pasteReady.map((it) => it.label)).toEqual(['粘贴 (Ctrl+V)'])
    expect(pasteReady[0].disabled).toBe(false)
    const pasteEmpty = buildCommandMenuItems('pane-paste', { clipboard: null })
    expect(pasteEmpty[0].disabled).toBe(true)
    const layoutOff = buildCommandMenuItems('pane-auto-layout', { nodeCount: 0 })
    expect(layoutOff.map((it) => it.label)).toEqual(['排布 (L)', '自动布局 (Shift+L)'])
    expect(layoutOff[0].disabled).toBe(true)
    const layoutOn = buildCommandMenuItems('pane-auto-layout', { nodeCount: 2 })
    expect(layoutOn[0].disabled).toBe(false)
  })

  it('菜单命令名称与快捷键页 label 差集 = 0（名字统一来源）', () => {
    const items = [
      ...buildCommandMenuItems('node-clipboard', { selectedCount: 2, multi: true }),
      ...buildCommandMenuItems('node-duplicate', { selectedCount: 2, multi: true }),
      ...buildCommandMenuItems('node-group', { selectedCount: 2, multi: true }),
      ...buildCommandMenuItems('pane-group', { selectedCount: 2 }),
      ...buildCommandMenuItems('pane-paste', { clipboard: null }),
      ...buildCommandMenuItems('pane-auto-layout', { nodeCount: 1 }),
    ]
    const commandIds = items.map((it) => (it as any).commandId).filter(Boolean) as string[]
    const commandIdsInRegistry = new Set(SHELL_COMMANDS.map((c) => c.id))
    const rows = keymapDisplay()
    const pageActions = new Set(rows.map((r) => r.action))
    const pageNames = new Set(rows.map((r) => r.desc))
    expect(commandIds.filter((id) => !commandIdsInRegistry.has(id))).toEqual([])
    expect(commandIds.filter((id) => !pageActions.has(id))).toEqual([])
    const menuNames = new Set(commandIds.map((id) => getCommand(id)!.label))
    expect([...menuNames].filter((name) => !pageNames.has(name))).toEqual([])
    for (const row of rows.filter((r) => commandIds.includes(r.action))) {
      expect(row.desc).toBe(getCommand(row.action)!.label)
    }
  })

  it('菜单实际渲染走 buildCommandMenuItems（无第二份字面量命令名）', () => {
    const n1 = node('n1', {}, true)
    const n2 = node('n2', {}, true)
    const { menu, contexts, event } = makeHarness([n1, n2])
    menu.onNodeContextMenu({ event, node: n1 })
    const items = contexts.value!.items
    for (const id of ['copy', 'cut', 'deleteSelected', 'duplicate']) {
      const hit = items.find((it) => it && (it as any).commandId === id)
      expect(hit, id).toBeTruthy()
    }
    expect(items.find((it) => it && (it as any).commandId === 'group')).toBeTruthy()
  })
})
