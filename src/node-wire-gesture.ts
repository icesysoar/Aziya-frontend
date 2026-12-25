// node-wire-gesture.ts — Houdini 两种「画过去」手势的纯判据
// 官方 wire.html：hold J and drag across two or more nodes to wire them together；
// hold Y and drag a line across a wire or multiple wires to disconnect them。
// 真机那一段（读 SVG path / 节点 rect / 视口换算）住 CanvasPanel；这里只判「划没划过」和「按什么顺序连」。
export type Point = { x: number; y: number }
export type NodeBox = { id: string; x1: number; y1: number; x2: number; y2: number }

const EPS = 1e-6
const cross = (a: Point, b: Point, c: Point) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const onSegment = (a: Point, b: Point, p: Point) =>
    p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS
    && p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS
const inBox = (p: Point, b: NodeBox) =>
    p.x >= b.x1 - EPS && p.x <= b.x2 + EPS && p.y >= b.y1 - EPS && p.y <= b.y2 + EPS

/** 线段相交（含端点与共线重叠） */
export function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
    const o1 = cross(a, b, c), o2 = cross(a, b, d)
    const o3 = cross(c, d, a), o4 = cross(c, d, b)
    if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS))
        && ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) return true
    if (Math.abs(o1) < EPS && onSegment(a, b, c)) return true
    if (Math.abs(o2) < EPS && onSegment(a, b, d)) return true
    if (Math.abs(o3) < EPS && onSegment(c, d, a)) return true
    if (Math.abs(o4) < EPS && onSegment(c, d, b)) return true
    return false
}

/** 两条折线是否有任何一段相交 */
export function polylinesIntersect(a: Point[], b: Point[]): boolean {
    if (a.length < 2 || b.length < 2) return false
    for (let i = 1; i < a.length; i++) {
        for (let j = 1; j < b.length; j++) {
            if (segmentsIntersect(a[i - 1], a[i], b[j - 1], b[j])) return true
        }
    }
    return false
}

/** Y：返回被划线划过的边 id（按入参 edges 顺序） */
export function edgesCrossedByCut(
    edges: { id: string }[],
    cut: Point[],
    pointsOf: (edge: { id: string }) => Point[],
): string[] {
    if (cut.length < 2) return []
    return edges.filter((e) => polylinesIntersect(cut, pointsOf(e) || [])).map((e) => String(e.id))
}

const boxEdges = (b: NodeBox): [Point, Point][] => [
    [{ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y1 }],
    [{ x: b.x2, y: b.y1 }, { x: b.x2, y: b.y2 }],
    [{ x: b.x2, y: b.y2 }, { x: b.x1, y: b.y2 }],
    [{ x: b.x1, y: b.y2 }, { x: b.x1, y: b.y1 }],
]

/**
 * J：按画过的顺序返回命中的节点 id。
 * 起步方向只取第一段（官方「the tool remembers the initial drawing direction」），
 * 所以后面 zig-zag 回来也仍按同一根轴排先后；同一节点划多次只算一次。
 */
export function orderNodesByDraw(
    nodes: { id: string }[],
    path: Point[],
    boxes: Record<string, NodeBox>,
): string[] {
    if (path.length < 2) return []
    const first = path[0]
    const last = path[path.length - 1]
    let dx = last.x - first.x, dy = last.y - first.y
    const len = Math.hypot(dx, dy) || 1
    dx /= len; dy /= len
    const hits: { id: string; at: number; seq: number }[] = []
    let seq = 0
    for (const node of nodes) {
        const box = boxes[String(node.id)]
        if (!box) continue
        let hit = path.some((p) => inBox(p, box))
        if (!hit) {
            for (const [a, b] of boxEdges(box)) {
                for (let i = 1; i < path.length; i++) {
                    if (segmentsIntersect(path[i - 1], path[i], a, b)) { hit = true; break }
                }
                if (hit) break
            }
        }
        if (!hit) continue
        const cx = (box.x1 + box.x2) / 2, cy = (box.y1 + box.y2) / 2
        hits.push({ id: String(node.id), at: (cx - first.x) * dx + (cy - first.y) * dy, seq: seq++ })
    }
    hits.sort((a, b) => (a.at - b.at) || (a.seq - b.seq))
    return hits.map((h) => h.id)
}

