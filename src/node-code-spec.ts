// node-code-spec.ts — HDA 外壳 + 原子内核判据与包定义登记表（具体节点定义随包，壳不内置）
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { H6_CANONICAL_TYPES, type H6PresetId } from './h6-canonical-alias.ts'
import { applyParmInterfaceLayers, type ParmInterface } from './houdini-parm-interface.ts'
import type { HoudiniParm } from './houdini-parameter-layout.ts'
import { ENGINE_PRIMITIVE_IDS, type EnginePrimitiveId } from './engine-primitives.ts'

export { ENGINE_PRIMITIVE_IDS }

export interface NodeCodeAtom {
  id: string
  prim: EnginePrimitiveId
  shape: string
  atomKey?: string
  widgets?: Record<string, unknown>
}

export interface NodeCodeLink {
  source: string
  target: string
  sourcePort?: string
  targetPort?: string
}

export interface NodeCodePort {
  id: string
  promotedFrom?: string
}

export interface NodeCodeSpec {
  internalName: string
  shell: {
    shape: string
    label: string
    flags?: string[]
    parmInterface?: ParmInterface
  }
  graph: {
    nodes: NodeCodeAtom[]
    links: NodeCodeLink[]
    exposedInputs?: NodeCodePort[]
    exposedOutputs?: NodeCodePort[]
  }
  presets?: Record<string, { shell?: Partial<NodeCodeSpec['shell']>; [key: string]: unknown }>
}

const CANONICAL_IDS = new Set<string>(H6_CANONICAL_TYPES.map((c) => c.id))
const PRIM_SET = new Set<string>(ENGINE_PRIMITIVE_IDS)

const PACKAGE_CODE_SPECS = new Map<string, NodeCodeSpec>()

/** 节点包登记 NodeCodeSpec（外壳/参数接口/预设/内部图随包走）：同名校验通过才收；返回注销函数，包卸载即清 */
export function registerNodeCodeSpec(type: unknown, spec: unknown): () => void {
  const key = String(type ?? '').trim()
  if (!key) throw new Error('registerNodeCodeSpec 缺少节点类型')
  if (!spec || typeof spec !== 'object') throw new Error(`节点 ${key} 的 codeSpec 必须是对象`)
  const s = spec as NodeCodeSpec
  if (String(s.internalName ?? '') !== key) throw new Error(`节点 ${key} 的 codeSpec.internalName 必须与类型同名（收到 ${String(s.internalName ?? '')}）`)
  const check = validateNodeCodeSpec(s)
  if (!check.ok) throw new Error(`节点 ${key} 的 codeSpec 非法：${check.issues.join(', ')}`)
  if (PACKAGE_CODE_SPECS.has(key)) throw new Error(`节点类型 codeSpec 重复登记：${key}`)
  PACKAGE_CODE_SPECS.set(key, s)
  return () => {
    if (PACKAGE_CODE_SPECS.get(key) === s) PACKAGE_CODE_SPECS.delete(key)
  }
}

/** 已登记包的 NodeCodeSpec；包未装载/已卸载时返回 null（壳不内置任何具体节点定义） */
export function nodeCodeSpecOf(raw: unknown): NodeCodeSpec | null {
  return PACKAGE_CODE_SPECS.get(String(raw ?? '').trim()) || null
}

const promotedPair = (raw: unknown): [string, string] | null => {
  if (typeof raw === 'string') {
    const dot = raw.lastIndexOf('.')
    if (dot <= 0 || dot >= raw.length - 1) return null
    return [raw.slice(0, dot), raw.slice(dot + 1)]
  }
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    if (typeof o.nodeId === 'string' && typeof o.widgetKey === 'string' && o.nodeId && o.widgetKey) {
      return [o.nodeId, o.widgetKey]
    }
  }
  return null
}

