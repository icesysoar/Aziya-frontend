// G01 场景保存恢复：纯数据往返判据（零 Vue）。
// 保存/读回直接走真实 serializeNodes → JSON → deserializeVueFlowWorkflow 链路，
// 分组归一同用 normalizeWorkflowGroups，视口清洗同用 sanitizeCanvasViewport；本模块不另造序列化。
import { serializeNodes, deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'
import { normalizeWorkflowGroups, groupHull, makeGroup } from './node-groups.ts'
import { normalizeWorkflowComments, makeComment } from './node-comments.ts'
import { sanitizeCanvasViewport } from './layout-keep-f03.ts'
import { isEnvironmentOnlyFixturePath } from './env-fixture-paths.ts'

export const SCENE_ROUNDTRIP_SCHEMA = 'aziya-scene-roundtrip/v1'
export const G01_TARGET_WORKFLOWS = 30

/** C3 注释对象随场景往返（gap-f02-comment-node 已收口）。 */
export const G01_COMMENT_ROUNDTRIP = {
  supported: true,
  field: 'comments',
} as const

export interface RawScene {
  name?: string
  nodes: any[]
  edges: any[]
  groups?: unknown
  /** C3 注释对象：与 groups 并列，随文档往返 */
  comments?: unknown
  viewport?: unknown
}

export interface SceneSource {
  id: string
  name: string
  source: string
  wip: boolean
  raw: RawScene
}

export interface RestoredScene {
  name: string
  nodes: any[]
  edges: any[]
  groups: any[]
  /** C3 注释对象（读回侧过 normalizeWorkflowComments） */
  comments: any[]
  viewport: { x: number; y: number; zoom: number } | null
}

/**
 * 从 manifest 取全部 usable===true 且 wip!==true 的工作流样本：
 * - package-workflow：读盘上真实工作流 JSON（nodes/edges/groups/uiState.viewport）
 * - a00-baseline：用清单内嵌的 A00 证据图 graph 原样往返
 */
export function loadUsableWorkflowScenes(
  manifest: any,
  readText: (relPath: string) => string,
): SceneSource[] {
  const out: SceneSource[] = []
  const wfs = Array.isArray(manifest?.workflows) ? manifest.workflows : []
  for (const w of wfs) {
    if (!w || w.usable !== true || w.wip === true) continue
    if (w.source === 'a00-baseline' && w.graph && Array.isArray(w.graph.nodes)) {
      out.push({
        id: String(w.id),
        name: String(w.name || w.id),
        source: String(w.source),
        wip: false,
        raw: JSON.parse(JSON.stringify({ name: w.name, nodes: w.graph.nodes, edges: w.graph.edges || [] })),
      })
      continue
    }
    if (typeof w.path !== 'string' || !w.path) continue
    let text: string
    try {
      text = readText(w.path)
    } catch (err) {
      // 本机可选夹具（gitignore 样包 / 用户工作流）在干净检出缺席时明确跳过该条；
      // 仓内文件缺席照常抛错，绝不掩盖真实回归。
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT' && isEnvironmentOnlyFixturePath(w.path)) continue
      throw err
    }
    const doc = JSON.parse(text)
    out.push({
      id: String(w.id),
      name: String(w.name || doc.name || w.id),
      source: String(w.source),
      wip: false,
      raw: {
        name: doc.name || w.name || w.id,
        nodes: Array.isArray(doc.nodes) ? doc.nodes : [],
        edges: Array.isArray(doc.edges) ? doc.edges : [],
        groups: doc.groups,
        comments: doc.comments,
        viewport: doc.viewport ?? doc.uiState?.viewport,
      },
    })
  }
  return out
}

/** 在真实样本上叠加布局态：首节点折叠+自定义尺寸+绕过、次节点静音+出口、一组合、一个缩放视口。 */
export function buildEnrichedScene(raw: RawScene): RawScene {
  const nodes = (Array.isArray(raw.nodes) ? raw.nodes : []).map((n: any, i: number) => {
    const data = { ...(n?.data || {}) }
    if (i === 0) Object.assign(data, { collapsed: true, width: 260, height: 140, sized: true, bypass: true })
    if (i === 1) Object.assign(data, { muted: true, display: true })
    return { ...n, data }
  })
  const hull = groupHull(nodes)
  const groups = hull ? [{ ...makeGroup('g01_scene', 'G01 场景分组', hull, 0), collapsed: true }] : []
  const comments = [
    ...normalizeWorkflowComments(raw.comments),
    makeComment('g01_scene_note', 'G01 场景注释', { x: 0, y: 0, width: 260, height: 120 }),
  ]
  return {
    name: raw.name,
    nodes,
    edges: raw.edges || [],
    groups,
    comments,
    viewport: { x: -120, y: 45, zoom: 1.6 },
  }
}

function serializeSceneEdges(edges: any[]): any[] {
  return (Array.isArray(edges) ? edges : []).map((e: any) => ({
    id: e?.id,
    source: e?.source,
    target: e?.target,
    sourceHandle: e?.sourceHandle || null,
    targetHandle: e?.targetHandle || null,
    // 与 wf-workflow-storage.ts serializeEdges 同口径（缺省 false）
    animated: e?.animated === true,
  }))
}

/** 保存侧：与工作流落盘同链路（真实 serializeNodes / normalizeWorkflowGroups / sanitizeCanvasViewport）。 */
export function serializeSceneDoc(raw: RawScene): any {
  return {
    schema: SCENE_ROUNDTRIP_SCHEMA,
    name: raw?.name || '场景',
    version: 2,
    savedAt: new Date().toISOString(),
    nodes: serializeNodes(Array.isArray(raw?.nodes) ? raw.nodes : []),
    edges: serializeSceneEdges(raw?.edges || []),
    groups: normalizeWorkflowGroups(raw?.groups),
    comments: normalizeWorkflowComments(raw?.comments),
    viewport: sanitizeCanvasViewport(raw?.viewport),
  }
}

/** 读回侧：真实 deserializeVueFlowWorkflow + 分组/注释归一 + 视口清洗。 */
export function restoreSceneDoc(doc: any): RestoredScene {
  const restored = deserializeVueFlowWorkflow({ name: doc?.name || '场景', nodes: doc?.nodes || [], edges: doc?.edges || [] })
  return {
    name: restored.name,
    nodes: restored.nodes,
    edges: restored.edges,
    groups: normalizeWorkflowGroups(doc?.groups),
    comments: normalizeWorkflowComments(doc?.comments),
    viewport: sanitizeCanvasViewport(doc?.viewport),
  }
}

/** 完整往返：保存对象 → JSON 文本 → JSON 解析 → 读回，模拟一次真实落盘/读盘。 */
export function roundTripScene(raw: RawScene): { doc: any; savedJson: string; restored: RestoredScene } {
  const doc = serializeSceneDoc(raw)
  const savedJson = JSON.stringify(doc)
  const parsed = JSON.parse(savedJson)
  return { doc: parsed, savedJson, restored: restoreSceneDoc(parsed) }
}

function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  const o = v as Record<string, unknown>
  return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}'
}

