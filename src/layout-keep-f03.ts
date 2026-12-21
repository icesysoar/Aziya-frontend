// F03 布局保持：重载后节点位置 / 折叠 / 缩放 / 面板尺寸一致
// 纯数据层，零 Vue 依赖；真实落盘/读回链路在测试里用 serializeNodes / deserializeVueFlowWorkflow /
// normalizeWorkflowGroups / usePanelResize 实跑，本模块只放判据与快照比较。
export const LAYOUT_ZOOM_MIN = 0.2
export const LAYOUT_ZOOM_MAX = 2.5

export interface CanvasViewportLike {
  x: number
  y: number
  zoom: number
}

/** 视口清洗：x/y/zoom 必须都是有限数字、zoom>0，缩放夹到画布 minZoom~maxZoom。坏值回 null（不猜）。 */
export function sanitizeCanvasViewport(raw: unknown): CanvasViewportLike | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  if (typeof v.x !== 'number' || typeof v.y !== 'number' || typeof v.zoom !== 'number') return null
  if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.zoom)) return null
  if (v.zoom <= 0) return null
  return {
    x: v.x,
    y: v.y,
    zoom: Math.max(LAYOUT_ZOOM_MIN, Math.min(LAYOUT_ZOOM_MAX, v.zoom)),
  }
}

export interface PanelWidthSpec {
  id: 'left-library' | 'right-panel' | 'settings-sidebar'
  storageKey: string
  min: number
  max: number
  defaultWidth: number
}

/**
 * 三种面板宽度的存储键 / 上下限 / 缺省值 —— 必须与真实组件一致：
 *  - 左栏节点库：ui-NodeLibraryPanel.vue 的 WIDTH_STORAGE_KEY + SidePanel props
 *  - 右栏属性栏：ui-RightPanel.vue 的 PANEL_WIDTH_KEY + SidePanel props
 *  - 设置导航栏：SettingsModal.vue 的 usePanelResize 参数
 * 测试逐项对源码断言，漂了就红。
 */
export const F03_PANEL_SPECS: PanelWidthSpec[] = [
  { id: 'left-library', storageKey: 'alpha_node_library_width', min: 180, max: 420, defaultWidth: 240 },
  { id: 'right-panel', storageKey: 'openaziya.right.panel.width.v1', min: 240, max: 640, defaultWidth: 320 },
  { id: 'settings-sidebar', storageKey: 'alpha_settings_sidebar_w', min: 160, max: 280, defaultWidth: 180 },
]

export interface StorageLike {
  getItem(key: string): string | null
}

export function clampPanelWidth(spec: PanelWidthSpec, width: number): number {
  const w = Number.isFinite(width) ? width : spec.defaultWidth
  return Math.max(spec.min, Math.min(spec.max, w))
}

/** 与 composable-use-panel-resize.ts 的 read() 同口径：parseInt，NaN 回缺省，越界夹取。 */
export function readPanelWidth(storage: StorageLike | null | undefined, spec: PanelWidthSpec): number {
  try {
    const raw = storage ? storage.getItem(spec.storageKey) : null
    const w = parseInt(String(raw ?? ''), 10)
    if (!Number.isNaN(w)) return clampPanelWidth(spec, w)
  } catch {
    /* 读不出来回缺省 */
  }
  return clampPanelWidth(spec, spec.defaultWidth)
}

export function panelWidthsOf(storage: StorageLike | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const spec of F03_PANEL_SPECS) out[spec.id] = readPanelWidth(storage, spec)
  return out
}

function numOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

export function nodeCollapsedOf(n: unknown): boolean {
  const x = n as { data?: { collapsed?: unknown }; collapsed?: unknown } | null
  return x?.data?.collapsed === true || x?.collapsed === true
}

export interface LayoutNodeView {
  id: string
  x: number
  y: number
  collapsed: boolean
  width: number
  height: number
}

export interface LayoutGroupView {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  collapsed: boolean
}

export interface LayoutKeepSnapshot {
  nodes: LayoutNodeView[]
  groups: LayoutGroupView[]
  edges: string[]
  viewport: CanvasViewportLike | null
  panels: Record<string, number>
}

export interface LayoutKeepInput {
  nodes?: unknown
  edges?: unknown
  groups?: unknown
  viewport?: unknown
  storage?: StorageLike | null
}

function layoutNodeView(n: any): LayoutNodeView {
  return {
    id: String(n?.id ?? ''),
    x: numOr(n?.position?.x, 0),
    y: numOr(n?.position?.y, 0),
    collapsed: nodeCollapsedOf(n),
    // 节点尺寸只认落盘的 data.width/height（useNodeResize 写入、serializeNodes 落盘）
    width: numOr(n?.data?.width, 0),
    height: numOr(n?.data?.height, 0),
  }
}

