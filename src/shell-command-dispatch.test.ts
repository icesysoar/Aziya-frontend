// @vitest-environment jsdom
// shell-command-dispatch.test.ts — 命令总表 → 组件内处理器查表全覆盖与分发行为等价
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { SHELL_COMMANDS } from './shell-command-registry.ts'
import * as dragKeys from './composable-use-drag-and-keys.ts'

function setup(overrides: Record<string, any> = {}) {
    const nodes = ref<any[]>([
        { id: 'n1', type: 'a', position: { x: 10, y: 20 }, data: {}, selected: true },
        { id: 'n2', type: 'b', position: { x: 30, y: 40 }, data: {}, selected: false },
    ])
    const edges = ref<any[]>([])
    const flowViewport = ref<any>({ x: 5, y: 6, zoom: 1 })
    const contextMenu = ref<any>(null)
    const showFullMenu = ref<boolean>(false)
    const isRunning = ref<boolean>(false)
    const queuePanelOpen = ref<boolean>(false)
    const queueDrawerTab = ref<string>('active')
    let clipboard: any[] = []
    const calls: Record<string, any[]> = {}
    const spy = (name: string) => (...args: any[]) => { (calls[name] ||= []).push(args) }
    const deps: any = {
        nodes, edges,
        setStatus: spy('setStatus'),
        pushHistory: spy('pushHistory'),
        onUndo: spy('onUndo'), onRedo: spy('onRedo'), onDuplicateNodes: spy('onDuplicateNodes'),
        onSave: spy('onSave'), onLoad: spy('onLoad'), onExportApi: spy('onExportApi'),
        onRun: spy('onRun'), onCancelRun: spy('onCancelRun'),
        onExportWorkflow: spy('onExportWorkflow'), onResetView: spy('onResetView'), onClear: spy('onClear'),
        onToggleBypassViaKey: spy('onToggleBypassViaKey'), onToggleFlipH: spy('onToggleFlipH'),
        autoLayout: spy('autoLayout'), onToggleWireValues: spy('onToggleWireValues'),
        onRotateInputConnections: spy('onRotateInputConnections'),
        getNodeDef: () => null, canConnect: () => true, onConnect: spy('onConnect'),
        createGroupFromSelection: spy('createGroupFromSelection'),
        onInterfaceDisconnect: spy('onInterfaceDisconnect'),
        flowViewport,
        flowInstance: { setViewport: spy('setViewport') },
        flowPointAt: () => ({ x: 0, y: 0 }), pointerAnchor: () => null,
        openTabMenu: spy('openTabMenu'),
        contextMenu, showFullMenu, isRunning, queuePanelOpen, queueDrawerTab,
        getClipboard: () => clipboard,
        setClipboard: (v: any[]) => { clipboard = v },
        ...overrides,
    }
    const inst: any = dragKeys.useDragAndKeys(deps)
    const press = (key: string, opts: { ctrl?: boolean; shift?: boolean; alt?: boolean; code?: string } = {}) => {
        const ev: any = {
            key, code: opts.code, ctrlKey: !!opts.ctrl, metaKey: false, shiftKey: !!opts.shift, altKey: !!opts.alt,
            target: undefined, preventDefault: vi.fn(), stopPropagation: vi.fn(),
        }
        inst.onKeyDown(ev)
        return ev
    }
    return { inst, deps, nodes, edges, flowInstance: deps.flowInstance, calls, press, refs: { contextMenu, showFullMenu, isRunning, queuePanelOpen, queueDrawerTab }, getClipboard: () => clipboard }
}

