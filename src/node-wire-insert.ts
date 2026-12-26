// node-wire-insert.ts - Houdini 21 wire.txt:37-44,87-95 insert a node on an existing wire.
// Pure edge topology helpers; the UI calls splitEdgeAt when a node is dropped on a wire
// or a node type is picked from the edge context menu.

export interface WireEdgeLike {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  [k: string]: any
}

export interface SplitEdgeOptions {
  newIdA?: string
  newIdB?: string
  sourceHandle?: string | null
  targetHandle?: string | null
}

/** Split one edge into source -> newNode and newNode -> target; the original edge is removed. */
export function splitEdgeAt<E extends WireEdgeLike>(
  edges: readonly E[],
  edgeId: string,
  newNodeId: string,
  opts: SplitEdgeOptions = {},
): E[] {
  const list = Array.isArray(edges) ? edges : []
  const edge = list.find((e) => String(e.id) === String(edgeId))
  if (!edge) return list.slice()
  const base = Date.now().toString(36) + '_' + Math.floor(Math.random() * 1000)
  const first = {
    ...edge,
    id: opts.newIdA || ('e_' + base + '_a'),
    source: edge.source,
    target: newNodeId,
    sourceHandle: opts.sourceHandle !== undefined ? opts.sourceHandle : (edge.sourceHandle ?? null),
    targetHandle: opts.targetHandle !== undefined ? opts.targetHandle : null,
    selected: false,
  } as E
  const second = {
    ...edge,
    id: opts.newIdB || ('e_' + base + '_b'),
    source: newNodeId,
    target: edge.target,
    sourceHandle: opts.sourceHandle !== undefined ? opts.sourceHandle : null,
    targetHandle: opts.targetHandle !== undefined ? opts.targetHandle : (edge.targetHandle ?? null),
    selected: false,
  } as E
  return [...list.filter((e) => String(e.id) !== String(edgeId)), first, second]
}

/** Alias used by drag-drop paths: insert an existing node into the wire under the pointer. */
export function insertOnWire<E extends WireEdgeLike>(
  edges: readonly E[],
  edgeId: string,
  newNodeId: string,
  opts: SplitEdgeOptions = {},
): E[] {
  return splitEdgeAt(edges, edgeId, newNodeId, opts)
}

export interface WireHitOptions {
  maxDistance?: number
  sampleCount?: number
}

function distPointToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return Math.hypot(px - ax, py - ay)
  let t = ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Distance from a point to a polyline (flow coordinates). */
export function distanceToPolyline(
  px: number,
  py: number,
  pts: ReadonlyArray<readonly [number, number]>,
): number {
  if (!pts || pts.length === 0) return Infinity
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1])
  let best = Infinity
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distPointToSeg(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])
    if (d < best) best = d
  }
  return best
}

/** Pick the closest edge polyline to a drop point within threshold; used when dropping a node on a wire. */
export function dropOnEdge(
  edgePolylines: ReadonlyArray<{ id: string; points: ReadonlyArray<readonly [number, number]> }>,
  point: { x: number; y: number },
  opts: WireHitOptions = {},
): string | null {
  const maxDistance = opts.maxDistance ?? 24
  let bestId: string | null = null
  let best = maxDistance
  for (const edge of edgePolylines || []) {
    const d = distanceToPolyline(point.x, point.y, edge.points)
    if (d <= best) { best = d; bestId = edge.id }
  }
  return bestId
}
