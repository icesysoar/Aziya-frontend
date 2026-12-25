/**
 * canvas-edit-actions-f02.ts — F02 编辑操作自动化复现层（纯数据、零 Vue、零 IO）。
 *
 * 目的：把节点图画布上 20 个固定编辑动作中**已存在的能力**做成可自动复现的纯状态转移，
 * 供单测 / 自动化脚本在无 Electron 环境下驱动整条编辑链；不在数据层之外另造第二套画布判据。
 *
 * 复用（不重写）：
 *   · 分组几何/成员/折叠隐藏 → node-groups.ts（groupHull / makeGroup / groupMemberIds / collapsedHiddenNodeIds）
 *   · 重名让位             → node-title.ts（uniqueNodeTitle）
 *   · 缩放范围             → 与 node-canvas-panel.ts VueFlow minZoom=0.2 / maxZoom=2.5 同值
 *
 * 缺口：无（「注释」由 C3 注释对象 src/node-comments.ts 补上，数据与画布渲染均已落地）。
 */
import {
  type NodeGroup,
  groupHull,
  makeGroup,
  collapsedHiddenNodeIds,
} from './node-groups.ts'
import { type NodeComment, makeComment, normalizeWorkflowComments } from './node-comments.ts'
import { uniqueNodeTitle, nodeTitleOf } from './node-title.ts'

export interface EditNode {
  id: string
  type: string
  position: { x: number; y: number }
  data: Record<string, any>
  selected?: boolean
  width?: number
  height?: number
  dimensions?: { width?: number; height?: number }
  [k: string]: any
}

export interface EditEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string
  targetHandle?: string
  selected?: boolean
  [k: string]: any
}

export interface EditViewport {
  x: number
  y: number
  zoom: number
}

export interface EditState {
  nodes: EditNode[]
  edges: EditEdge[]
  groups: NodeGroup[]
  /** C3 注释对象：与 nodes/edges/groups 并列，不是节点（不进 cook、不可连线） */
  comments: NodeComment[]
  viewport: EditViewport
  clipboard: EditNode[]
}

export const GRAPH_ZOOM_MIN = 0.2
export const GRAPH_ZOOM_MAX = 2.5

/** 提示词固定枚举：F02 20 个默认编辑动作 */
export const F02_ACTION_NAMES = [
  '新建', '删除', '复制', '粘贴', '连线', '断线', '选择', '框选', '移动', '缩放',
  '对齐', '折叠', '展开', '注释', '分组', '解组', '搜索定位', '跳到节点', '重命名', '导出图',
] as const
export type F02ActionName = typeof F02_ACTION_NAMES[number]

/** 已实现并可自动复现的 20 个动作（顺序同固定枚举） */
export const F02_IMPLEMENTED_ACTIONS: string[] = [...F02_ACTION_NAMES]

/** 未实现缺口：C3 注释对象落地后清零（保留导出形状，供缺口头清点消费方） */
export const F02_GAPS: Array<{ action: string; gapId: string; reason: string }> = []

export const DEFAULT_VIEWPORT_SIZE = { width: 1200, height: 800 }

