// Module chain parsing, auto-wiring, reorder/remove, and subgraph composition.
import { portHandleId } from './node-port-types.ts'
import { nodeDisplayNames } from './node-content.ts'
import {
  moduleSpecOf,
  normalizeModulePorts,
  portTypeCompatible,
  type ModulePortSpec,
  type ModuleSpec,
} from './hda-module-spec.ts'

export interface ChainModule {
  id: string
  moduleId: string
  type: string
  title?: string
  autoProvided: boolean
  hidden?: boolean
  widgetValues: Record<string, unknown>
  position?: { x: number; y: number }
  data?: Record<string, unknown>
  raw?: Record<string, unknown>
}

export interface ChainLink {
  id: string
  source: string
  target: string
  sourceHandle?: string
  targetHandle?: string
  [key: string]: unknown
}

export interface ModuleChain {
  id?: string
  name?: string
  version?: number
  hostType?: string
  appearanceId?: string
  modules: ChainModule[]
  links: ChainLink[]
  extra: Record<string, unknown>
  issues?: string[]
}

export interface ChainEditResult extends ModuleChain {
  ok: boolean
  issues: string[]
}

export interface ComposeResult {
  ok: boolean
  subgraph: Record<string, unknown>
  issues: string[]
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const asObject = (v: unknown): Record<string, unknown> =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

const normalizeString = (v: unknown): string => String(v ?? '').trim()

function nodeToModule(node: Record<string, unknown>, autoProvide: boolean): ChainModule {
  const data = asObject(node.data)
  const id = normalizeString(node.id)
  const type = normalizeString(node.type || data.nodeType)
  const moduleId = normalizeString(data.moduleId || node.moduleId || type)
  // 直接复用连线图节点瓦片的显示名口径（nodeDisplayNames，含 widgetValues.title / 外壳预设名）；
  // 不复用它回落成 type/id 的那一档，避免把默认名物化成 data.title 破坏 chain→subgraph 往返
  const graphTitle = nodeDisplayNames({ id, type, data } as any).title
  const resolved = graphTitle && graphTitle !== type && graphTitle !== id ? graphTitle : ''
  const title = normalizeString(resolved || data.title || node.title || data.label || node.label || data.name || node.name || '') || undefined
  const positionRaw = asObject(node.position)
  const position = (typeof positionRaw.x === 'number' && typeof positionRaw.y === 'number')
    ? { x: positionRaw.x, y: positionRaw.y }
    : undefined
  const autoProvided = autoProvide || data.autoProvided === true
  return {
    id,
    moduleId,
    type,
    ...(title ? { title } : {}),
    autoProvided,
    ...(data.hidden === true ? { hidden: true } : {}),
    widgetValues: clone(asObject(data.widgetValues)),
    ...(position ? { position } : {}),
    data: clone(data),
    raw: clone(node),
  }
}

function orderModules(nodes: ChainModule[], links: ChainLink[]): ChainModule[] {
  const byId = new Map(nodes.map((m) => [m.id, m]))
  const incoming = new Map<string, Set<string>>()
  const outgoing = new Map<string, string[]>()
  for (const m of nodes) { incoming.set(m.id, new Set()); outgoing.set(m.id, []) }
  for (const l of links) {
    if (!byId.has(l.source) || !byId.has(l.target) || l.source === l.target) continue
    if (incoming.get(l.target)!.has(l.source)) continue
    incoming.get(l.target)!.add(l.source)
    outgoing.get(l.source)!.push(l.target)
  }
  const rank = new Map(nodes.map((m, i) => [m.id, i]))
  const indeg = new Map<string, number>([...incoming.entries()].map(([k, v]) => [k, v.size]))
  const ready = nodes.filter((m) => indeg.get(m.id) === 0).map((m) => m.id)
  const out: ChainModule[] = []
  const seen = new Set<string>()
  while (ready.length) {
    ready.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0))
    const id = ready.shift()!
    if (seen.has(id)) continue
    seen.add(id)
    out.push(byId.get(id)!)
    for (const next of outgoing.get(id) || []) {
      const d = (indeg.get(next) ?? 0) - 1
      indeg.set(next, d)
      if (d === 0) ready.push(next)
    }
  }
  for (const m of nodes) if (!seen.has(m.id)) out.push(m)
  return out
}

