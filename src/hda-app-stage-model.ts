/**
 * hda-app-stage-model.ts — 参数页「真应用布局舞台」的纯函数树模型。
 *
 * 唯一布局真源 = ui.appLayout（与应用模式 AppDockLayout 同一个 dockview serialize() JSON）。
 * 本模块只做两件事：
 *   1. 把 dockview 树按现行序列化规则解析成舞台矩形（branch 轴向按深度交替：根 HORIZONTAL，深 1 VERTICAL；
 *      与 dockview-core _deserializeNode 的 orthogonal(orientation) 递推一致，不读 node.orientation 字段）。
 *   2. 对树做纯函数编辑（分隔条尺寸 / 激活标签 / 两模块换位 / 合并标签），返回带 __aziyaLayoutVersion 的新快照，
 *      由调用方写回 ui.setAppLayout（锁定预设同时写 layoutAside）。绝不改节点旧预览槽位字段、绝不造合成节点 id。
 */
import {
  APP_LAYOUT_VERSION,
  withLayoutVersion,
  readZoneRecord,
  withZoneRecord,
  type ZoneRecord,
} from './core-zone-record.ts'

export interface StageRect { x: number; y: number; w: number; h: number }

export interface StageLeafItem {
  key: string
  path: number[]
  leaf: Record<string, any>
  rect: StageRect
  views: string[]
  activeView: string
}

export interface StageSashItem {
  key: string
  branchPath: number[]
  index: number
  /** x = 竖分隔条（调左右宽），y = 横分隔条（调上下高） */
  axis: 'x' | 'y'
  /** 分隔线在模型坐标里的位置（axis==='x' 时为 x 坐标，axis==='y' 时为 y 坐标） */
  pos: number
  /** 分隔线垂直方向跨度 */
  crossStart: number
  crossSpan: number
  /** 该分支沿主轴的模型总跨度（用于把屏幕拖动距离换算成 size 权重） */
  branchSpan: number
}

export interface StageGeometry {
  width: number
  height: number
  leaves: StageLeafItem[]
  sashes: StageSashItem[]
}

export const STAGE_DEFAULT_WIDTH = 1180
export const STAGE_DEFAULT_HEIGHT = 714

export function panelIdOfNodeId(nodeId: string): string {
  return `panel:${nodeId}`
}

export function nodeIdOfPanelId(pid: unknown): string {
  const s = String(pid ?? '')
  return s.startsWith('panel:') ? s.slice(6) : s
}

function cloneTree<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

export function layoutRootOf(appLayout: unknown): Record<string, any> | null {
  const root = (appLayout as any)?.grid?.root
  if (!root || typeof root !== 'object') return null
  if (root.type === 'branch' && Array.isArray(root.data)) return root
  if (root.type === 'leaf') return { type: 'branch', data: [root] }
  return null
}

export function stageModelSize(appLayout: unknown): { width: number; height: number } {
  const g = (appLayout as any)?.grid || {}
  const w = Number(g.width)
  const h = Number(g.height)
  return {
    width: Number.isFinite(w) && w > 0 ? w : STAGE_DEFAULT_WIDTH,
    height: Number.isFinite(h) && h > 0 ? h : STAGE_DEFAULT_HEIGHT,
  }
}

