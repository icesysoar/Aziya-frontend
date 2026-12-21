// @vitest-environment node
// F03 布局保持：重载后节点位置/折叠/缩放/面板尺寸一致
// 走真实落盘/读回链路：serializeNodes → JSON → deserializeVueFlowWorkflow；
// normalizeWorkflowGroups；usePanelResize 读 localStorage；uiState.viewport。
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  F03_PANEL_SPECS,
  LAYOUT_ZOOM_MIN,
  LAYOUT_ZOOM_MAX,
  sanitizeCanvasViewport,
  clampPanelWidth,
  readPanelWidth,
  panelWidthsOf,
  captureLayoutKept,
  layoutDiffs,
} from './layout-keep-f03.ts'
import { serializeNodes, deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'
import { normalizeWorkflowGroups, GROUP_TOP_PAD } from './node-groups.ts'
import { usePanelResize } from './composable-use-panel-resize.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SRC = (f: string) => fs.readFileSync(path.join(HERE, f), 'utf8')

function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map<string, string>(Object.entries(init))
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
    removeItem: (k: string) => { m.delete(k) },
    dump: () => Object.fromEntries(m),
  }
}

function liveState() {
  const nodes = [
    { id: 'a', type: 'ArraySrc', position: { x: 120.5, y: -40 }, data: { nodeType: 'ArraySrc', title: 'A', collapsed: true, widgetValues: { n: 3 } } },
    { id: 'b', type: '数值运算', position: { x: 300, y: 218 }, data: { nodeType: '数值运算', title: 'B', width: 260, height: 140, sized: true } },
    { id: 'c', type: '合并', position: { x: 640, y: 420 }, data: { nodeType: '合并', title: 'C' } },
  ]
  const edges = [
    { id: 'e1', source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN', animated: false },
    { id: 'e2', source: 'b', target: 'c', sourceHandle: 'OUT', targetHandle: 'IN', animated: false },
  ]
  // 组框包住 b，且 b 顶边正好在 GROUP_TOP_PAD 下 → liftGroupTopsForHeader 幂等不动矩形
  const groups = [
    { id: 'g1', name: '组一', color: '#3b82f6', x: 260, y: 218 - GROUP_TOP_PAD, width: 360, height: 240, collapsed: true },
  ]
  const viewport = { x: -120, y: 64, zoom: 1.25 }
  const panelWidths: Record<string, number> = {
    'left-library': 293,
    'right-panel': 412,
    'settings-sidebar': 205,
  }
  return { nodes, edges, groups, viewport, panelWidths }
}

/** 模拟「保存 → 落盘 JSON → 重载 → 读回」整条链路（每步都走真实函数） */
function saveThenReload(st: ReturnType<typeof liveState>) {
  const groups0 = normalizeWorkflowGroups(st.groups)
  const doc = JSON.parse(JSON.stringify({
    version: 2,
    name: 'F03 布局保持',
    nodes: serializeNodes(st.nodes),
    edges: st.edges,
    groups: groups0,
    uiState: { mode: 'edit', subState: 'node', viewport: sanitizeCanvasViewport(st.viewport) },
  }))
  // 面板宽度：usePanelResize 在 pointerup 写的就是这些键
  const storageBefore = fakeStorage()
  for (const spec of F03_PANEL_SPECS) storageBefore.setItem(spec.storageKey, String(st.panelWidths[spec.id]))
  // 重载侧：读盘 JSON 已落成对象 → 反序列化 → 归一
  const loaded = deserializeVueFlowWorkflow(doc)
  const groupsAfter = normalizeWorkflowGroups(doc.groups, loaded.nodes)
  const viewportAfter = sanitizeCanvasViewport(doc.uiState.viewport)
  return { doc, groups0, storageBefore, loaded, groupsAfter, viewportAfter }
}

describe('F03 布局保持：重载后节点位置 / 折叠 / 缩放 / 面板尺寸一致', () => {
  it('视口清洗：缩放夹在 [0.2, 2.5]，与画布 minZoom/maxZoom 同范围', () => {
    expect(LAYOUT_ZOOM_MIN).toBe(0.2)
    expect(LAYOUT_ZOOM_MAX).toBe(2.5)
    expect(sanitizeCanvasViewport({ x: -120, y: 64, zoom: 1.25 })).toEqual({ x: -120, y: 64, zoom: 1.25 })
    expect(sanitizeCanvasViewport({ x: 0, y: 0, zoom: 0.05 })?.zoom).toBe(0.2)
    expect(sanitizeCanvasViewport({ x: 0, y: 0, zoom: 99 })?.zoom).toBe(2.5)
    expect(sanitizeCanvasViewport(null)).toBeNull()
    expect(sanitizeCanvasViewport({})).toBeNull()
    expect(sanitizeCanvasViewport({ x: 'a', y: 0, zoom: 1 })).toBeNull()
    expect(sanitizeCanvasViewport({ x: 0, y: 0, zoom: 0 })).toBeNull()
    expect(sanitizeCanvasViewport({ x: 0, y: 0, zoom: Number.NaN })).toBeNull()
  })

  it('节点位置 / 折叠 / 尺寸 / 连线：真实 serializeNodes → JSON → deserializeVueFlowWorkflow 后一致', () => {
    const st = liveState()
    const { loaded } = saveThenReload(st)
    const before = captureLayoutKept({ nodes: st.nodes, edges: st.edges })
    const after = captureLayoutKept({ nodes: loaded.nodes, edges: loaded.edges })
    expect(layoutDiffs(before, after)).toEqual([])
    expect(loaded.nodes[0].position).toEqual({ x: 120.5, y: -40 })
    expect((loaded.nodes[0] as any).data.collapsed).toBe(true)
    expect((loaded.nodes[1] as any).data.width).toBe(260)
    expect((loaded.nodes[1] as any).data.height).toBe(140)
  })

  it('分组（位置 + 折叠态）：真实 normalizeWorkflowGroups 往返不漂移', () => {
    const st = liveState()
    const { groups0, groupsAfter } = saveThenReload(st)
    expect(groups0[0].collapsed).toBe(true)
    const before = captureLayoutKept({ nodes: st.nodes, groups: groups0 })
    const after = captureLayoutKept({ nodes: st.nodes, groups: groupsAfter })
    expect(layoutDiffs(before, after)).toEqual([])
    expect(groupsAfter[0]).toMatchObject({ id: 'g1', name: '组一', x: 260, y: 180, width: 360, height: 240, collapsed: true })
  })

  it('整图往返：位置 + 折叠 + 缩放 + 面板宽度全部一致；落盘文档带 uiState.viewport', () => {
    const st = liveState()
    const r = saveThenReload(st)
    expect(r.doc.uiState.viewport).toEqual({ x: -120, y: 64, zoom: 1.25 })
    const before = captureLayoutKept({
      nodes: st.nodes, edges: st.edges, groups: r.groups0, viewport: st.viewport, storage: r.storageBefore,
    })
    const after = captureLayoutKept({
      nodes: r.loaded.nodes, edges: r.loaded.edges, groups: r.groupsAfter, viewport: r.viewportAfter, storage: r.storageBefore,
    })
    expect(layoutDiffs(before, after)).toEqual([])
    expect(after.panels).toEqual({ 'left-library': 293, 'right-panel': 412, 'settings-sidebar': 205 })
  })

  it('任一布局项变了都能被 layoutDiffs 指名报出（不是恒等空函数）', () => {
    const st = liveState()
    const r = saveThenReload(st)
    const base = captureLayoutKept({
      nodes: r.loaded.nodes, edges: r.loaded.edges, groups: r.groupsAfter, viewport: r.viewportAfter, storage: r.storageBefore,
    })
    const moved = captureLayoutKept({
      nodes: r.loaded.nodes.map((n: any) => (n.id === 'a' ? { ...n, position: { x: n.position.x + 1, y: n.position.y } } : n)),
      edges: r.loaded.edges, groups: r.groupsAfter, viewport: r.viewportAfter, storage: r.storageBefore,
    })
    expect(layoutDiffs(base, moved).join('\n')).toContain('节点 a')

    const collapsedOff = captureLayoutKept({
      nodes: r.loaded.nodes.map((n: any) => (n.id === 'a' ? { ...n, data: { ...n.data, collapsed: false } } : n)),
      edges: r.loaded.edges, groups: r.groupsAfter, viewport: r.viewportAfter, storage: r.storageBefore,
    })
    expect(layoutDiffs(base, collapsedOff).join('\n')).toContain('节点 a')

    const zoomed = captureLayoutKept({ nodes: r.loaded.nodes, edges: r.loaded.edges, groups: r.groupsAfter, viewport: { x: -120, y: 64, zoom: 2 }, storage: r.storageBefore })
    expect(layoutDiffs(base, zoomed).join('\n')).toContain('缩放')

    const groupFoldedOff = captureLayoutKept({
      nodes: r.loaded.nodes, edges: r.loaded.edges,
      groups: r.groupsAfter.map((g: any) => ({ ...g, collapsed: false })),
      viewport: r.viewportAfter, storage: r.storageBefore,
    })
    expect(layoutDiffs(base, groupFoldedOff).join('\n')).toContain('分组 g1')

    const storageLost = captureLayoutKept({
      nodes: r.loaded.nodes, edges: r.loaded.edges, groups: r.groupsAfter, viewport: r.viewportAfter,
      storage: fakeStorage(),
    })
    const lostDiffs = layoutDiffs(base, storageLost).join('\n')
    expect(lostDiffs).toContain('面板 left-library')
    expect(lostDiffs).toContain('面板 right-panel')
    expect(lostDiffs).toContain('面板 settings-sidebar')

    const vpLost = captureLayoutKept({ nodes: r.loaded.nodes, edges: r.loaded.edges, groups: r.groupsAfter, viewport: null, storage: r.storageBefore })
    expect(layoutDiffs(base, vpLost).join('\n')).toContain('缩放')
  })

  it('面板宽度：三种键与上下限/缺省对齐真实组件，readPanelWidth 夹取口径同 usePanelResize', () => {
    const specOf = (id: string) => F03_PANEL_SPECS.find((s) => s.id === id)!
    expect(specOf('left-library')).toMatchObject({ storageKey: 'alpha_node_library_width', min: 180, max: 420, defaultWidth: 240 })
    expect(specOf('right-panel')).toMatchObject({ storageKey: 'openaziya.right.panel.width.v1', min: 240, max: 640, defaultWidth: 320 })
    expect(specOf('settings-sidebar')).toMatchObject({ storageKey: 'alpha_settings_sidebar_w', min: 160, max: 280, defaultWidth: 180 })

    const left = SRC('ui-NodeLibraryPanel.vue')
    expect(left).toContain("const WIDTH_STORAGE_KEY = 'alpha_node_library_width'")
    expect(left).toContain(':default-width="240"')
    expect(left).toContain(':min-width="180"')
    expect(left).toContain(':max-width="420"')
    expect(left).toContain(':storage-key="WIDTH_STORAGE_KEY"')
    const right = SRC('ui-RightPanel.vue')
    expect(right).toContain("const PANEL_WIDTH_KEY = 'openaziya.right.panel.width.v1'")
    expect(right).toContain(':default-width="320"')
    expect(right).toContain(':min-width="240"')
    expect(right).toContain(':max-width="640"')
    expect(right).toContain(':storage-key="PANEL_WIDTH_KEY"')
    expect(SRC('SettingsModal.vue')).toContain("storageKey: 'alpha_settings_sidebar_w', min: 160, max: 280, defaultWidth: 180")
    expect(SRC('ui-SidePanel.vue')).toContain('usePanelResize({')

    const leftSpec = specOf('left-library')
    expect(clampPanelWidth(leftSpec, 293)).toBe(293)
    expect(clampPanelWidth(leftSpec, 999)).toBe(420)
    expect(clampPanelWidth(leftSpec, -5)).toBe(180)
    expect(clampPanelWidth(leftSpec, Number.NaN)).toBe(240)
    const storage = fakeStorage({ 'alpha_node_library_width': '293', 'openaziya.right.panel.width.v1': '999', 'alpha_settings_sidebar_w': 'abc' })
    expect(readPanelWidth(storage, leftSpec)).toBe(293)
    expect(panelWidthsOf(storage)).toEqual({ 'left-library': 293, 'right-panel': 640, 'settings-sidebar': 180 })
  })

  it('真 usePanelResize 读 localStorage：写过的宽度重挂载后还是它（重载读回最小证据）', () => {
    const prev = (globalThis as any).localStorage
    try {
      ;(globalThis as any).localStorage = fakeStorage({ 'alpha_node_library_width': '293', 'openaziya.right.panel.width.v1': '999', 'alpha_settings_sidebar_w': 'abc' })
      const left = usePanelResize({ storageKey: 'alpha_node_library_width', min: 180, max: 420, defaultWidth: 240 })
      const right = usePanelResize({ storageKey: 'openaziya.right.panel.width.v1', min: 240, max: 640, defaultWidth: 320 })
      const nav = usePanelResize({ storageKey: 'alpha_settings_sidebar_w', min: 160, max: 280, defaultWidth: 180 })
      expect(left.width.value).toBe(293)
      expect(right.width.value).toBe(640)
      expect(nav.width.value).toBe(180)
      // 非组件上下文调用 onBeforeUnmount 只会告警，不影响读回结果
      left.stop(); right.stop(); nav.stop()
    } finally {
      ;(globalThis as any).localStorage = prev
    }
  })

  it('缩放接线静态核对：uiState 保存 → 载图回放 → 画布 setViewport；监听视口变化回写 store', () => {
    const storage = SRC('wf-workflow-storage.ts')
    expect(storage).toContain("import { sanitizeCanvasViewport } from './layout-keep-f03.ts'")
    expect(storage).toContain('viewport: sanitizeCanvasViewport(ui.canvasViewport)')

    const ui = SRC('ui-store.ts')
    expect(ui).toContain('const canvasViewport = ref')
    expect(ui).toContain('function setCanvasViewport(')
    expect(ui).toContain('setCanvasViewport,')

    const tabs = SRC('use-workflow-tabs.ts')
    expect(tabs).toContain('viewport: ui.canvasViewport ?? null')
    expect(tabs).toContain('viewport: sanitizeCanvasViewport(remote.uiState.viewport)')
    expect(tabs).toContain('ui.setCanvasViewport(')

    const shell = SRC('ui-NodeEditorShell.vue')
    expect(shell).toContain('const vp = sanitizeCanvasViewport(g.ui?.viewport)')
    expect(shell).toContain('if (vp) (flow as any).setViewport?.(vp)')

    const canvas = SRC('node-canvas-panel.ts')
    expect(canvas).toContain('minZoom: 0.2')
    expect(canvas).toContain('maxZoom: 2.5')
    expect(canvas).toContain('fitViewOnInit: !appCanvasActive.value && !ui.canvasViewport')
    expect(canvas).toContain('ui.setCanvasViewport(flowViewport.value)')
    expect(canvas).toContain('const savedVp = sanitizeCanvasViewport(')
    expect(canvas).toContain('(flowInstance as any)?.setViewport?.(savedVp)')
  })
})
