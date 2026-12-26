// node-multi-connect.ts - Houdini 21 wire.txt / shortcuts.txt:57-80 multi-select auto connect.
// When several nodes are selected and one wire is dragged into a multi-input node (e.g. Merge),
// connect every selected node's output into the remaining multi-input ports.

export interface MultiConnectSource {
  id: string
  handle?: string | null
}

export interface MultiConnectEdge {
  id: string
  source: string
  sourceHandle?: string | null
  target: string
  targetHandle?: string | null
  [k: string]: any
}

export function multiInputAutoConnect(
  selectedSourceIds: readonly string[],
  targetId: string,
  targetHandles: readonly string[],
  existingEdges: readonly MultiConnectEdge[],
  makeEdge: (sourceId: string, targetId: string, targetHandle: string, index: number) => MultiConnectEdge | null,
  opts: { sourceHandleByNode?: Record<string, string | null> } = {},
): MultiConnectEdge[] {
  const edges = Array.isArray(existingEdges) ? existingEdges.slice() : []
  const target = String(targetId || '')
  if (!target) return edges
  const handles = (targetHandles || []).map((h) => String(h)).filter(Boolean)
  const sources = Array.from(new Set((selectedSourceIds || []).map((s) => String(s)).filter(Boolean)))
  if (sources.length < 2) return edges
  // 已被占用的目标口跳过（Houdini：多选只补空着的输入口）
  const used = new Set(edges.filter((e) => String(e.target) === target).map((e) => String(e.targetHandle ?? '')))
  let added = 0
  for (let i = 0; i < sources.length; i++) {
    const sid = sources[i]
    if (!handles.length) break
    // 取第一个仍空闲的输入口依次补齐（Houdini：多选只补空着的输入口，不叠同一口）
    const free = handles.filter((h) => !used.has(h))
    if (!free.length) break
    const handle = free[0]
    const edge = makeEdge(sid, target, handle, added)
    if (edge) {
      edges.push(edge)
      used.add(handle)
      added++
    }
  }
  return edges
}

/** Alias kept for callers / audit naming: wire selected nodes into a multi-input node. */
export function autoConnectSelected(
  selectedSourceIds: readonly string[],
  targetId: string,
  targetHandles: readonly string[],
  existingEdges: readonly MultiConnectEdge[],
  makeEdge: (sourceId: string, targetId: string, targetHandle: string, index: number) => MultiConnectEdge | null,
): MultiConnectEdge[] {
  return multiInputAutoConnect(selectedSourceIds, targetId, targetHandles, existingEdges, makeEdge)
}

export function connectSelectedToMulti(
  selectedSourceIds: readonly string[],
  targetId: string,
  targetHandles: readonly string[],
  existingEdges: readonly MultiConnectEdge[],
  makeEdge: (sourceId: string, targetId: string, targetHandle: string, index: number) => MultiConnectEdge | null,
): MultiConnectEdge[] {
  return multiInputAutoConnect(selectedSourceIds, targetId, targetHandles, existingEdges, makeEdge)
}