/** Parse a subgraph into a module chain while preserving raw roundtrip data. */
export function chainFromSubgraph(
  rawSubgraph: unknown,
  opts: { hostType?: string; autoProvided?: boolean; appearanceId?: string } = {},
): ModuleChain {
  const sub = asObject(rawSubgraph)
  const extra: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(sub)) {
    if (k === 'nodes' || k === 'links') continue
    extra[k] = clone(v)
  }
  const rawNodes = Array.isArray(sub.nodes) ? sub.nodes as Array<Record<string, unknown>> : []
  const rawLinks = Array.isArray(sub.links)
    ? sub.links as Array<Record<string, unknown>>
    : (Array.isArray(sub.edges) ? sub.edges as Array<Record<string, unknown>> : [])
  const links: ChainLink[] = rawLinks.map((l, i) => ({
    ...clone(l),
    id: normalizeString(l.id) || `l${i + 1}`,
    source: normalizeString(l.source),
    target: normalizeString(l.target),
    ...(l.sourceHandle !== undefined ? { sourceHandle: String(l.sourceHandle) } : {}),
    ...(l.targetHandle !== undefined ? { targetHandle: String(l.targetHandle) } : {}),
  }))
  const modules = orderModules(rawNodes.map((n) => nodeToModule(n, opts.autoProvided === true)), links)
  const appearanceRaw = opts.appearanceId ?? extra.appearanceId ?? extra.presetId ?? extra.h6PresetId
  const appearanceId = typeof appearanceRaw === 'string' && appearanceRaw ? appearanceRaw : undefined
  return {
    ...(typeof extra.id === 'string' ? { id: extra.id } : {}),
    ...(typeof extra.name === 'string' ? { name: extra.name } : {}),
    ...(typeof extra.version === 'number' ? { version: extra.version } : {}),
    ...(opts.hostType ? { hostType: opts.hostType } : {}),
    ...(appearanceId ? { appearanceId } : {}),
    modules,
    links,
    extra,
  }
}

function moduleToNode(m: ChainModule, index: number): Record<string, unknown> {
  const base = m.raw ? clone(m.raw) : {}
  const data = { ...asObject(base.data), ...clone(m.data || {}) }
  if (Object.keys(m.widgetValues || {}).length || !base.data) data.widgetValues = clone(m.widgetValues || {})
  if (m.autoProvided) data.autoProvided = true
  if (m.hidden === true) data.hidden = true
  // 标题若是从 data.label/name 回落解析出来的，不物化成新的 data.title —— 保持 chain→subgraph 往返逐字节一致
  if (m.title && !data.title && !data.label && !data.name) data.title = m.title
  if (!base.data) data.nodeType = data.nodeType || m.type
  return {
    ...base,
    id: m.id,
    type: m.type,
    position: m.position || asObject(base.position).x !== undefined ? { x: Number(m.position?.x ?? (base.position as Record<string, unknown>).x), y: Number(m.position?.y ?? (base.position as Record<string, unknown>).y) } : { x: 300, y: index * 110 },
    data,
  }
}

/** Compose a chain back into a subgraph document. */
export function subgraphFromChain(chain: ModuleChain): Record<string, unknown> {
  const sub = clone(asObject(chain.extra))
  sub.nodes = (chain.modules || []).map((m, i) => moduleToNode(m, i))
  sub.links = (chain.links || []).map((l) => clone(l))
  if (chain.appearanceId && !sub.appearanceId) sub.appearanceId = chain.appearanceId
  return sub
}

function specOfModule(m: ChainModule): ModuleSpec | null {
  const hit = moduleSpecOf(m.moduleId) || moduleSpecOf(m.type)
  return hit && (hit as ModuleSpec).kind !== 'appearance' ? hit as ModuleSpec : null
}