function positiveSize(raw: unknown): number {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

export function computeStageGeometry(appLayout: unknown): StageGeometry {
  const { width, height } = stageModelSize(appLayout)
  const root = layoutRootOf(appLayout)
  const leaves: StageLeafItem[] = []
  const sashes: StageSashItem[] = []
  if (!root) return { width, height, leaves, sashes }

  const walk = (node: Record<string, any>, path: number[], rect: StageRect, depth: number): void => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'leaf') {
      const views = (Array.isArray(node.data?.views) ? node.data.views : []).map((v: unknown) => String(v))
      const activeRaw = String(node.data?.activeView ?? '')
      const activeView = views.includes(activeRaw) ? activeRaw : (views[0] || '')
      leaves.push({
        key: path.join('/'),
        path,
        leaf: node,
        rect,
        views,
        activeView,
      })
      return
    }
    if (node.type !== 'branch' || !Array.isArray(node.data) || !node.data.length) return
    const axis: 'x' | 'y' = depth % 2 === 0 ? 'x' : 'y'
    const kids = node.data as Record<string, any>[]
    const raws = kids.map((k) => positiveSize(k?.size))
    const posRaws = raws.filter((r) => r > 0)
    const fallback = posRaws.length ? posRaws.reduce((a, b) => a + b, 0) / posRaws.length : 1
    const weights = raws.map((r) => (r > 0 ? r : fallback))
    const sumW = weights.reduce((a, b) => a + b, 0) || 1
    const totalSpan = axis === 'x' ? rect.w : rect.h
    const crossStart = axis === 'x' ? rect.y : rect.x
    const crossSpan = axis === 'x' ? rect.h : rect.w

    // 先铺当前分支的兄弟矩形，并先登记当前层分隔条（同层分隔条排在子层之前）
    let cursor = axis === 'x' ? rect.x : rect.y
    const kidRects: StageRect[] = []
    for (let i = 0; i < kids.length; i++) {
      const span = i === kids.length - 1
        ? Math.max(0, (axis === 'x' ? rect.x + rect.w : rect.y + rect.h) - cursor)
        : (totalSpan * weights[i]) / sumW
      const kr: StageRect = axis === 'x'
        ? { x: cursor, y: rect.y, w: span, h: rect.h }
        : { x: rect.x, y: cursor, w: rect.w, h: span }
      kidRects.push(kr)
      cursor += span
    }
    for (let i = 0; i < kids.length - 1; i++) {
      const boundary = axis === 'x' ? kidRects[i].x + kidRects[i].w : kidRects[i].y + kidRects[i].h
      sashes.push({
        key: `${path.join('/')}@${i}`,
        branchPath: path,
        index: i,
        axis,
        pos: boundary,
        crossStart,
        crossSpan,
        branchSpan: totalSpan,
      })
    }
    for (let i = 0; i < kids.length; i++) walk(kids[i], [...path, i], kidRects[i], depth + 1)
  }

  walk(root, [], { x: 0, y: 0, w: width, h: height }, 0)
  return { width, height, leaves, sashes }
}

function nodeAtPath(root: any, path: number[]): any {
  let cur = root
  for (const idx of path) {
    if (!cur || cur.type !== 'branch' || !Array.isArray(cur.data)) return null
    cur = cur.data[idx]
  }
  return cur || null
}

function parentBranchOf(root: any, childPath: number[]): { branch: any; index: number } | null {
  if (!childPath.length) return null
  const branch = nodeAtPath(root, childPath.slice(0, -1))
  if (!branch || branch.type !== 'branch' || !Array.isArray(branch.data)) return null
  const index = childPath[childPath.length - 1]
  if (index < 0 || index >= branch.data.length) return null
  return { branch, index }
}

function finalizeLayout(layout: Record<string, any>): Record<string, any> {
  const versioned = withLayoutVersion(layout, APP_LAYOUT_VERSION)
  const existingZones = readZoneRecord(layout)
  const present = new Set<string>()
  const collect = (n: any) => {
    if (!n) return
    if (n.type === 'leaf') for (const v of n.data?.views || []) present.add(String(v))
    if (n.type === 'branch' && Array.isArray(n.data)) for (const c of n.data) collect(c)
  }
  collect(versioned.grid?.root)
  const zones: ZoneRecord = {}
  for (const [k, z] of Object.entries(existingZones)) if (present.has(k)) zones[k] = z
  return withZoneRecord(versioned, zones)
}

/** 确保 layout 的 panels 字典里每个 panel:<nodeId> 都有 dockview 面板描述符（新增面板用） */
function ensurePanelDescriptor(layout: any, pid: string, title: string): void {
  if (!layout.panels || typeof layout.panels !== 'object') layout.panels = {}
  if (!layout.panels[pid]) {
    layout.panels[pid] = {
      id: pid,
      contentComponent: 'node-panel',
      params: { nodeId: nodeIdOfPanelId(pid) },
      title,
    }
  }
}