export function emptyEditState(): EditState {
  return { nodes: [], edges: [], groups: [], comments: [], viewport: { x: 0, y: 0, zoom: 1 }, clipboard: [] }
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

function uniqueId(base: string, taken: Set<string>): string {
  const stem = String(base || 'node')
  if (!taken.has(stem)) return stem
  let n = 2
  while (taken.has(`${stem}_${n}`)) n++
  return `${stem}_${n}`
}

/** 新建：id / 标题自动让位（同名尾号），data 带 nodeType/title/widgetValues 最小形状 */
export function createNode(
  state: EditState,
  input: { id?: string; type: string; x: number; y: number; data?: Record<string, any> },
): EditState {
  const takenIds = new Set(state.nodes.map((n) => n.id))
  const id = uniqueId(input.id || String(input.type), takenIds)
  const takenTitles = state.nodes.map((n) => nodeTitleOf(n))
  const title = uniqueNodeTitle(takenTitles, input.type)
  const node: EditNode = {
    id,
    type: input.type,
    position: { x: input.x, y: input.y },
    data: { nodeType: input.type, title, widgetValues: {}, ...(input.data || {}) },
  }
  return { ...state, nodes: [...state.nodes, node] }
}

/** 选择：ids 精确成为选中集（其它全部取消） */
export function selectNodes(state: EditState, ids: string[]): EditState {
  const set = new Set(ids)
  return { ...state, nodes: state.nodes.map((n) => ({ ...n, selected: set.has(n.id) })) }
}

/** 框选：节点中心落在矩形内则选中（与 node-groups 的「中心归属」同一判据） */
export function marqueeSelect(state: EditState, rect: { x: number; y: number; width: number; height: number }): EditState {
  const x1 = rect.x + Math.min(0, rect.width)
  const y1 = rect.y + Math.min(0, rect.height)
  const x2 = rect.x + Math.max(0, rect.width)
  const y2 = rect.y + Math.max(0, rect.height)
  return {
    ...state,
    nodes: state.nodes.map((n) => {
      const cx = n.position.x + (n.width || 200) / 2
      const cy = n.position.y + (n.height || 80) / 2
      return { ...n, selected: cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2 }
    }),
  }
}

/** 移动：按 id 批量平移 */
export function moveNodes(state: EditState, ids: string[], dx: number, dy: number): EditState {
  const set = new Set(ids)
  return {
    ...state,
    nodes: state.nodes.map((n) => (set.has(n.id)
      ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
      : n)),
  }
}

/** 缩放：夹在节点画布范围 [0.2, 2.5] */
export function zoomTo(state: EditState, zoom: number): EditState {
  const z = Number.isFinite(zoom) ? Math.min(GRAPH_ZOOM_MAX, Math.max(GRAPH_ZOOM_MIN, zoom)) : state.viewport.zoom
  return { ...state, viewport: { ...state.viewport, zoom: z } }
}

/** 对齐：left/hcenter/right/top/vcenter/bottom，至少 2 颗选中才生效 */
export function alignSelection(state: EditState, mode: string): EditState {
  const sel = state.nodes.filter((n) => n.selected)
  if (sel.length < 2) return state
  const xs = sel.map((n) => n.position.x)
  const ys = sel.map((n) => n.position.y)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const midX = (minX + maxX) / 2
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const midY = (minY + maxY) / 2
  return {
    ...state,
    nodes: state.nodes.map((n) => {
      if (!n.selected) return n
      const p = { ...n.position }
      if (mode === 'left') p.x = minX
      else if (mode === 'hcenter') p.x = midX
      else if (mode === 'right') p.x = maxX
      else if (mode === 'top') p.y = minY
      else if (mode === 'vcenter') p.y = midY
      else if (mode === 'bottom') p.y = maxY
      return { ...n, position: p }
    }),
  }
}

/**
 * 连线：源/目标必须存在且不同；同两端同 handle 已存在时不重复加边（返回原 state）。
 * 非法参数抛出 Error（自连 / 缺节点），由调用方捕获。
 */
export function connect(
  state: EditState,
  input: { source: string; target: string; sourceHandle?: string; targetHandle?: string },
): EditState {
  const { source, target, sourceHandle, targetHandle } = input
  if (source === target) throw new Error('不能把节点连到自己')
  const ids = new Set(state.nodes.map((n) => n.id))
  if (!ids.has(source)) throw new Error(`连线失败：源节点不存在 ${source}`)
  if (!ids.has(target)) throw new Error(`连线失败：目标节点不存在 ${target}`)
  const dup = state.edges.some((e) => e.source === source && e.target === target
    && (e.sourceHandle || '') === (sourceHandle || '') && (e.targetHandle || '') === (targetHandle || ''))
  if (dup) return state
  const edge: EditEdge = {
    id: uniqueId(`e_${source}_${target}`, new Set(state.edges.map((e) => e.id))),
    source,
    target,
    ...(sourceHandle ? { sourceHandle } : {}),
    ...(targetHandle ? { targetHandle } : {}),
  }
  return { ...state, edges: [...state.edges, edge] }
}

/** 断线：按 edgeId 删除 */
export function disconnect(state: EditState, edgeId: string): EditState {
  if (!state.edges.some((e) => e.id === edgeId)) return state
  return { ...state, edges: state.edges.filter((e) => e.id !== edgeId) }
}

/**
 * 添加注释：落进 comments（形状与判据在 node-comments.ts，不在本文件再写一份）。
 * id 在注释集合内唯一（缺省 'comment'，撞了自动尾号）；不改 nodes/edges。
 */
export function addComment(
  state: EditState,
  input: { id?: string; text?: string; x: number; y: number; width?: number; height?: number },
): EditState {
  const taken = new Set((state.comments || []).map((c) => c.id))
  const id = uniqueId(input.id || 'comment', taken)
  const c = makeComment(id, input.text ?? '', input)
  return { ...state, comments: [...normalizeWorkflowComments(state.comments), c] }
}

/** 复制：选中节点深拷贝进剪贴板（零共享对象） */
export function copySelection(state: EditState): EditState {
  const selected = state.nodes.filter((n) => n.selected)
  if (selected.length === 0) return state
  return { ...state, clipboard: clone(selected) }
}

/** 粘贴：剪贴板节点生成新 id、位置 +30、成为唯一选中集 */
export function pasteClipboard(state: EditState, offset = 30): EditState {
  if (state.clipboard.length === 0) return state
  const takenIds = new Set(state.nodes.map((n) => n.id))
  const takenTitles = state.nodes.map((n) => nodeTitleOf(n))
  const added: EditNode[] = state.clipboard.map((src) => {
    const data = clone(src.data || {})
    const id = uniqueId(`${src.type}_paste`, takenIds)
    takenIds.add(id)
    const title = uniqueNodeTitle(takenTitles, nodeTitleOf(src))
    takenTitles.push(title)
    data.title = title
    return {
      ...clone(src),
      id,
      position: { x: src.position.x + offset, y: src.position.y + offset },
      data,
      selected: true,
    }
  })
  return {
    ...state,
    nodes: [...state.nodes.map((n) => ({ ...n, selected: false })), ...added],
  }
}

/** 删除：删除选中节点及其相连边（无选中则原样返回） */
export function deleteSelection(state: EditState): EditState {
  const ids = new Set(state.nodes.filter((n) => n.selected).map((n) => n.id))
  if (ids.size === 0) return state
  return {
    ...state,
    nodes: state.nodes.filter((n) => !ids.has(n.id)),
    edges: state.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)),
  }
}