function layoutGroupView(g: any): LayoutGroupView {
  return {
    id: String(g?.id ?? ''),
    name: String(g?.name ?? ''),
    x: numOr(g?.x, 0),
    y: numOr(g?.y, 0),
    width: numOr(g?.width, 0),
    height: numOr(g?.height, 0),
    collapsed: g?.collapsed === true,
  }
}

function edgeKey(e: any): string {
  return `${e?.id ?? ''}:${e?.source ?? ''}->${e?.target ?? ''}:${e?.sourceHandle ?? ''}->${e?.targetHandle ?? ''}`
}

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** 抓一份「布局快照」：节点位置/折叠/尺寸、分组矩形与折叠、连线、视口缩放、三块面板宽度。 */
export function captureLayoutKept(input: LayoutKeepInput): LayoutKeepSnapshot {
  const nodes = (Array.isArray(input.nodes) ? input.nodes : []).map(layoutNodeView).sort(byId)
  const groups = (Array.isArray(input.groups) ? input.groups : []).map(layoutGroupView).sort(byId)
  const edges = (Array.isArray(input.edges) ? input.edges : []).map(edgeKey).sort()
  return {
    nodes,
    groups,
    edges,
    viewport: sanitizeCanvasViewport(input.viewport),
    panels: panelWidthsOf(input.storage),
  }
}

/** 比较「改前 / 重载后」两份布局快照；空数组 = 全部一致，否则逐条指名哪项变了。 */
export function layoutDiffs(before: LayoutKeepSnapshot, after: LayoutKeepSnapshot): string[] {
  const diffs: string[] = []

  const bNodes = new Map(before.nodes.map((n) => [n.id, n] as const))
  const aNodes = new Map(after.nodes.map((n) => [n.id, n] as const))
  for (const [id, b] of bNodes) {
    const a = aNodes.get(id)
    if (!a) { diffs.push(`节点 ${id} 丢失`); continue }
    if (b.x !== a.x || b.y !== a.y) diffs.push(`节点 ${id} 位置变了: (${b.x}, ${b.y}) → (${a.x}, ${a.y})`)
    if (b.collapsed !== a.collapsed) diffs.push(`节点 ${id} 折叠态变了: ${b.collapsed} → ${a.collapsed}`)
    if (b.width !== a.width || b.height !== a.height) diffs.push(`节点 ${id} 尺寸变了: ${b.width}x${b.height} → ${a.width}x${a.height}`)
  }
  for (const id of aNodes.keys()) if (!bNodes.has(id)) diffs.push(`节点 ${id} 多出来了`)

  const bGroups = new Map(before.groups.map((g) => [g.id, g] as const))
  const aGroups = new Map(after.groups.map((g) => [g.id, g] as const))
  for (const [id, b] of bGroups) {
    const a = aGroups.get(id)
    if (!a) { diffs.push(`分组 ${id} 丢失`); continue }
    if (b.name !== a.name) diffs.push(`分组 ${id} 名称变了: ${b.name} → ${a.name}`)
    if (b.x !== a.x || b.y !== a.y) diffs.push(`分组 ${id} 位置变了: (${b.x}, ${b.y}) → (${a.x}, ${a.y})`)
    if (b.width !== a.width || b.height !== a.height) diffs.push(`分组 ${id} 尺寸变了: ${b.width}x${b.height} → ${a.width}x${a.height}`)
    if (b.collapsed !== a.collapsed) diffs.push(`分组 ${id} 折叠态变了: ${b.collapsed} → ${a.collapsed}`)
  }
  for (const id of aGroups.keys()) if (!bGroups.has(id)) diffs.push(`分组 ${id} 多出来了`)

  if (before.edges.join('|') !== after.edges.join('|')) diffs.push(`连线不一致: ${before.edges.length} 条 → ${after.edges.length} 条`)

  const bv = before.viewport
  const av = after.viewport
  if (!bv && !av) {
    /* 两边都没有视口：一致 */
  } else if (!bv || !av) {
    diffs.push(`缩放视口缺失: ${bv ? '重载后为空' : '改前为空'}`)
  } else if (bv.x !== av.x || bv.y !== av.y || bv.zoom !== av.zoom) {
    diffs.push(`缩放/平移变了: (${bv.x}, ${bv.y}, ${bv.zoom}) → (${av.x}, ${av.y}, ${av.zoom})`)
  }

  const panelIds = new Set([...Object.keys(before.panels), ...Object.keys(after.panels)])
  for (const id of panelIds) {
    if (before.panels[id] !== after.panels[id]) diffs.push(`面板 ${id} 宽度变了: ${before.panels[id]} → ${after.panels[id]}`)
  }
  return diffs
}