/** 分隔条拖拽：调整同一分支下 index 与 index+1 两个兄弟槽位的 size，保持总和不变（只动尺寸、不动拓扑） */
export function resizeStageSash(
  appLayout: unknown,
  branchPath: number[],
  index: number,
  deltaModelPx: number,
  branchSpanModelPx: number,
): Record<string, any> | null {
  const next = cloneTree(appLayout) as Record<string, any>
  const root = next.grid?.root
  const branch = nodeAtPath(root, branchPath)
  if (!branch || branch.type !== 'branch' || !Array.isArray(branch.data)) return null
  const a = branch.data[index]
  const b = branch.data[index + 1]
  if (!a || !b || !Number.isFinite(deltaModelPx)) return null
  const allRaw = (branch.data as any[]).map((c) => positiveSize(c?.size))
  const posSum = allRaw.reduce((x, y) => x + y, 0)
  const avg = posSum > 0 ? posSum / allRaw.length : 1
  const allW = allRaw.map((r) => (r > 0 ? r : avg))
  const totalWeights = allW.reduce((x, y) => x + y, 0) || 1
  const baseA = allW[index]
  const baseB = allW[index + 1]
  const span = branchSpanModelPx > 0 ? branchSpanModelPx : totalWeights
  // 子 size 权重/模型像素 = 分支全部子权重总和 / 分支模型主轴跨度（不是相邻两个的 size 之和）
  const deltaSize = (deltaModelPx / span) * totalWeights
  const minEach = Math.min((baseA + baseB) * 0.15, 40)
  let newA = baseA + deltaSize
  if (newA < minEach) newA = minEach
  if (newA > baseA + baseB - minEach) newA = baseA + baseB - minEach
  const newB = baseA + baseB - newA
  a.size = Math.round(newA * 100) / 100
  b.size = Math.round(newB * 100) / 100
  return finalizeLayout(next)
}

/** 切换 leaf 内激活标签：写 activeView（与应用模式 tab 切换同一个字段） */
export function setStageActiveView(appLayout: unknown, leafPath: number[], viewId: string): Record<string, any> | null {
  const next = cloneTree(appLayout) as Record<string, any>
  const leaf = nodeAtPath(next.grid?.root, leafPath)
  if (!leaf || leaf.type !== 'leaf' || !Array.isArray(leaf.data?.views)) return null
  const views = leaf.data.views.map(String)
  if (!views.includes(String(viewId))) return null
  leaf.data.views = views
  leaf.data.activeView = String(viewId)
  if (leaf.data.id != null) next.activeGroup = String(leaf.data.id)
  return finalizeLayout(next)
}

/**
 * 交换两个模块槽位的内容（leaf.data 互换，槽位 size 留在原位置 —— 列宽不被换位带跑）。
 * 纯交换引用位置，不改变任何分支层级深度（dockview 按深度定轴向，绝不因此翻转子树）。
 */
export function swapStageLeaves(appLayout: unknown, pathA: number[], pathB: number[]): Record<string, any> | null {
  if (pathA.join('/') === pathB.join('/')) return null
  const next = cloneTree(appLayout) as Record<string, any>
  const root = next.grid?.root
  const a = nodeAtPath(root, pathA)
  const b = nodeAtPath(root, pathB)
  if (!a || !b || a.type !== 'leaf' || b.type !== 'leaf') return null
  const dataA = a.data
  a.data = b.data
  b.data = dataA
  return finalizeLayout(next)
}

/** 把源模块的视图移入目标模块标签页（可选插入到某个 view 之前）；源 leaf 空则摘除该 leaf，保留单子分支不翻轴 */
export function mergeStageViews(
  appLayout: unknown,
  viewIds: string[],
  fromLeafPath: number[],
  toLeafPath: number[],
  beforeViewId?: string | null,
): Record<string, any> | null {
  const moving = viewIds.map(String).filter(Boolean)
  if (!moving.length) return null
  if (fromLeafPath.join('/') === toLeafPath.join('/')) return null
  const next = cloneTree(appLayout) as Record<string, any>
  const root = next.grid?.root
  const from = nodeAtPath(root, fromLeafPath)
  const to = nodeAtPath(root, toLeafPath)
  if (!from || !to || from.type !== 'leaf' || to.type !== 'leaf') return null
  const fromViews: string[] = ((from.data.views || []) as unknown[]).map((v) => String(v))
  const actual = moving.filter((v) => fromViews.includes(v))
  if (!actual.length) return null

  from.data.views = fromViews.filter((v) => !actual.includes(v))
  const fromSet: string[] = from.data.views
  if (!fromSet.includes(String(from.data.activeView))) from.data.activeView = fromSet[0] || ''

  const toViews: string[] = ((to.data.views || []) as unknown[]).map((v) => String(v)).filter((v) => !actual.includes(v))
  let insertAt = toViews.length
  if (beforeViewId != null) {
    const idx = toViews.indexOf(String(beforeViewId))
    if (idx >= 0) insertAt = idx
  }
  toViews.splice(insertAt, 0, ...actual)
  to.data.views = toViews
  to.data.activeView = actual[0]
  if (to.data.id != null) next.activeGroup = String(to.data.id)
  for (const v of actual) ensurePanelDescriptor(next, v, next.panels?.[v]?.title || nodeIdOfPanelId(v))

  if (!fromSet.length) {
    const loc = parentBranchOf(root, fromLeafPath)
    if (loc) loc.branch.data.splice(loc.index, 1)
    // 清理因此变空的空分支（不并单层子分支，只删 0 子的空壳，避免改变存活节点的深度）
    const pruneEmpty = (n: any): boolean => {
      if (!n || n.type !== 'branch' || !Array.isArray(n.data)) return false
      n.data = n.data.filter((c: any) => {
        if (c?.type === 'branch') pruneEmpty(c)
        return !(c?.type === 'branch' && Array.isArray(c.data) && c.data.length === 0)
      })
      return n.data.length === 0
    }
    pruneEmpty(root)
  }
  return finalizeLayout(next)
}