function projectNode(n: any) {
  const d = n?.data || {}
  return {
    id: String(n?.id ?? ''),
    type: String(n?.type ?? ''),
    x: Number(n?.position?.x ?? 0),
    y: Number(n?.position?.y ?? 0),
    nodeType: String(d.nodeType ?? n?.type ?? ''),
    title: d.title ?? null,
    widgetValues: d.widgetValues && typeof d.widgetValues === 'object' ? d.widgetValues : {},
    collapsed: d.collapsed === true,
    status: String(d.status || 'idle'),
    width: d.width ?? null,
    height: d.height ?? null,
    sized: d.sized === true,
    bypass: d.bypass === true,
    muted: d.muted === true,
    display: d.display === true,
    color: d.color ?? null,
  }
}

function projectEdge(e: any) {
  return {
    id: String(e?.id ?? ''),
    source: String(e?.source ?? ''),
    target: String(e?.target ?? ''),
    sourceHandle: e?.sourceHandle ?? null,
    targetHandle: e?.targetHandle ?? null,
    animated: e?.animated === true,
  }
}

function projectGroup(g: any) {
  return {
    id: String(g?.id ?? ''),
    name: String(g?.name ?? ''),
    color: String(g?.color ?? ''),
    x: Number(g?.x ?? 0),
    y: Number(g?.y ?? 0),
    width: Number(g?.width ?? 0),
    height: Number(g?.height ?? 0),
    collapsed: g?.collapsed === true,
  }
}

function projectComment(c: any) {
  return {
    id: String(c?.id ?? ''),
    text: String(c?.text ?? ''),
    x: Number(c?.x ?? 0),
    y: Number(c?.y ?? 0),
    width: Number(c?.width ?? 0),
    height: Number(c?.height ?? 0),
  }
}

/**
 * 比较「改前场景 / 读回场景」：节点（id/类型/位置/折叠/尺寸/参数/绕过/静音/出口/状态/颜色）、
 * 连线、分组、视口缩放平移。空数组 = 逐字段一致；否则逐条指名差在哪。
 */
