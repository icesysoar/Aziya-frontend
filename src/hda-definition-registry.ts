// hda-definition-registry.ts — 壳通用 HDA 子图定义登记表（节点包 registerNode 时注入，卸载即清）
export interface HdaDefinition {
  type: string
  title?: string
  subgraph: Record<string, unknown>
}

const REGISTERED_HDA = new Map<string, HdaDefinition>()

/** 登记一个 HDA 容器的子图定义；返回注销函数，包卸载即清 */
export function registerHdaDefinition(type: unknown, def: unknown): () => void {
  const key = String(type ?? '').trim()
  if (!key || !def || typeof def !== 'object') return () => {}
  const value = def as HdaDefinition
  REGISTERED_HDA.set(key, value)
  return () => {
    if (REGISTERED_HDA.get(key) === value) REGISTERED_HDA.delete(key)
  }
}

export function hdaDefinitionOf(type: unknown): HdaDefinition | null {
  return REGISTERED_HDA.get(String(type ?? '').trim()) || null
}

/** 按 HDA 定义给单节点补齐 data.subgraph/data.inputs/data.outputs（保留实例外观与界面态；已带子图原样返回） */
export function ensureHdaSubgraphInstance<T extends Record<string, unknown>>(
  node: T,
  defn: { type?: string; subgraph?: unknown } | null | undefined,
): T {
  if (!node || typeof node !== 'object' || !defn || !defn.subgraph || typeof defn.subgraph !== 'object') return node
  const data = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>
  if (data.subgraph && typeof data.subgraph === 'object') return node
  const sub = JSON.parse(JSON.stringify(defn.subgraph)) as Record<string, unknown>
  const inner = Array.isArray(sub.nodes) ? (sub.nodes as Array<Record<string, unknown>>) : []
  const hostWv = (data.widgetValues && typeof data.widgetValues === 'object' ? data.widgetValues : {}) as Record<string, unknown>
  const params = Array.isArray(sub.paramInterface) ? (sub.paramInterface as Array<Record<string, unknown>>) : []
  for (const param of params) {
    const key = String(param.key ?? param.id ?? '')
    if (!key || !Object.prototype.hasOwnProperty.call(hostWv, key) || hostWv[key] === undefined) continue
    const srcRaw = param.importedFrom && typeof param.importedFrom === 'object' ? param.importedFrom : param.promotedFrom
    const src = (srcRaw && typeof srcRaw === 'object' ? srcRaw : {}) as Record<string, unknown>
    const nodeId = String(src.nodeId ?? '')
    const widgetKey = String(src.widgetKey ?? '')
    if (!nodeId || !widgetKey) continue
    const target = inner.find((n) => String(n?.id ?? '') === nodeId)
    if (!target) continue
    const targetData = target.data && typeof target.data === 'object' ? (target.data as Record<string, unknown>) : null
    const wv = targetData?.widgetValues && typeof targetData.widgetValues === 'object'
      ? (targetData.widgetValues as Record<string, unknown>)
      : null
    if (wv) wv[widgetKey] = hostWv[key]
  }
  const inputs = Array.isArray(sub.inputs) ? JSON.parse(JSON.stringify(sub.inputs)) : []
  const outputs = Array.isArray(sub.outputs) ? JSON.parse(JSON.stringify(sub.outputs)) : []
  return { ...node, data: { ...data, subgraph: sub, inputs, outputs } } as T
}

function resolveDefOf(
  type: string,
  defs?: Record<string, { subgraph?: unknown }>,
  definitionOf?: (type: string) => { subgraph?: unknown } | null | undefined,
): { subgraph?: unknown } | null {
  const fromMap = defs ? defs[type] : undefined
  if (fromMap) return fromMap
  if (definitionOf) return definitionOf(type) || null
  return hdaDefinitionOf(type)
}

/** 文档级 HDA 补齐（幂等纯函数；无变化交回原引用） */
export function hydrateHdaDoc(
  raw: Record<string, unknown>,
  opts: { definitions?: Record<string, { subgraph?: unknown }>; definitionOf?: (type: string) => { subgraph?: unknown } | null | undefined } = {},
): Record<string, unknown> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const nodes = Array.isArray(input.nodes) ? (input.nodes as Array<Record<string, unknown>>) : []
  let changed = false
  const nextNodes = nodes.map((n) => {
    if (!n || typeof n !== 'object') return n
    const data = (n.data && typeof n.data === 'object' ? n.data : {}) as Record<string, unknown>
    const type = String(n.type || data.nodeType || data.h6Canonical || '')
    if (!type) return n
    const defn = resolveDefOf(type, opts.definitions, opts.definitionOf)
    if (!defn || !defn.subgraph) return n
    const out = ensureHdaSubgraphInstance(n, defn)
    if (out !== n) changed = true
    return out
  })
  return changed ? { ...input, nodes: nextNodes } : input
}