function portsOfModule(m: ChainModule, side: 'inputs' | 'outputs'): ModulePortSpec[] {
  const spec = specOfModule(m)
  const normalized = spec ? normalizeModulePorts(spec[side], side === 'inputs' ? 'input' : 'output') : []
  if (normalized.length) return normalized
  return side === 'outputs'
    ? [{ name: 'OUT', type: 'STRING' }]
    : [{ name: 'INPUT', type: 'STRING' }]
}

function portHandle(port: ModulePortSpec): string {
  return portHandleId(port.name, port.type)
}

interface HandlePair { out: ModulePortSpec; inp: ModulePortSpec; sourceHandle: string; targetHandle: string; exact: boolean; nameMatch: boolean }

function candidatePairs(fromPorts: ModulePortSpec[], toPorts: ModulePortSpec[]): HandlePair[] {
  const all: HandlePair[] = []
  for (const out of fromPorts) {
    for (const inp of toPorts) {
      if (!portTypeCompatible(out.type, inp.type)) continue
      all.push({
        out,
        inp,
        sourceHandle: portHandle(out),
        targetHandle: portHandle(inp),
        exact: out.type === inp.type,
        nameMatch: out.name.trim().toUpperCase() === inp.name.trim().toUpperCase(),
      })
    }
  }
  const exact = all.filter((p) => p.exact)
  return exact.length ? exact : all
}

function pickHandles(from: ChainModule, to: ChainModule): { ok: boolean; sourceHandle?: string; targetHandle?: string; issues: string[] } {
  const pairs = candidatePairs(portsOfModule(from, 'outputs'), portsOfModule(to, 'inputs'))
  if (!pairs.length) {
    return { ok: false, issues: [`incompatible:${from.id}->${to.id}:${portsOfModule(from, 'outputs').map(portHandle).join(',')}->${portsOfModule(to, 'inputs').map(portHandle).join(',')}`] }
  }
  if (pairs.length === 1) return { ok: true, sourceHandle: pairs[0].sourceHandle, targetHandle: pairs[0].targetHandle, issues: [] }
  const named = pairs.filter((p) => p.nameMatch)
  if (named.length === 1) return { ok: true, sourceHandle: named[0].sourceHandle, targetHandle: named[0].targetHandle, issues: [] }
  const pool = named.length ? named : pairs
  const listed = pool.map((p) => `${p.sourceHandle}->${p.targetHandle}`).join(', ')
  return { ok: false, issues: [`ambiguous-handle:${from.id}->${to.id}:${listed}`] }
}

function linearOrder(chain: ModuleChain): boolean {
  if (chain.modules.length <= 1) return true
  for (let i = 0; i < chain.modules.length - 1; i++) {
    const a = chain.modules[i].id
    const b = chain.modules[i + 1].id
    if (!chain.links.some((l) => l.source === a && l.target === b)) return false
  }
  return true
}

function linkIdFor(existing: ChainLink[], source: string, target: string, seq: number, used: Set<string>): string {
  const hit = existing.find((l) => l.source === source && l.target === target)
  if (hit && !used.has(hit.id)) { used.add(hit.id); return hit.id }
  let id = `l${seq}`
  let n = seq
  while (used.has(id)) id = `l${++n}`
  used.add(id)
  return id
}

function linearLinks(chain: ModuleChain): { ok: boolean; links: ChainLink[]; issues: string[] } {
  const used = new Set<string>()
  const links: ChainLink[] = []
  const issues: string[] = []
  for (let i = 0; i < chain.modules.length - 1; i++) {
    const from = chain.modules[i]
    const to = chain.modules[i + 1]
    const picked = pickHandles(from, to)
    if (!picked.ok) { issues.push(...picked.issues); continue }
    links.push({
      id: linkIdFor(chain.links, from.id, to.id, i + 1, used),
      source: from.id,
      target: to.id,
      sourceHandle: picked.sourceHandle,
      targetHandle: picked.targetHandle,
    })
  }
  return { ok: issues.length === 0, links, issues }
}

