// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { useContextMenu } from './composable-use-context-menu.ts'

function makeMenu({ withHistory = true } = {}) {
  const node: { id: string; type: string; data: Record<string, any> } = {
    id: 'bp_ref_1', type: '容器',
    data: {
      blueprintId: 'bp_demo', blueprintName: '演示蓝图', locked: true, bpVersion: 3,
      bpPinned: { version: 1, nodes: [{ id: 'old1' }] },
      bpUpgrade: { from: 1, to: 3, changes: ['新增节点'] },
      bpLatest: { version: 3, nodes: [{ id: 'new3' }] },
      subgraph: { version: 3, nodes: [{ id: 'new3' }] },
    },
  }
  if (withHistory) {
    node.data.bpAssetVersion = '1.2.0'
    node.data.bpHistory = [
      { version: 1, assetVersion: '1.0.0', content: { version: 1, nodes: [{ id: 'old1' }] } },
      { version: 2, assetVersion: '1.1.0', content: { version: 2, nodes: [{ id: 'mid2' }] } },
      { version: 3, assetVersion: '1.2.0', content: { version: 3, nodes: [{ id: 'new3' }] } },
    ]
  }
  const contexts: { value: { items: any[] } | null } = { value: null }
  const status: Array<{ text: string; kind: string }> = []
  const deps = {
    nodes: { value: [node] }, edges: { value: [] }, groups: { value: [] }, byCategory: { value: {} },
    contextMenu: contexts,
    setStatus: (text: string, kind: string) => status.push({ text, kind }),
    pushHistory: () => {}, addGroup: () => {}, onSetNodeColor: () => {}, onSetNodeShape: () => {},
    onResetNode: () => {}, onDuplicateNodes: () => {}, onConvertToSubgraph: () => {},
    onCreateInstanceContainer: () => {}, onUpdateBlueprint: () => {}, onReloadFromBlueprint: () => {},
    onUnbundle: () => {}, onExplodeContainer: () => {}, onToggleBlueprintLock: () => {},
    onToggleBypass: () => {}, onToggleNodeFlag: () => {}, onOpenNodePage: () => {},
    onFreezeNode: () => {}, onUnfreezeNode: () => {}, getLastResults: () => null, onRun: () => {},
    enterSubgraphFromEvent: () => {}, createGroupFromSelection: () => {}, onInterfaceDisconnect: () => {},
    alignSelection: () => {}, distributeHorizontally: () => {}, autoLayout: () => {},
    pasteClipboard: () => {}, pasteAtPointer: () => {}, copySelection: () => {}, cutSelection: () => {},
    flowPointAt: () => ({ x: 0, y: 0 }), getClipboard: () => null,
    onSave: () => {}, onSaveAsFile: () => {}, onExportWorkflow: () => {}, onImportWorkflow: () => {},
  }
  const menu = useContextMenu(deps)
  menu.onNodeContextMenu({ event: { preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }, node })
  return { node, items: (contexts.value?.items || []).filter(Boolean), status }
}

function flatLabels(items: any[]): any[] {
  return items.flatMap((it) => [it.label, ...(Array.isArray(it.submenu) ? flatLabels(it.submenu.filter(Boolean)) : [])])
}

describe('M4-d 历史版本右键回退', () => {
  it('列出任意历史语义版本，且不重复列已由旧版快照覆盖的那一项', () => {
    const labels = flatLabels(makeMenu().items)
    expect(labels.some((l) => String(l).includes('回退到 v1（只读旧版快照）'))).toBe(true)
    expect(labels.some((l) => String(l).includes('1.1.0（历史版本 v2，只读）'))).toBe(true)
    expect(labels.filter((l) => String(l).includes('1.0.0'))).toHaveLength(0)
    expect(labels.filter((l) => String(l).includes('1.2.0'))).toHaveLength(0)
  })

  it('点历史版本项回退到对应版本内容并给出成功提示', () => {
    const { node, items, status } = makeMenu()
    const item = items.find((it) => String(it.label || '').includes('1.1.0'))
    expect(item).toBeTruthy()
    item.action()
    expect(node.data.bpVersion).toBe(2)
    expect(node.data.bpAssetVersion).toBe('1.1.0')
    expect(node.data.subgraph.nodes[0].id).toBe('mid2')
    expect(node.data.bpRolledBack).toBe(true)
    expect(status.at(-1)?.kind).toBe('success')
  })

  it('升级完成后升级提示清掉，历史版本回退项依然可用', () => {
    const { node, items } = makeMenu()
    const up = items.find((it) => String(it.label || '').startsWith('升级到 v3'))
    expect(up).toBeTruthy()
    up.action()
    expect(node.data.bpUpgrade).toBe(null)
    const ctx: { value: { items: any[] } | null } = { value: null }
    const m = useContextMenu({
      nodes: { value: [node] }, edges: { value: [] }, groups: { value: [] }, byCategory: { value: {} },
      contextMenu: ctx, setStatus: () => {}, pushHistory: () => {},
      onSetNodeColor: () => {}, onSetNodeShape: () => {}, onConvertToSubgraph: () => {},
    })
    m.onNodeContextMenu({ event: { preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }, node })
    const labels = flatLabels((ctx.value?.items || []).filter(Boolean))
    expect(labels.some((l) => String(l).includes('1.1.0（历史版本 v2，只读）'))).toBe(true)
  })

  it('老蓝图无 bpHistory 时仍保留原单份快照回退，不报错', () => {
    const labels = flatLabels(makeMenu({ withHistory: false }).items)
    expect(labels.some((l) => String(l).includes('回退到 v1（只读旧版快照）'))).toBe(true)
    expect(labels.some((l) => String(l).includes('历史版本'))).toBe(false)
  })
})
