/**
 * subgraph-explode.ts — 解散蓝图/子图：把内容段里的颗放回页面（打组的反向，用户 2026-10-06）。
 * 参照物只有 ConvertToSubgraph（合），没有反向命令 ⇒ 这一格是我们自己加的。
 * 三条口径：① 外面接在壳上的线跟着走（接口段 from 记着内部落点，摊回时直接接上；留壳上 = 悬空边静默丢）；
 * ② 接在参数提升格上的线必须点名丢掉（无插座，丢是必要的，但要说丢几根/哪格）；③ 不动共享定义（只解散这一页的引用）。
 * 纯函数、不碰 vue/盘，判据能被真数据证伪。
 */
import { portSourceOf, sourceHandleOf } from './node-subgraph-interface.ts'
type Rec = Record<string, unknown>

export interface ExplodeOk {
  ok: true
  /** 这一页新的节点清单（容器已摘掉，内容段那几颗按位移放进来） */
  nodes: Rec[]
  /** 新的边清单：接到壳上的那些已改写为接到里面那一颗；无处可落的已剔除并在 unrouted 里点名 */
  edges: Rec[]
  /** 随内容段一起搬出来的分组框（按同一位移；没有就是空表） */
  groups: Rec[]
  moved: number
  /** 摊不出落点的壳口（参数提升格 / 没有内部落点的那两档），调用方要把数量说出来 */
  unrouted: Array<{ portId: string; label: string; kind: 'widget' | 'missing' }>
  /** 与这一页已有节点 id 撞车的颗（两份事实，一颗都不搬） */
  skipped: string[]
}

export interface ExplodeFail {
  ok: false
  reason: string
}

/** 内容段那一层的形状（只声明这里真读的格子） */
interface InnerLayer {
  nodes?: Rec[]
  links?: Rec[]
  edges?: Rec[]
  inputs?: Rec[]
  outputs?: Rec[]
  groups?: Rec[]
}

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/**
 * 把一颗壳摊回这一页。
 * 只吃「现在这颗壳手上有的东西」：`container.data.subgraph`（实例那份，或引用被水合上来的那一份）。
 * 内容段为空 / 读不到时**如实拒**，不产出一份看起来成功的空摊平 —— 那会把「我没查到」变成「它是空的」。
 */