/** 分组：选中节点 ≥2 时用 groupHull + makeGroup 建组（几何归属由 node-groups 现算） */
export function groupSelection(
  state: EditState,
  opts: { id?: string; name?: string } = {},
): EditState {
  const selected = state.nodes.filter((n) => n.selected)
  if (selected.length < 2) return state
  const hull = groupHull(selected)
  if (!hull) return state
  const id = uniqueId(opts.id || 'group', new Set(state.groups.map((g) => g.id)))
  const g = makeGroup(id, opts.name || '分组', hull, state.groups.length)
  return { ...state, groups: [...state.groups, g] }
}

/** 折叠组：只改 collapsed（矩形与成员不删不改），屏上隐藏由 collapsedHiddenNodeIds 现算 */
export function collapseGroup(state: EditState, groupId: string): EditState {
  return { ...state, groups: state.groups.map((g) => (g.id === groupId ? { ...g, collapsed: true } : g)) }
}

/** 展开组 */
export function expandGroup(state: EditState, groupId: string): EditState {
  return { ...state, groups: state.groups.map((g) => (g.id === groupId ? { ...g, collapsed: false } : g)) }
}

/** 解组：只移除这一层框，节点保留 */
export function ungroup(state: EditState, groupId: string): EditState {
  return { ...state, groups: state.groups.filter((g) => g.id !== groupId) }
}

/** 跳到节点：选中该节点并把它的中心对到视口中心（保持当前缩放；不改世界坐标） */
export function jumpToNode(
  state: EditState,
  nodeId: string,
  size: { width: number; height: number } = DEFAULT_VIEWPORT_SIZE,
): EditState {
  const node = state.nodes.find((n) => n.id === nodeId)
  if (!node) return state
  const w = node.dimensions?.width ?? node.width ?? 200
  const h = node.dimensions?.height ?? node.height ?? 80
  const cx = node.position.x + w / 2
  const cy = node.position.y + h / 2
  const zoom = state.viewport.zoom
  return {
    ...state,
    nodes: state.nodes.map((n) => ({ ...n, selected: n.id === nodeId })),
    viewport: { zoom, x: size.width / 2 - cx * zoom, y: size.height / 2 - cy * zoom },
  }
}

/** 搜索定位：按类型/标题/id 搜当前图内节点；命中则选中并跳到第一颗 */
export function searchAndLocate(
  state: EditState,
  query: string,
  size: { width: number; height: number } = DEFAULT_VIEWPORT_SIZE,
): { state: EditState; hits: string[]; locatedId: string | null } {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return { state, hits: [], locatedId: null }
  const hits = state.nodes.filter((n) => {
    const terms = [n.id, n.type, n.data?.nodeType, n.data?.title]
    return terms.some((t) => typeof t === 'string' && t.toLowerCase().includes(q))
  }).map((n) => n.id)
  if (hits.length === 0) return { state, hits: [], locatedId: null }
  return { state: jumpToNode(state, hits[0], size), hits, locatedId: hits[0] }
}