function withResult(chain: ModuleChain, ok: boolean, issues: string[]): ChainEditResult {
  return { ...clone(chain), modules: chain.modules, links: chain.links, extra: chain.extra, ok, issues }
}

function uniqueModuleId(chain: ModuleChain, specId: string): string {
  const base = specId.replace(/[^A-Za-z0-9_.-]+/g, '_') || 'module'
  const ids = new Set(chain.modules.map((m) => m.id))
  if (!ids.has(base)) return base
  let i = 2
  while (ids.has(`${base}_${i}`)) i++
  return `${base}_${i}`
}

function resolveSpec(specOrId: ModuleSpec | string): ModuleSpec | null {
  if (typeof specOrId === 'string') {
    const hit = moduleSpecOf(specOrId)
    return hit && (hit as ModuleSpec).kind !== 'appearance' ? hit as ModuleSpec : { id: specOrId, title: specOrId }
  }
  if (!specOrId || typeof specOrId !== 'object') return null
  return specOrId
}

/** Insert a module at index; auto-wire neighbours and mark auto-provided executors. */
export function insertModuleAt(
  chain: ModuleChain,
  specOrId: ModuleSpec | string,
  index: number,
): ChainEditResult {
  const spec = resolveSpec(specOrId)
  if (!spec) return withResult(chain, false, ['missing-module-spec'])
  const next = clone(chain)
  next.extra = chain.extra
  const at = Math.max(0, Math.min(Number.isFinite(index) ? index : next.modules.length, next.modules.length))
  const id = uniqueModuleId(next, spec.id)
  const type = String(spec.executorType || spec.atomType || spec.type || spec.id)
  const newModule: ChainModule = {
    id,
    moduleId: spec.id,
    type,
    ...(spec.title || spec.label ? { title: String(spec.title || spec.label) } : {}),
    autoProvided: true,
    widgetValues: clone(asObject(spec.defaults)),
    position: { x: 300, y: at * 110 },
    data: { nodeType: type, moduleId: spec.id, autoProvided: true, widgetValues: clone(asObject(spec.defaults)) },
  }
  const prev = at > 0 ? next.modules[at - 1] : null
  const after = at < next.modules.length ? next.modules[at] : null
  next.modules.splice(at, 0, newModule)

  const wasLinear = linearOrder(chain)
  if (!chain.modules.length) {
    next.links = []
    return withResult(next, true, [])
  }
  if (wasLinear) {
    const built = linearLinks({ ...next, links: chain.links })
    if (!built.ok) return withResult(chain, false, built.issues)
    next.links = built.links
    return withResult(next, true, [])
  }

  const issues: string[] = []
  const links = chain.links.filter((l) => !(prev && after && l.source === prev.id && l.target === after.id))
  const used = new Set(links.map((l) => l.id))
  if (prev) {
    const picked = pickHandles(prev, newModule)
    if (!picked.ok) issues.push(...picked.issues)
    else links.push({ id: linkIdFor(links, prev.id, newModule.id, links.length + 1, used), source: prev.id, target: newModule.id, sourceHandle: picked.sourceHandle, targetHandle: picked.targetHandle })
  }
  if (after) {
    const picked = pickHandles(newModule, after)
    if (!picked.ok) issues.push(...picked.issues)
    else links.push({ id: linkIdFor(links, newModule.id, after.id, links.length + 1, used), source: newModule.id, target: after.id, sourceHandle: picked.sourceHandle, targetHandle: picked.targetHandle })
  }
  if (issues.length) return withResult(chain, false, issues)
  next.links = links
  return withResult(next, true, [])
}

function indexOfModule(chain: ModuleChain, which: number | string): number {
  if (typeof which === 'number') return which >= 0 && which < chain.modules.length ? which : -1
  return chain.modules.findIndex((m) => m.id === which)
}