/**
 * 当 ui.appLayout 为空（该图从未进过应用态）时，用**当前图真实节点**生成初始应用布局：
 * 按声明 zone 或画布位置分列，写标准 dockview 树 + 面板描述符，绝不生成合成假 id。
 */
export function buildInitialStageLayout(
  nodes: Array<{ id: unknown; type?: unknown; data?: Record<string, unknown> }>,
  opts: { width?: number; height?: number; titles?: Record<string, string>; zonesById?: Record<string, string> } = {},
): Record<string, any> {
  const width = opts.width && opts.width > 0 ? Math.round(opts.width) : STAGE_DEFAULT_WIDTH
  const height = opts.height && opts.height > 0 ? Math.round(opts.height) : STAGE_DEFAULT_HEIGHT
  const clean = nodes.filter((n) => n && n.id != null && String(n.id) !== '')
  const seen = new Set<string>()
  const unique = clean.filter((n) => { const id = String(n.id); if (seen.has(id)) return false; seen.add(id); return true })

  // 分成最多 3 列：优先声明的 zone 分组（left/center/right），其余按顺序补进当前最少的列
  const cols: Array<{ zone: string; items: typeof unique }> = [
    { zone: 'left', items: [] },
    { zone: 'center', items: [] },
    { zone: 'right', items: [] },
  ]
  const rest: typeof unique = []
  for (const n of unique) {
    const z = opts.zonesById?.[String(n.id)]
    if (z === 'left' || z === 'right') cols[z === 'left' ? 0 : 2].items.push(n)
    else if (z === 'center' || z === 'bottom') cols[1].items.push(n)
    else rest.push(n)
  }
  for (const n of rest) {
    const minLen = Math.min(...cols.map((c) => c.items.length))
    const target = cols.find((c) => c.items.length === minLen)!
    target.items.push(n)
  }
  let activeCols = cols.filter((c) => c.items.length > 0)
  if (!activeCols.length) activeCols = [{ zone: 'center', items: [] }]

  let leafSeq = 100
  const colSizes = activeCols.length === 3 ? [280, Math.max(200, width - 280 - 400), 400] : activeCols.map(() => Math.round(width / activeCols.length))
  const sumW = colSizes.reduce((a, b) => a + b, 0)
  const zones: ZoneRecord = {}
  const panels: Record<string, any> = {}

  const rootData = activeCols.map((col, ci) => {
    const leafH = Math.round(height / col.items.length)
    const kids = col.items.map((n, ki) => {
      const nodeId = String(n.id)
      const pid = panelIdOfNodeId(nodeId)
      const title = opts.titles?.[nodeId] || String(n.data?.title || '') || String(n.type || nodeId)
      panels[pid] = { id: pid, contentComponent: 'node-panel', params: { nodeId }, title }
      zones[pid] = (col.zone === 'left' || col.zone === 'right' ? col.zone : (col.zone === 'bottom' ? 'center' : 'center')) as ZoneRecord[string]
      return {
        type: 'leaf',
        data: { views: [pid], activeView: pid, id: String(leafSeq++) },
        size: ki === col.items.length - 1 ? undefined : leafH,
      }
    }).map((l) => ({ ...l, size: l.size ?? Math.max(40, height - leafH * (col.items.length - 1)) }))
    return {
      type: 'branch',
      data: kids,
      size: colSizes[ci] ? Math.round((colSizes[ci] / sumW) * width) : undefined,
    }
  })

  const base = {
    grid: { width, height, orientation: 'HORIZONTAL', root: { type: 'branch', data: rootData } },
    panels,
    activeGroup: String((rootData[0]?.data?.[0] as any)?.data?.id || '100'),
  }
  return withZoneRecord(withLayoutVersion(base, APP_LAYOUT_VERSION), zones)
}