export function explodeContainer(opts: {
  container: Rec | null | undefined
  pageNodes: Rec[] | null | undefined
  pageEdges: Rec[] | null | undefined
}): ExplodeOk | ExplodeFail {
  const container = opts.container
  if (!container) return { ok: false, reason: '没有要解散的那颗节点' }
  const cid = String(container.id ?? '')
  const data = (container.data || {}) as Rec
  const sub = data.subgraph as InnerLayer | undefined
  if (!sub || typeof sub !== 'object') {
    return {
      ok: false,
      reason: isRefLike(data)
        ? '这份蓝图的内容还没水合上来（载图那一步没跑到、或定义读失败）—— 先右键「从蓝图重载」，再解散'
        : '这颗容器里还没有内容，没有可放出来的东西（双击进去放节点，或把它拆回普通节点）',
    }
  }
  const inner = (Array.isArray(sub.nodes) ? sub.nodes : []).filter((n) => n && n.id != null)
  if (!inner.length) return { ok: false, reason: '这颗容器里面是空的 —— 没有可放出来的节点，先把内容放进去再解散' }

  const pageNodes = Array.isArray(opts.pageNodes) ? opts.pageNodes : []
  const pageEdges = Array.isArray(opts.pageEdges) ? opts.pageEdges : []
  const taken = new Set(pageNodes.map((n) => String(n.id ?? '')))
  const innerIds = new Set(inner.map((n) => String(n.id ?? '')))

  // 撞车的颗一颗都不搬：页上已经有一个同 id 的节点，摊回来就是两份事实（改一处另一处不动）。
  const skipped: string[] = []
  const movable: Rec[] = []
  for (const n of inner) {
    const id = String(n.id ?? '')
    if (taken.has(id)) skipped.push(id)
    else movable.push(n)
  }
  if (!movable.length) {
    return { ok: false, reason: `内容段里那几颗与这一页已有的重名（${skipped.join('、')}）—— 摊回来就是两份事实，先改名再解散` }
  }

  /**
   * 位移：把内容段那几颗的外接框左上角，放到**这颗壳现在站的地方**。
   * 为什么不是"原样不动"：里面那一屏的坐标是它自己的坐标系（下钻时看到的 0,0 不等于页面 0,0），
   * 照抄会把节点丢到页面别处，用户读到的就是"我摊开了但东西跑没了"。
   */
  let minX = Infinity
  let minY = Infinity
  for (const n of movable) {
    const p = n.position as { x?: unknown; y?: unknown } | undefined
    minX = Math.min(minX, num(p?.x))
    minY = Math.min(minY, num(p?.y))
  }
  if (!Number.isFinite(minX)) minX = 0
  if (!Number.isFinite(minY)) minY = 0
  const here = container.position as { x?: unknown; y?: unknown } | undefined
  const dx = num(here?.x) - minX
  const dy = num(here?.y) - minY

  const moved: Rec[] = movable.map((n) => {
    const p = (n.position || { x: 0, y: 0 }) as { x?: unknown; y?: unknown }
    return { ...n, position: { x: num(p.x) + dx, y: num(p.y) + dy } }
  })

  /**
   * 壳口 → 里面那一颗的那根把手。读法共一份：`portSourceOf` + `sourceHandleOf`
   * （界面摆那一行、执行喂那一格、这里改写线，三处问的都是同一件事，不许各拼一遍）。
   */
  const landingOf = (ports: Rec[] | undefined, want: 'in' | 'out'): Map<string, { nodeId: string; handle: string }> => {
    const out = new Map<string, { nodeId: string; handle: string }>()
    for (const p of ports || []) {
      if (!p || p.id == null) continue
      const id = String(p.id)
      const src = portSourceOf(p as never)
      if (!src || src.kind === 'widget') continue // 参数提升格：没有插座可摊，交给 unrouted 点名
      const target = sourceHandleOf(src, String((p as { type?: unknown }).type || 'STRING'))
      if (!target) continue
      if (!innerIds.has(target.nodeId)) continue // 落点指向的颗不在这层里（缺颗）—— 同样点名
      if (want === 'in' && !taken.has(target.nodeId)) out.set(id, target)
      if (want === 'out' && !taken.has(target.nodeId)) out.set(id, target)
    }
    return out
  }
  const inMap = landingOf(sub.inputs, 'in')
  const outMap = landingOf(sub.outputs, 'out')

  const unrouted: ExplodeOk['unrouted'] = []
  const markUnrouted = (portId: string, ports: Rec[] | undefined) => {
    const p = (ports || []).find((x) => String(x?.id ?? '') === portId)
    const src = p ? portSourceOf(p as never) : null
    const kind = src && src.kind === 'widget' ? 'widget' : 'missing'
    unrouted.push({ portId, label: String((p as { label?: unknown } | undefined)?.label || (p as { name?: unknown } | undefined)?.name || portId), kind })
  }

  const edges: Rec[] = []
  for (const e of pageEdges) {
    if (!e) continue
    const s = String(e.source ?? '')
    const t = String(e.target ?? '')
    if (t === cid) {
      const hit = inMap.get(String(e.targetHandle ?? ''))
      if (!hit) { markUnrouted(String(e.targetHandle ?? ''), sub.inputs); continue }
      edges.push({ ...e, target: hit.nodeId, targetHandle: hit.handle })
      continue
    }
    if (s === cid) {
      const hit = outMap.get(String(e.sourceHandle ?? ''))
      if (!hit) { markUnrouted(String(e.sourceHandle ?? ''), sub.outputs); continue }
      edges.push({ ...e, source: hit.nodeId, sourceHandle: hit.handle })
      continue
    }
    edges.push(e)
  }

  // 分组框按**同一个位移**搬出来（下钻里那一层的框就是这一层的坐标系，①）：
  // 不带着走 = 他摆在里面的框凭空消失；各算各的位移 = 框与颗错位（实拍里那块「套着空气的框」）。
  const groups = (Array.isArray(sub.groups) ? sub.groups : []).map((g) => {
    const gr = (g || {}) as Rec
    return { ...gr, x: num(gr.x) + dx, y: num(gr.y) + dy }
  })

  const nodes = [...pageNodes.filter((n) => String(n?.id ?? '') !== cid), ...moved]

  /**
   * 内容段**内部**那几根线要一起摊出来（`sub.links` → 页面边表）。
   * 漏掉这一句的表现很坏：那几颗回到页面了、彼此之间却不连着 —— 用户读到的是
   * 「我把蓝图解散了，里面的接线全散了」，而这既不是打组的反向、也不是他点的那件事。
   * id 的构造与下钻那一步同源（`useSubgraphNavigation.loadInstanceSubgraph` 用的是
   * `'e_' + lk.id`，反向就用同一个前缀），退出/再进来时那条既有认法不会失配。
   * 落点被 skipped（撞名没搬）的那几根照 ①-4 那条纪律剔除并点名，不留悬空边。
   */
  const innerLinks = (Array.isArray(sub.links) ? sub.links : (Array.isArray(sub.edges) ? sub.edges : [])) as Rec[]
  for (const lk of innerLinks) {
    if (!lk) continue
    const s = String(lk.source ?? '')
    const t = String(lk.target ?? '')
    if (!innerIds.has(s) || !innerIds.has(t)) continue
    if (taken.has(s) || taken.has(t)) {
      unrouted.push({ portId: `${s}→${t}`, label: `${s}→${t}`, kind: 'missing' })
      continue
    }
    edges.push({ id: 'e_' + (lk.id != null ? String(lk.id) : `${s}_${t}`), source: s, target: t, sourceHandle: lk.sourceHandle, targetHandle: lk.targetHandle })
  }

  // 最后一道自证：交回去的边，两头都必须在节点清单里（悬空边是 那一族，宁可在这里拦住）。
  const survivors = new Set(nodes.map((n) => String(n.id ?? '')))
  const dangling = edges.filter((e) => !survivors.has(String(e.source ?? '')) || !survivors.has(String(e.target ?? '')))
  if (dangling.length) {
    return { ok: false, reason: `摊平后有 ${dangling.length} 根线两头缺一头（内部落点与内容段不一致）—— 这一轮不写画布，请报是哪一格` }
  }

  return { ok: true, nodes, edges, groups, moved: moved.length, unrouted, skipped }
}

/** 引用还是实例：判据在 blueprint-ref 那一份，这里只是没拿到它时的一句安全话（不重定义这件事） */
function isRefLike(data: Rec): boolean {
  return typeof data.blueprintId === 'string' && !!data.blueprintId
}