/** Reorder the stack and recompute the whole linear chain. */
export function reorderModule(
  chain: ModuleChain,
  from: number | string,
  to: number | string,
): ChainEditResult {
  const next = clone(chain)
  next.extra = chain.extra
  const fromIdx = indexOfModule(next, from)
  const toIdx = typeof to === 'number' ? to : indexOfModule(next, to)
  if (fromIdx < 0 || toIdx < 0) return withResult(chain, false, [`module-not-found:${String(from)}->${String(to)}`])
  const [moved] = next.modules.splice(fromIdx, 1)
  const target = Math.max(0, Math.min(toIdx, next.modules.length))
  next.modules.splice(target, 0, moved)
  const built = linearLinks({ ...next, links: chain.links })
  if (!built.ok) return withResult(chain, false, built.issues)
  next.links = built.links
  const discovered = chain.modules.some((m) => !m.autoProvided)
  if (discovered) next.modules = next.modules.map((m) => ({ ...m, autoProvided: true }))
  return withResult(next, true, [])
}

/** Remove a module and reconnect its neighbours when the chain is linear. */
export function removeModule(chain: ModuleChain, idOrIndex: number | string): ChainEditResult {
  const next = clone(chain)
  next.extra = chain.extra
  const idx = indexOfModule(next, idOrIndex)
  if (idx < 0) return withResult(chain, false, [`module-not-found:${String(idOrIndex)}`])
  const removed = next.modules[idx]
  const wasLinear = linearOrder(chain)
  next.modules.splice(idx, 1)
  if (!next.modules.length) { next.links = []; return withResult(next, true, []) }
  if (wasLinear) {
    const built = linearLinks({ ...next, links: chain.links.filter((l) => l.source !== removed.id && l.target !== removed.id) })
    if (!built.ok) return withResult(chain, false, built.issues)
    next.links = built.links
    return withResult(next, true, [])
  }
  const links = chain.links.filter((l) => l.source !== removed.id && l.target !== removed.id)
  const prev = idx > 0 ? next.modules[idx - 1] : null
  const after = idx < next.modules.length ? next.modules[idx] : null
  if (prev && after) {
    const hadBridge = chain.links.some((l) => l.source === prev.id && l.target === removed.id)
      && chain.links.some((l) => l.source === removed.id && l.target === after.id)
    if (hadBridge) {
      const picked = pickHandles(prev, after)
      if (!picked.ok) return withResult(chain, false, picked.issues)
      links.push({ id: linkIdFor(chain.links, prev.id, after.id, links.length + 1, new Set(links.map((l) => l.id))), source: prev.id, target: after.id, sourceHandle: picked.sourceHandle, targetHandle: picked.targetHandle })
    }
  }
  next.links = links
  return withResult(next, true, [])
}

/** Compose a chain and validate duplicate ids, dangling links and self loops. */
export function composeSubgraph(chain: ModuleChain): ComposeResult {
  const issues: string[] = [...(chain.issues || [])]
  const ids = new Set<string>()
  for (const m of chain.modules || []) {
    if (!m.id) issues.push('module-id-missing')
    else if (ids.has(m.id)) issues.push(`duplicate-node-id:${m.id}`)
    ids.add(m.id)
  }
  const linkIds = new Set<string>()
  for (const l of chain.links || []) {
    if (!l.id) issues.push('link-id-missing')
    else if (linkIds.has(l.id)) issues.push(`duplicate-link-id:${l.id}`)
    linkIds.add(l.id)
    if (!ids.has(l.source) || !ids.has(l.target)) issues.push(`dangling-link:${l.id}:${l.source}->${l.target}`)
    if (l.source === l.target) issues.push(`self-link:${l.id}`)
  }
  const subgraph = subgraphFromChain(chain)
  return { ok: issues.length === 0, subgraph, issues }
}

/** Mark every functional module executor as auto-provided without changing node identity. */
export function markAutoProvided(chain: ModuleChain): ModuleChain {
  return {
    ...clone(chain),
    extra: chain.extra,
    modules: chain.modules.map((m) => ({ ...m, autoProvided: true })),
  }
}