describe('总表命令处理器全覆盖', () => {
    it('commandHandlers 覆盖 SHELL_COMMANDS 全部 id 且集合完全相等（缺一条判红）', () => {
        const { inst } = setup()
        expect(inst.commandHandlers).toBeTruthy()
        const shellIds = SHELL_COMMANDS.map((c) => c.id).sort()
        const handlerIds = Object.keys(inst.commandHandlers).sort()
        expect(shellIds.length).toBe(SHELL_COMMANDS.length)
        expect(handlerIds).toEqual(shellIds)
        for (const id of shellIds) expect(typeof inst.commandHandlers[id], id).toBe('function')
    })

    it('导出的 COMMAND_HANDLER_IDS 与总表 id 集合一致', () => {
        const declared = (dragKeys as any).COMMAND_HANDLER_IDS
        expect(Array.isArray(declared)).toBe(true)
        expect([...declared].sort()).toEqual(SHELL_COMMANDS.map((c) => c.id).sort())
    })
})

describe('按命令总表查表分发的行为等价', () => {
    it('Ctrl+C 复制选中节点；Ctrl+V 粘贴并 pushHistory', () => {
        const { press, calls, nodes, getClipboard } = setup()
        press('c', { ctrl: true })
        expect(getClipboard().length).toBe(1)
        expect(calls.setStatus[0][0]).toContain('已复制 1 个节点')
        press('v', { ctrl: true })
        expect(nodes.value.length).toBe(3)
        expect(calls.pushHistory).toHaveLength(1)
    })

    it('Ctrl+D 复制选中节点并 pushHistory', () => {
        const { press, calls } = setup()
        press('d', { ctrl: true })
        expect(calls.onDuplicateNodes[0][0]).toEqual(['n1'])
        expect(calls.pushHistory).toHaveLength(1)
    })

    it('撤销 / 重做 / 保存 / 导出 / 载入 / 运行 / 打组 各走原回调', () => {
        const { press, calls } = setup()
        press('z', { ctrl: true })
        press('z', { ctrl: true, shift: true })
        press('s', { ctrl: true })
        press('s', { ctrl: true, shift: true })
        press('o', { ctrl: true })
        press('enter', { ctrl: true })
        press('g')
        for (const name of ['onUndo', 'onRedo', 'onSave', 'onExportApi', 'onLoad', 'onRun', 'createGroupFromSelection']) {
            expect(calls[name], name).toHaveLength(1)
        }
    })

    it('缩放：Ctrl+= / Ctrl+- / Ctrl+0 与单键 0 均按旧公式调 setViewport', () => {
        const { press, calls, refs } = setup()
        press('=', { ctrl: true })
        expect(calls.setViewport[0][0]).toEqual({ x: 5, y: 6, zoom: 1.1 })
        expect(calls.setStatus[0][0]).toBe('缩放: 110%')
        press('-', { ctrl: true })
        expect(calls.setViewport[1][0]).toEqual({ x: 5, y: 6, zoom: 0.9 })
        press('0', { ctrl: true })
        expect(calls.setViewport[2][0]).toEqual({ x: 0, y: 0, zoom: 1 })
        press('0')
        expect(calls.setViewport[3][0]).toEqual({ x: 0, y: 0, zoom: 1 })
        expect(refs.queuePanelOpen.value).toBe(false)
    })

    it('Space 运行/停止切换、Shift+R 旋转输入连接', () => {
        const { press, calls, refs } = setup()
        press(' ', { code: 'Space' })
        expect(calls.onRun).toHaveLength(1)
        refs.isRunning.value = true
        press(' ', { code: 'Space' })
        expect(calls.onCancelRun).toHaveLength(1)
        press('R', { shift: true })
        expect(calls.onRotateInputConnections).toHaveLength(1)
    })

    it('Escape 依次关右键菜单 / 全量菜单 / 队列面板，最后取消选中', () => {
        const { press, refs, nodes } = setup()
        refs.contextMenu.value = { x: 1 }
        press('escape')
        expect(refs.contextMenu.value).toBeNull()
        expect(nodes.value[0].selected).toBe(true)
        refs.showFullMenu.value = true
        press('escape')
        expect(refs.showFullMenu.value).toBe(false)
        refs.queuePanelOpen.value = true
        press('escape')
        expect(refs.queuePanelOpen.value).toBe(false)
        press('escape')
        expect(nodes.value.every((n: any) => !n.selected)).toBe(true)
    })

    it('单键命令：Delete / Tab / M / H / V / W / 1 / 3 / 4 / Y / J', () => {
        const { press, calls, nodes, refs } = setup()
        press('h')
        expect(calls.onToggleFlipH).toHaveLength(1)
        press('v')
        expect(nodes.value.find((n: any) => n.id === 'n1').data.flippedV).toBe(true)
        press('w', { shift: true })
        expect(calls.onToggleWireValues).toHaveLength(1)
        press('m')
        expect(calls.onToggleBypassViaKey).toHaveLength(1)
        press('tab')
        expect(calls.openTabMenu).toHaveLength(1)
        press('y')
        expect(calls.setStatus.some((a: any[]) => String(a[0]).includes('按住 Y'))).toBe(true)
        press('j')
        expect(calls.setStatus.some((a: any[]) => String(a[0]).includes('按住 J'))).toBe(true)
        press('1')
        expect(refs.queueDrawerTab.value).toBe('active')
        expect(refs.queuePanelOpen.value).toBe(true)
        press('3')
        expect(refs.queueDrawerTab.value).toBe('failed')
        press('4')
        expect(refs.queuePanelOpen.value).toBe(false)
        press('delete')
        expect(nodes.value.map((n: any) => n.id)).toEqual(['n2'])
        expect(calls.pushHistory).toHaveLength(1)
    })

    it('Shift+L 排布全部 / L 排布选中后 pushHistory；Ctrl+F 全览；Ctrl+E 导出；Ctrl+Delete 清空', () => {
        const { press, calls, nodes } = setup()
        press('l', { shift: true })
        expect(calls.pushHistory).toHaveLength(1)
        press('l')
        expect(calls.pushHistory).toHaveLength(2)
        expect(nodes.value.some((n: any) => n.selected)).toBe(true)
        press('f', { shift: true })
        press('e', { ctrl: true })
        press('delete', { ctrl: true })
        press('f')
        expect(calls.onResetView).toHaveLength(2)
        expect(calls.onExportWorkflow).toHaveLength(1)
        expect(calls.onClear).toHaveLength(1)
    })
})