/** 重命名：撞名自动尾号（uniqueNodeTitle），空名清掉自定义名回落默认 */
export function renameNode(state: EditState, nodeId: string, name: string): { state: EditState; title: string } {
  const target = state.nodes.find((n) => n.id === nodeId)
  if (!target) return { state, title: '' }
  const want = String(name ?? '').trim()
  const taken = state.nodes.filter((n) => n.id !== nodeId).map((n) => nodeTitleOf(n))
  const final = want ? uniqueNodeTitle(taken, want) : ''
  const nodes = state.nodes.map((n) => {
    if (n.id !== nodeId) return n
    const data = { ...(n.data || {}) }
    if (final) data.title = final
    else delete data.title
    return { ...n, data }
  })
  return { state: { ...state, nodes }, title: final }
}

/** 导出图：纯 JSON 字符串（选中态不落盘；不含函数/循环对象） */
export function exportGraph(state: EditState): string {
  const doc = {
    schema: 'aziya-graph-edit/v1',
    nodes: state.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: { x: n.position.x, y: n.position.y },
      data: n.data,
    })),
    edges: state.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
      ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
    })),
    groups: state.groups.map((g) => ({ ...g })),
    comments: (state.comments || []).map((c) => ({ ...c })),
    viewport: { x: state.viewport.x, y: state.viewport.y, zoom: state.viewport.zoom },
  }
  return JSON.stringify(doc)
}

/** 生成 n 节点链图（相邻 i→i+1 一条边），用于 100 节点性能场景 */
export function makeChainGraph(n: number): EditState {
  let s = emptyEditState()
  const kinds = ['ArraySrc', '数值运算', '合并']
  const count = Math.max(1, Math.floor(n))
  for (let i = 0; i < count; i++) {
    s = createNode(s, {
      id: `n${i}`,
      type: kinds[i % kinds.length],
      x: (i % 10) * 220,
      y: Math.floor(i / 10) * 120,
    })
  }
  for (let i = 0; i + 1 < count; i++) {
    s = connect(s, { source: `n${i}`, target: `n${i + 1}`, sourceHandle: 'OUT', targetHandle: 'IN' })
  }
  return s
}

export interface ScenarioStep {
  action: string
  ok: boolean
  detail: string
}