export function sceneFieldDiffs(before: any, after: any): string[] {
  const diffs: string[] = []
  const bNodes = Array.isArray(before?.nodes) ? before.nodes : []
  const aNodes = Array.isArray(after?.nodes) ? after.nodes : []
  const aById = new Map<string, any>(aNodes.map((n: any) => [String(n?.id ?? ''), n]))
  const seen = new Set<string>()
  for (const bn of bNodes) {
    const id = String(bn?.id ?? '')
    seen.add(id)
    const an = aById.get(id)
    if (!an) { diffs.push(`节点 ${id} 丢失`); continue }
    const b = projectNode(bn)
    const a = projectNode(an)
    if (b.type !== a.type) diffs.push(`节点 ${id} 类型变了: ${b.type} → ${a.type}`)
    if (b.nodeType !== a.nodeType) diffs.push(`节点 ${id} nodeType 变了: ${b.nodeType} → ${a.nodeType}`)
    if (b.x !== a.x || b.y !== a.y) diffs.push(`节点 ${id} 位置变了: (${b.x}, ${b.y}) → (${a.x}, ${a.y})`)
    if (b.collapsed !== a.collapsed) diffs.push(`节点 ${id} 折叠态变了: ${b.collapsed} → ${a.collapsed}`)
    if (b.width !== a.width || b.height !== a.height) diffs.push(`节点 ${id} 尺寸变了: ${b.width}x${b.height} → ${a.width}x${a.height}`)
    if (b.sized !== a.sized) diffs.push(`节点 ${id} sized 标记变了: ${b.sized} → ${a.sized}`)
    if (b.bypass !== a.bypass) diffs.push(`节点 ${id} 绕过标志变了: ${b.bypass} → ${a.bypass}`)
    if (b.muted !== a.muted) diffs.push(`节点 ${id} 静音标志变了: ${b.muted} → ${a.muted}`)
    if (b.display !== a.display) diffs.push(`节点 ${id} 出口标志变了: ${b.display} → ${a.display}`)
    if (b.title !== a.title) diffs.push(`节点 ${id} 标题变了: ${JSON.stringify(b.title)} → ${JSON.stringify(a.title)}`)
    if (b.status !== a.status) diffs.push(`节点 ${id} 状态变了: ${b.status} → ${a.status}`)
    if (b.color !== a.color) diffs.push(`节点 ${id} 颜色变了: ${b.color} → ${a.color}`)
    if (stable(b.widgetValues) !== stable(a.widgetValues)) {
      diffs.push(`节点 ${id} 参数变了: ${stable(b.widgetValues)} → ${stable(a.widgetValues)}`)
    }
  }
  for (const an of aNodes) {
    const id = String(an?.id ?? '')
    if (!seen.has(id)) diffs.push(`节点 ${id} 多出来了`)
  }

  const bEdges = (Array.isArray(before?.edges) ? before.edges : []).map(projectEdge)
  const aEdges = (Array.isArray(after?.edges) ? after.edges : []).map(projectEdge)
  const bEById = new Map(bEdges.map((e: any) => [e.id, e] as const))
  const aEById = new Map(aEdges.map((e: any) => [e.id, e] as const))
  for (const [id, b] of bEById) {
    const a = aEById.get(id)
    if (!a) { diffs.push(`连线 ${id} 丢失（连线不一致）`); continue }
    if (stable(b) !== stable(a)) diffs.push(`连线 ${id} 变了: ${stable(b)} → ${stable(a)}`)
  }
  for (const [id] of aEById) {
    if (!bEById.has(id)) diffs.push(`连线 ${id} 多出来了（连线不一致）`)
  }

  const bGroups = normalizeWorkflowGroups(before?.groups).map(projectGroup)
  const aGroups = normalizeWorkflowGroups(after?.groups).map(projectGroup)
  const bGById = new Map(bGroups.map((g) => [g.id, g]))
  const aGById = new Map(aGroups.map((g) => [g.id, g]))
  for (const [id, b] of bGById) {
    const a = aGById.get(id)
    if (!a) { diffs.push(`分组 ${id} 丢失`); continue }
    if (stable(b) !== stable(a)) diffs.push(`分组 ${id} 变了: ${stable(b)} → ${stable(a)}`)
  }
  for (const [id] of aGById) if (!bGById.has(id)) diffs.push(`分组 ${id} 多出来了`)

  const bComments = normalizeWorkflowComments(before?.comments).map(projectComment)
  const aComments = normalizeWorkflowComments(after?.comments).map(projectComment)
  const bCById = new Map(bComments.map((c) => [c.id, c]))
  const aCById = new Map(aComments.map((c) => [c.id, c]))
  for (const [id, b] of bCById) {
    const a = aCById.get(id)
    if (!a) { diffs.push(`注释 ${id} 丢失`); continue }
    if (stable(b) !== stable(a)) diffs.push(`注释 ${id} 变了: ${stable(b)} → ${stable(a)}`)
  }
  for (const [id] of aCById) if (!bCById.has(id)) diffs.push(`注释 ${id} 多出来了`)

  const bv = sanitizeCanvasViewport(before?.viewport)
  const av = sanitizeCanvasViewport(after?.viewport)
  if (!bv && !av) {
    /* 两边都无视口：一致 */
  } else if (!bv || !av) {
    diffs.push(`视口缺失: ${bv ? '读回为空' : '改前为空'}`)
  } else if (bv.x !== av.x || bv.y !== av.y || bv.zoom !== av.zoom) {
    diffs.push(`缩放/平移变了: (${bv.x}, ${bv.y}, ${bv.zoom}) → (${av.x}, ${av.y}, ${av.zoom})`)
  }
  return diffs
}
