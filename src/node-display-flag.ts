// 出口标记（Houdini display flag）的唯一判据 + 运行目标解析：存盘读回、右键、运行入口共读这一份，别各写一遍形状。
export interface DisplayNodeLike {
  id: string
  data?: Record<string, unknown> | null
}

/** 唯一判据：只认真布尔 true，脏值（字符串/数字）不算出口 —— 与 bypass/muted 同口径。 */
export function isDisplayFlag(node: { data?: Record<string, unknown> | null } | null | undefined): boolean {
  return node?.data?.display === true
}

/** 运行目标：显式指定（选中/工具调用）优先；否则认图上的出口；都没有 → undefined = 跑全图。 */
export function resolveRunTarget(nodes: DisplayNodeLike[], explicit?: string[] | null): string[] | undefined {
  if (Array.isArray(explicit) && explicit.length) return explicit
  const display = nodes.find(n => isDisplayFlag(n))
  return display ? [display.id] : undefined
}

/** 子网/蓝图（容器 data.subgraph）里本用例读到的两个键：内容 nodes + 接口段 outputs。 */
export interface SubnetLike {
  nodes?: unknown[] | null
  outputs?: Array<Record<string, unknown>> | null
  [k: string]: unknown
}

/** 接口段里有没有用户手动拉的出口（outputs 任一口记着 from.nodeId）⇒ 有则按既有出口行为走。 */
function hasManualSubnetOutput(subgraph: SubnetLike): boolean {
  const outputs = Array.isArray(subgraph.outputs) ? subgraph.outputs : []
  return outputs.some((p) => {
    const from = p && typeof p === 'object' ? (p as { from?: unknown }).from : null
    return !!from && typeof from === 'object' && String((from as { nodeId?: unknown }).nodeId ?? '') !== ''
  })
}

/**
 * 子网/蓝图对外输出：由内部点亮 display 旗的节点决定（Houdini subnet display flag）。
 *  - 用户已手动拉了出口接口（outputs 有 from 落点）⇒ []：按既有出口行为走，不看旗；
 *  - 否则取子网内点亮 display 旗的那一颗（旗标在一个网络里互斥，脏数据多亮时取第一颗兜底）⇒ [id]；
 *  - 都没有 ⇒ []：退回现有运行逻辑（不改变顶层全图运行）。
 */
export function resolveSubnetOutput(subgraph: SubnetLike | null | undefined): string[] {
  if (!subgraph || typeof subgraph !== 'object' || Array.isArray(subgraph)) return []
  if (hasManualSubnetOutput(subgraph)) return []
  const nodes = Array.isArray(subgraph.nodes) ? (subgraph.nodes as DisplayNodeLike[]) : []
  const display = nodes.find(n => isDisplayFlag(n))
  const id = display && typeof display.id === 'string' ? display.id : ''
  return id ? [id] : []
}

/** 内部节点的一个出口端口（派生出口只看名字与类型，不碰真实把手清单）。 */
export interface SubnetOutputPort {
  name: string
  type?: string
}

export interface SubnetDisplayApplied {
  containerId: string
  sourceNodeId: string
  portId: string
}

/**
 * 运行前派生（只产新数组，不改画布/文档）：给「内部点亮了 display 旗、且用户没手动拉出口接口」的容器
 * 补一条派生出口（from 指向那颗内部节点），让既有的容器执行器出口循环照旧把值交出来。
 * 已经在 outputs 里有 from 的容器 resolveSubnetOutput 为 [] ⇒ 原样不动；查不到显示节点出口端口 ⇒ 原样不动（不猜）。
 */
export function withSubnetDisplayOutputs<T extends DisplayNodeLike>(
  nodes: T[],
  outputPortOf: (inner: DisplayNodeLike) => SubnetOutputPort | null,
): { nodes: T[]; applied: SubnetDisplayApplied[] } {
  const list = Array.isArray(nodes) ? nodes : []
  const applied: SubnetDisplayApplied[] = []
  let changed = false
  const out = list.map((n) => {
    const data = n?.data
    const sub = data?.subgraph as SubnetLike | undefined
    if (!sub || typeof sub !== 'object' || Array.isArray(sub)) return n
    const ids = resolveSubnetOutput(sub)
    if (!ids.length) return n
    const sourceNodeId = ids[0]
    const inner = (Array.isArray(sub.nodes) ? sub.nodes : [])
      .find(x => String((x as DisplayNodeLike | null)?.id ?? '') === sourceNodeId) as DisplayNodeLike | undefined
    const port = inner ? outputPortOf(inner) : null
    if (!port || !port.name) return n
    const type = port.type || 'STRING'
    const existing = Array.isArray(sub.outputs) ? sub.outputs : []
    const used = new Set(existing.map(p => String((p as Record<string, unknown> | null)?.id ?? '')))
    const portId = used.has(port.name) ? `${port.name}_display` : port.name
    const derived = {
      id: portId,
      name: port.name,
      label: port.name,
      type,
      from: { nodeId: sourceNodeId, handle: `type:${port.name}:${type}` },
    }
    changed = true
    applied.push({ containerId: n.id, sourceNodeId, portId })
    return {
      ...n,
      data: { ...(data || {}), subgraph: { ...sub, outputs: [...existing, derived] } },
    }
  })
  return { nodes: changed ? out : list, applied }
}
