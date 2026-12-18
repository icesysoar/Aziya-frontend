// node-wire-dots.ts — Houdini「Routing with dots」的边数据读写（纯函数）
// 官方 wire.html：Alt+点线 = 加 dot；拖 dot = 改路由；Alt+点 dot = 切固定/普通。
// 同一捆线（同源同目标同族，屏上只画一根）里的每条边都记同一个点：代表位换了也不丢路由。
export type WireDot = { x: number; y: number; pinned?: boolean }
const DUP_EPS = 4

/**
 * Vue Flow 对 edge.data 的响应不总能把点送到自定义边组件（实测点写进 edge 数据、path 仍走直线）。
 * 这里给渲染层留一条镜像：画布每次改完边都同步一次；渲染时先读它，缺省再回 edge.data。
 * 持久化仍只认 edge.data，镜像不是第二真相源 —— 它只是同一份数据的内存投影。
 */
const dotsById = new Map<string, WireDot[]>()

export function syncWireDotStore(edges: any[]): void {
    const seen = new Set<string>()
    for (const e of edges || []) {
        const id = String(e?.id ?? '')
        if (!id) continue
        seen.add(id)
        const dots = readDots(e)
        if (dots.length) dotsById.set(id, dots)
        else dotsById.delete(id)
    }
    for (const id of [...dotsById.keys()]) if (!seen.has(id)) dotsById.delete(id)
}

export function dotsForEdge(edgeId: string | number | null | undefined, edge?: { data?: unknown } | null): WireDot[] {
    const key = String(edgeId ?? '')
    const fromStore = key ? dotsById.get(key) : undefined
    if (fromStore && fromStore.length) return fromStore
    return readDots(edge)
}

export function readDots(edge: { data?: unknown } | undefined | null): WireDot[] {
    const raw = (edge as any)?.data?.dots
    return Array.isArray(raw) ? raw as WireDot[] : []
}

function mapDots(
    edges: any[],
    ids: string[] | string,
    update: (dots: WireDot[]) => WireDot[],
): any[] {
    const list = Array.isArray(ids) ? ids : [ids]
    const targets = new Set(list.map(String))
    return edges.map((e) => {
        if (!targets.has(String(e.id))) return e
        const next = update(readDots(e))
        return { ...e, data: { ...(e.data || {}), dots: next } }
    })
}

/** Alt+点线：同一捆都记这个点；离已有点太近就不重复加 */
export function addWireDot(edges: any[], ids: string[] | string, point: { x: number; y: number }): any[] {
    return mapDots(edges, ids, (dots) => {
        if (dots.some((d) => Math.hypot(d.x - point.x, d.y - point.y) <= DUP_EPS)) return dots
        return [...dots, { x: point.x, y: point.y }]
    })
}

/** 拖动点：只动选中的那一个，固定状态保留 */
export function moveWireDot(
    edges: any[], ids: string[] | string, index: number,
    point: { x: number; y: number },
): any[] {
    return mapDots(edges, ids, (dots) => dots.map((d, i) =>
        i === index ? { ...d, x: point.x, y: point.y } : d))
}

/** Alt+点已有点：普通 ↔ 固定 */
export function toggleDotPin(edges: any[], ids: string[] | string, index: number): any[] {
    return mapDots(edges, ids, (dots) => dots.map((d, i) =>
        i === index ? { ...d, pinned: !d.pinned } : d))
}