describe('Houdini 导航热键与删除脚本（R6 / R4）', () => {
    it('Alt+← / Alt+→ / ` 由总表命中并经窗口事件分发', () => {
        const { press } = setup()
        const seen: string[] = []
        const listen = (e: Event) => seen.push(e.type)
        const types = ['alpha-nav-history-back', 'alpha-nav-history-forward', 'alpha-nav-quick-view']
        for (const t of types) window.addEventListener(t, listen)
        try {
            press('ArrowLeft', { alt: true })
            press('ArrowRight', { alt: true })
            press('`', { code: 'Backquote' })
            // 裸方向键不命中；按住 Alt 的旧单键 f 也不命中
            press('ArrowLeft')
            press('f', { alt: true })
            expect(seen).toEqual(types)
        } finally {
            for (const t of types) window.removeEventListener(t, listen)
        }
    })

    it('删除选中节点执行删除脚本：状态条带上脚本结果；报错时报 warn 且不吞原因', () => {
        const { press, calls, nodes: outNodes } = setup()
        outNodes.value = [
            { id: 'n1', type: 'a', position: { x: 0, y: 0 }, selected: true, data: { title: '甲', widgetValues: { x: 2 }, deleteScript: "ch('x') + 1" } },
            { id: 'n2', type: 'b', position: { x: 30, y: 0 }, selected: true, data: { title: '乙', widgetValues: {}, deleteScript: "ch('other/x')" } },
        ]
        press('delete')
        expect(outNodes.value.length).toBe(0)
        const last = calls.setStatus.at(-1)
        expect(last[0]).toContain('已删除 2 个节点')
        expect(last[0]).toContain('删除脚本 → 甲=3')
        expect(last[0]).toContain('乙失败')
        expect(last[1]).toBe('warn')
    })
})