export interface WireJoinDeps {
  getNodeDef: (type: string) => any
  /** 与拖拽连线同一个判据；不传时不拦（纯几何层不重复实现业务规则） */
  canConnect?: (params: Record<string, unknown>) => boolean
  /** 与全仓端口同一只构造器 */
  handleOf: (name: string, type: string) => string
  /**
   * 节点当前真实渲染的把手 id（source=输出 / target=输入）。
   * 能力包把 widgets 也编进 def.input.required，那些控件名不是把手；
   * 真机若只按 def 推端口，第一对几乎必然是 widget 名 → 连接闸拒 → J 划过两颗连不出线。
   * 传了就只从真实把手里挑（与手写拖拽完全同一批候选），不传时保留 def 推导供纯几何单测。
   */
  handlesOf?: (nodeId: string) => { output: string[]; input: string[] } | undefined
}

/**
 * J：把画过的节点按相邻两段连起来。端口取「第一个能被连接闸放行的输出 × 第一个输入」，
 * 与 Houdini 对单入单出节点「画在块身上即可」一致；多端口时也与「尽量画在端口上」一致。
 */
export function planJoinConnections(
    nodes: { id: string; type?: string }[],
    edges: { id?: unknown; source?: unknown; target?: unknown; sourceHandle?: unknown; targetHandle?: unknown }[],
    orderedIds: string[],
    deps: WireJoinDeps,
): { source: string; target: string; sourceHandle: string; targetHandle: string }[] {
    const byId = new Map(nodes.map((n) => [String(n.id), n]))
    const out: { source: string; target: string; sourceHandle: string; targetHandle: string }[] = []
    /** 试连一对节点：输出 → 输入，取第一对通过连接闸的端口组合 */
    const planOne = (fromId: string, toId: string) => {
        const source = byId.get(fromId)
        const target = byId.get(toId)
        if (!source || !target || source.id === target.id) return null
        const sDef = deps.getNodeDef(String(source.type || ''))
        const tDef = deps.getNodeDef(String(target.type || ''))
        const realS = deps.handlesOf?.(String(source.id))
        const realT = deps.handlesOf?.(String(target.id))
        const hasReal = !!(realS?.output.length && realT?.input.length)
        if (!hasReal && (!sDef || !tDef)) return null
        // 真实把手优先；无真实把手时才退回 def 推导（纯几何单测与未渲染场景）
        const pairs: { sourceHandle: string; targetHandle: string }[] = hasReal
            ? realS!.output.flatMap((oh) => realT!.input.map((ih) => ({ sourceHandle: oh, targetHandle: ih })))
            : (() => {
                const sTypes = sDef!.output_port_types || {}
                const tTypes = tDef!.input_port_types || {}
                const outputs = (sDef!.output_name || []).map((name: string) => ({ name, type: sTypes[name] || 'STRING' }))
                const tOrder = tDef!.input_order || {}
                const tNames = [
                    ...(tOrder.required || Object.keys(tDef!.input?.required || {})),
                    ...(tOrder.optional || Object.keys(tDef!.input?.optional || {})),
                ].filter((name: string) => !name.startsWith('_'))
                const inputs = tNames.map((name: string) => ({ name, type: tTypes[name] || 'STRING' }))
                return outputs.flatMap((o: { name: string; type: string }) => inputs.map((t: { name: string; type: string }) => ({
                    sourceHandle: deps.handleOf(o.name, o.type),
                    targetHandle: deps.handleOf(t.name, t.type),
                })))
            })()
        for (const pair of pairs) {
            const params = {
                source: String(source.id), target: String(target.id),
                sourceHandle: pair.sourceHandle, targetHandle: pair.targetHandle,
            }
            if (deps.canConnect && !deps.canConnect(params)) continue
            return params
        }
        return null
    }
    for (let i = 1; i < orderedIds.length; i++) {
        // Houdini 的 J 按「端口方向」接线，不按笔划方向：自下往上画同样要连成
        // 上面那颗的输出 → 下面那颗的输入。正向不通就反过来试，两边都不通才跳过。
        const a = orderedIds[i - 1]
        const b = orderedIds[i]
        const picked = planOne(a, b) || planOne(b, a)
        if (!picked) continue
        const duplicate = edges.some((e) =>
            String(e.source) === picked.source && String(e.target) === picked.target
            && String(e.sourceHandle ?? '') === picked.sourceHandle
            && String(e.targetHandle ?? '') === picked.targetHandle)
        if (!duplicate) out.push(picked)
    }
    return out
}