/** 校验 NodeCodeSpec：规范身份、prim 白名单、36 形状、promotedFrom 断链、环、预设不得改内核 */
export function validateNodeCodeSpec(spec: unknown): { ok: boolean; issues: string[] } {
  const issues: string[] = []
  if (!spec || typeof spec !== 'object') return { ok: false, issues: ['missing-spec'] }
  const s = spec as NodeCodeSpec
  if (!CANONICAL_IDS.has(String(s.internalName))) issues.push('unknown-internal-name')
  if (!s.shell || !(s.shell.shape in NODE_SHAPES)) issues.push('invalid-shell-shape')
  const nodes = Array.isArray(s.graph?.nodes) ? s.graph.nodes : []
  const links = Array.isArray(s.graph?.links) ? s.graph.links : []
  if (!nodes.length) issues.push('empty-kernel')
  const byId = new Map<string, NodeCodeAtom>()
  for (const n of nodes) {
    if (!n || typeof n.id !== 'string' || byId.has(n.id)) { issues.push('duplicate-or-invalid-node'); continue }
    byId.set(n.id, n)
    if (!PRIM_SET.has(String(n.prim))) issues.push(`invalid-prim:${n.prim}`)
    if (!(n.shape in NODE_SHAPES)) issues.push(`invalid-shape:${n.shape}`)
  }
  for (const l of links) {
    if (!byId.has(String(l?.source)) || !byId.has(String(l?.target))) issues.push('dangling-link')
  }
  for (const port of [...(s.graph?.exposedInputs || []), ...(s.graph?.exposedOutputs || [])]) {
    if (!port?.promotedFrom) continue
    const pair = promotedPair(port.promotedFrom)
    const atom = pair && byId.get(pair[0])
    if (!pair || !atom) { issues.push(`promoted-missing-node:${port.promotedFrom}`); continue }
    if (atom.widgets && !(pair[1] in atom.widgets)) issues.push(`promoted-missing-widget:${port.promotedFrom}`)
  }
  const adj = new Map<string, string[]>([...byId.keys()].map((id) => [id, []]))
  const deg = new Map<string, number>([...byId.keys()].map((id) => [id, 0]))
  for (const l of links) {
    if (!adj.has(l.source) || !adj.has(l.target)) continue
    adj.get(l.source)!.push(l.target)
    deg.set(l.target, (deg.get(l.target) || 0) + 1)
  }
  const queue = [...deg.entries()].filter(([, d]) => d === 0).map(([id]) => id)
  let visited = 0
  while (queue.length) {
    const id = queue.shift()!
    visited++
    for (const next of adj.get(id) || []) {
      const d = (deg.get(next) || 0) - 1
      deg.set(next, d)
      if (d === 0) queue.push(next)
    }
  }
  if (visited !== byId.size) issues.push('kernel-cycle')
  for (const preset of Object.values((s.presets || {}) as Record<string, unknown>)) {
    if (preset && typeof preset === 'object' && 'graph' in (preset as object)) issues.push('preset-graph-override')
  }
  return { ok: issues.length === 0, issues }
}

/** 外壳预设只可改 shell；内核图与内部名恒定，违例当场抛错 */
export function applyH6Preset(spec: NodeCodeSpec, presetId: H6PresetId | string): NodeCodeSpec {
  const patch = (spec.presets || {})[String(presetId)]
  if (patch && typeof patch === 'object' && 'graph' in patch) {
    throw new Error(`预设 ${presetId} 不得覆盖内核 graph`)
  }
  return {
    ...spec,
    internalName: spec.internalName,
    graph: spec.graph,
    shell: { ...spec.shell, ...(patch?.shell || {}) },
  }
}

/** 三态同体：右栏 / 感叹号页 / 应用页共用同一 shell.parmInterface 解析 */
export function h6TristateParmsOf(
  spec: NodeCodeSpec,
  presetId: H6PresetId | string,
  parms: readonly HoudiniParm[],
): HoudiniParm[] {
  return applyParmInterfaceLayers(parms, [applyH6Preset(spec, presetId).shell.parmInterface])
}