/** 跑一遍 20 个已实现动作的自动化场景，逐步给 ok/detail；返回最终状态与步骤表 */
export function runEditActionsScenario(
  seed: EditState,
  size: { width: number; height: number } = DEFAULT_VIEWPORT_SIZE,
): { steps: ScenarioStep[]; state: EditState } {
  const steps: ScenarioStep[] = []
  const rec = (action: string, ok: boolean, detail: string) => { steps.push({ action, ok, detail }) }
  let s = seed

  // 1 新建
  s = createNode(s, { type: '合并', x: 40, y: 40 })
  rec('新建', s.nodes.length === seed.nodes.length + 1 && new Set(s.nodes.map((n) => n.id)).size === s.nodes.length, `nodes=${s.nodes.length}`)

  // 2 选择（前两颗）
  const first = s.nodes[0]!.id
  const second = s.nodes[1]!.id
  s = selectNodes(s, [first, second])
  rec('选择', s.nodes.filter((n) => n.selected).length === 2, `selected=2`)

  // 3 框选（整图范围 → 至少选中前两颗）
  s = marqueeSelect(s, { x: -100000, y: -100000, width: 200000, height: 200000 })
  rec('框选', s.nodes.filter((n) => n.selected).length === s.nodes.length, `picked=${s.nodes.filter((n) => n.selected).length}`)

  // 4 移动（选中集 +5,+5）
  const beforePos = s.nodes.find((n) => n.id === first)!.position.x
  s = moveNodes(s, s.nodes.filter((n) => n.selected).map((n) => n.id), 5, 5)
  rec('移动', s.nodes.find((n) => n.id === first)!.position.x === beforePos + 5, `dx=5`)

  // 5 复制
  s = selectNodes(s, [first, second])
  s = copySelection(s)
  rec('复制', s.clipboard.length === 2, `clipboard=${s.clipboard.length}`)

  // 6 粘贴
  const beforePaste = s.nodes.length
  s = pasteClipboard(s)
  rec('粘贴', s.nodes.length === beforePaste + 2 && s.nodes.filter((n) => n.selected).length === 2, `nodes=${s.nodes.length}`)

  // 7 删除（删掉刚粘贴的选中件）
  s = deleteSelection(s)
  rec('删除', s.nodes.length === beforePaste, `nodes=${s.nodes.length}`)

  // 8 连线（末尾 → 倒数第二，避开链图已有方向）
  const last = s.nodes[s.nodes.length - 1]!.id
  const secondLast = s.nodes[s.nodes.length - 2]!.id
  const edgesBefore = s.edges.length
  s = connect(s, { source: last, target: secondLast, sourceHandle: 'OUT', targetHandle: 'IN' })
  const linkId = s.edges.length > edgesBefore ? s.edges[s.edges.length - 1].id : ''
  rec('连线', s.edges.length === edgesBefore + 1 && !!linkId, `edges=${s.edges.length}`)

  // 9 断线
  s = disconnect(s, linkId)
  rec('断线', s.edges.length === edgesBefore, `edges=${s.edges.length}`)

  // 10 对齐（前两颗左对齐）
  s = selectNodes(s, [first, second])
  s = alignSelection(s, 'left')
  const ax = s.nodes.find((n) => n.id === first)!.position.x
  const bx = s.nodes.find((n) => n.id === second)!.position.x
  rec('对齐', ax === bx, `x=${ax}`)

  // 11 缩放
  s = zoomTo(s, 1.25)
  rec('缩放', s.viewport.zoom === 1.25, `zoom=${s.viewport.zoom}`)

  // 12 分组
  s = groupSelection(s, { id: 'f02_group', name: 'F02 场景组' })
  const gid = s.groups.length ? s.groups[s.groups.length - 1].id : ''
  rec('分组', s.groups.some((g) => g.id === gid), `groups=${s.groups.length}`)

  // 13 折叠
  s = collapseGroup(s, gid)
  const hidden = collapsedHiddenNodeIds(s.groups, s.nodes)
  rec('折叠', !!s.groups.find((g) => g.id === gid)?.collapsed && hidden.size >= 2 && s.nodes.some((n) => n.id === first), `hidden=${hidden.size}`)

  // 14 展开
  s = expandGroup(s, gid)
  rec('展开', !s.groups.find((g) => g.id === gid)?.collapsed && collapsedHiddenNodeIds(s.groups, s.nodes).size === 0, `hidden=0`)

  // 14 注释（C3 注释对象：与节点/边/分组并列的独立数据）
  s = addComment(s, { id: 'f02_note', text: 'F02 场景注释', x: 30, y: 50 })
  rec('注释', s.comments.length === 1 && s.comments[0].text === 'F02 场景注释' && s.comments[0].x === 30, `comments=${s.comments.length}`)

  // 15 解组
  s = ungroup(s, gid)
  rec('解组', !s.groups.some((g) => g.id === gid) && s.nodes.some((n) => n.id === first), `groups=${s.groups.length}`)

  // 16 搜索定位
  const firstType = s.nodes.find((n) => n.id === first)!.type
  const located = searchAndLocate(s, firstType, size)
  s = located.state
  rec('搜索定位', located.hits.length > 0 && !!located.locatedId, `hits=${located.hits.length} first=${located.locatedId}`)

  // 17 跳到节点
  s = jumpToNode(s, first, size)
  rec('跳到节点', s.nodes.find((n) => n.id === first)?.selected === true, `viewport=${Math.round(s.viewport.x)},${Math.round(s.viewport.y)}`)

  // 18 重命名
  const renamed = renameNode(s, first, 'F02 改名')
  s = renamed.state
  rec('重命名', renamed.title === 'F02 改名' && s.nodes.find((n) => n.id === first)?.data.title === 'F02 改名', `title=${renamed.title}`)

  // 19 导出图
  let exportOk = false
  try {
    const doc = JSON.parse(exportGraph(s))
    exportOk = doc.schema === 'aziya-graph-edit/v1' && doc.nodes.length === s.nodes.length && doc.edges.length === s.edges.length
  } catch { exportOk = false }
  rec('导出图', exportOk, `nodes=${s.nodes.length} edges=${s.edges.length}`)

  return { steps, state: s }
}
