// @vitest-environment jsdom
// houdini-cook-trigger.test.ts — 运行触发对齐 Houdini：无 ComfyUI 运行条，触发落在节点右键「算到这里」
import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { useContextMenu } from './composable-use-context-menu.ts'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

function makeHarness(initialNodes: any[], onRun: (opts?: any) => void) {
  const nodes = { value: initialNodes }
  const contexts: { value: { x?: number; y?: number; items: any[] } | null } = { value: null }
  const deps: Record<string, any> = {
    nodes,
    edges: { value: [] as any[] },
    groups: { value: [] as any[] },
    byCategory: { value: {} as Record<string, any> },
    contextMenu: contexts,
    setStatus: () => {}, pushHistory: () => {}, addGroup: () => {},
    onSetNodeColor: () => {}, onSetNodeShape: () => {}, onResetNode: () => {},
    onDuplicateNodes: () => {}, onConvertToSubgraph: () => {}, onCreateInstanceContainer: () => {},
    onUpdateBlueprint: () => {}, onReloadFromBlueprint: () => {}, onUnbundle: () => {},
    onExplodeContainer: () => {}, onToggleBlueprintLock: () => {},
    onToggleBypass: () => {}, onToggleNodeFlag: () => {}, onOpenNodePage: () => {},
    onFreezeNode: () => {}, onUnfreezeNode: () => {}, getLastResults: () => null, onRun,
    enterSubgraphFromEvent: () => {}, createGroupFromSelection: () => {},
    onInterfaceDisconnect: () => {}, alignSelection: () => {}, distributeHorizontally: () => {},
    autoLayout: () => {}, pasteClipboard: () => {}, pasteAtPointer: () => {},
    copySelection: () => {}, cutSelection: () => {}, flowPointAt: () => ({ x: 0, y: 0 }),
    getClipboard: () => null, onSave: () => {}, onSaveAsFile: () => {},
    onExportWorkflow: () => {}, onImportWorkflow: () => {},
  }
  const menu = useContextMenu(deps)
  const event = { preventDefault() {}, stopPropagation() {}, clientX: 10, clientY: 10 }
  return { menu, contexts, event }
}

function node(id: string, selected = false) {
  return { id, type: '测试节点', data: {}, selected }
}

describe('Houdini 运行触发：不再有 ComfyUI 运行条', () => {
  it('画布不挂载 RunButton / 不引运行条样式', () => {
    const src = read('src/node-canvas-panel.ts')
    expect(src).not.toContain('task-run-button')
    expect(src).not.toContain('h(RunButton')
    expect(src).not.toContain('ui-runbar.css')
    expect(src).not.toContain('alpha-runbar')
  })

  it('ComfyUI 运行条组件、样式、队列浮层、主菜单浮层已移除', () => {
    for (const rel of [
      'node-packages/task/core/task-run-button.ts',
      'src/ui-runbar.css',
      'src/ui-QueueDrawer.vue',
      'src/ui-TopMenuFull.vue',
    ]) {
      expect(fs.existsSync(path.join(ROOT, rel)), `${rel} 仍存在`).toBe(false)
    }
  })

  it('八态汇总计数只服务运行条，已随之移除（节点瓦片单态判据保留）', () => {
    expect(read('src/node-graph-status.ts')).not.toContain('summarizeNodeGraphStatuses')
    expect(read('src/node-graph-status.ts')).toContain('resolveNodeGraphStatus')
  })
})

describe('Houdini 运行触发：节点右键「算到这里」', () => {
  it('单选节点：算到这里 → onRun({ targetIds: [该节点] })', () => {
    const onRun = vi.fn()
    const n = node('n1', true)
    const { menu, contexts, event } = makeHarness([n], onRun)
    menu.onNodeContextMenu({ event, node: n })
    const item = contexts.value!.items.find((it: any) => it && /算到这里/.test(String(it.label)))
    expect(item, '右键菜单缺少「算到这里」').toBeTruthy()
    item.action()
    expect(onRun).toHaveBeenCalledWith({ targetIds: ['n1'] })
  })

  it('多选节点：算到这里 → onRun({ targetIds: 全部选中节点 })', () => {
    const onRun = vi.fn()
    const a = node('a', true)
    const b = node('b', true)
    const { menu, contexts, event } = makeHarness([a, b], onRun)
    menu.onNodeContextMenu({ event, node: a })
    const item = contexts.value!.items.find((it: any) => it && /算到这里/.test(String(it.label)))
    expect(item).toBeTruthy()
    item.action()
    expect(onRun).toHaveBeenCalledWith({ targetIds: ['a', 'b'] })
  })

  it('显示旗（输出节点）入口仍在菜单中', () => {
    const { menu, contexts, event } = makeHarness([node('n1', true)], () => {})
    menu.onNodeContextMenu({ event, node: node('n1', true) })
    expect(contexts.value!.items.some((it: any) => it && /输出节点（Display/.test(String(it.label)))).toBe(true)
  })
})