/** 由 NodeCodeSpec 生成可真 cook 的原子图；外壳开关只写 data.bypass，不删节点或边 */
export function buildH6Graph(
  spec: NodeCodeSpec,
  presetId: H6PresetId | string = 'fifth',
  widgetOverrides: Record<string, unknown> = {},
): { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] } {
  const check = validateNodeCodeSpec(spec)
  if (!check.ok) throw new Error(`非法 NodeCodeSpec: ${check.issues.join(', ')}`)
  const patched = applyH6Preset(spec, presetId)
  const prefix = patched.internalName
  const isOff = (key: string) => widgetOverrides[key] === false || widgetOverrides[key] === 'false'
  const nodes = patched.graph.nodes.map((atom, idx) => {
    const wv: Record<string, unknown> = { ...(atom.widgets || {}) }
    if (atom.atomKey && isOff(`show_${atom.atomKey}`)) wv.enabled = false
    if (atom.id === 'collect' && widgetOverrides.placeholder !== undefined) wv.value = widgetOverrides.placeholder
    if (atom.id === 'gate' && isOff('show_permission')) wv.enabled = false
    const bypass = atom.atomKey ? isOff(`show_${atom.atomKey}`) : false
    return {
      id: `${prefix}:${atom.id}`,
      type: `${prefix}/atom`,
      position: { x: 300 + (idx % 3) * 180, y: idx * 110 },
      data: {
        nodeType: `${prefix}/atom`,
        prim: atom.prim,
        atomKey: atom.atomKey || atom.id,
        shape: atom.shape,
        shellShape: patched.shell.shape,
        widgetValues: wv,
        ...(bypass ? { bypass: true } : {}),
        codeSpec: patched.internalName,
      },
    }
  })
  const edges = patched.graph.links.map((l, i) => ({
    id: `${prefix}:e${i}`,
    source: `${prefix}:${l.source}`,
    target: `${prefix}:${l.target}`,
    sourceHandle: l.sourcePort || 'OUT',
    targetHandle: l.targetPort || 'INPUT',
  }))
  return { nodes, edges }
}

/** bypass 不变式：开关只改 data.bypass，节点集合与边集合必须全等 */
export function validateH6BypassInvariant(
  before: { nodes: Array<{ id: string }>; edges: Array<{ id: string }> },
  after: { nodes: Array<{ id: string }>; edges: Array<{ id: string }> },
): { ok: boolean; issues: string[] } {
  const issues: string[] = []
  const a = JSON.stringify(before.nodes.map((n) => n.id).sort())
  const b = JSON.stringify(after.nodes.map((n) => n.id).sort())
  if (a !== b) issues.push('node-set-drift')
  const ea = JSON.stringify(before.edges.map((e) => e.id).sort())
  const eb = JSON.stringify(after.edges.map((e) => e.id).sort())
  if (ea !== eb) issues.push('edge-set-drift')
  return { ok: issues.length === 0, issues }
}

/** 装载期二选一：codeSpec / subgraph 与 execute 不得双执行器 */
export function validateCodeSpecRegistration(def: unknown): { ok: boolean; issues: string[] } {
  const d = (def && typeof def === 'object' ? def : {}) as Record<string, unknown>
  const issues: string[] = []
  const hasCodeSpec = !!d.codeSpec
  const hasSubgraph = !!d.subgraph
  const hasExecute = typeof d.execute === 'function'
  if (hasExecute && (hasCodeSpec || hasSubgraph)) issues.push('dual-executor')
  if (hasCodeSpec && (d.codeSpec as NodeCodeSpec)?.internalName) {
    for (const issue of validateNodeCodeSpec(d.codeSpec).issues) issues.push(`codeSpec:${issue}`)
  }
  return { ok: issues.length === 0, issues }
}
