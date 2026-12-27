/**
 * graph-identity.ts — 画布这一层的身份折：每颗节点一个名、一个 id、一份参数
 * 用户 2026-11-04 定的两条：名词不许重复（重复的在后面加尾号）、所有节点都要有独立的 ID
 * 与独立的参数。判据本体在 `lib/node-identity.ts`（纯函数、可单测），这一片只负责接上画布
 * 才知道的两个事实：屏上此刻念的是哪一串（`resolveNodeTitle`），以及哪一颗的名字住在参数里
 * （`nameComesFromParam` —— 那些不许被 `data.title` 劫走）。
 */
import { nodeDisplayNames, nameComesFromParam } from './node-content.ts'
import { nameNewNode } from './node-title.ts'
import { uniqueNodeIdFrom, dedupeNodeIds, dedupeNodeTitles, fillMissingIds, conflictIds, subgraphScopeOf } from './node-identity.ts'
type AnyNode = { id?: string; type?: string; data?: Record<string, any> }

/** 屏上此刻念着的那一串 —— 让位按这一串算，不按类型 id 算（两行「加载图像」才是用户看到的重复）。 */
export function canvasNameOf(node: AnyNode): string {
  return String(nodeDisplayNames(node as any).title || node?.type || '节点')
}

/** 图上已有的名字；`exceptId` 用来在"改这一颗自己的名"时把它自己摘出去。 */
export function takenCanvasNames(nodes: AnyNode[] | undefined, exceptId?: string): string[] {
  const out: string[] = []
  for (const n of nodes || []) {
    if (exceptId !== undefined && String(n?.id) === String(exceptId)) continue
    const t = canvasNameOf(n)
    if (t) out.push(t)
  }
  return out
}

/**
 * 「造出一颗新节点」那一路的身份动作：给一个不撞的 id、写一个不撞的名，就地改并返回同一颗
 * （调用方的 push 次序一字不动 —— 与它顶替的 `nameNewNode` 同款形状）。
 * 两条都得在这里办：id 那一路以前只靠「毫秒 + 3 位随机」，同毫秒同型真能撞；名那一路以前按
 * `nodeTitleOf`（退回类型串）让位，于是克隆出来的那颗把 `comfyui-nodes/load-image 2` 这种串
 * 念在屏上 —— 而用户本来看到的是「加载图像」。
 */
export function claimNewNode<T extends AnyNode>(node: T, nodes: T[] | undefined): T {
  if (!node) return node
  const ids: string[] = []
  for (const n of nodes || []) { const s = String(n?.id ?? ''); if (s) ids.push(s) }
  node.id = uniqueNodeIdFrom(ids, String(node.id ?? '') || String(node.type ?? 'node'))
  // 写 `data.title` 这一格只有 `nameNewNode` 一个口子（判据不留两份），这里递进去的是
  // **画布真正念的那一串**。名字住在参数里的那些（note / 板子自己念标题）不抢 ——
  // 抢了等于"改了参数而画布不跟着改"，那一格是用户改的参数，不是标签。
  if (!nameComesFromParam(node)) nameNewNode(node, takenCanvasNames(nodes), canvasNameOf)
  return node
}

/**
 * 整张图折一遍（加载与存量那一路）：折在浅拷贝上，**没改动的那些交回原对象**
 * （与 `migrateGraphNodes` 同一口径：不重造、不复制，判据幂等 ⇒ 现名直通零改动）。
 * 调用方拿到的是新数组 —— `ui.nodes` 是 shallowRef，原地改对象不重绘（界面会停在旧名字上）。
 * 折的顺序是先 id 后名：名字要按**折完号之后**的那一串节点算，反过来会把尾号发给一颗即将改号的
 * 节点，下一次读再撞一遍（不幂等）。
 *
 * ★ 撞号默认**只数不改**（`idConflicts`）：读盘那一路改号会把撞号节点的边全丢给第一颗，
 *   而残图随后被自动保存写回盘上（不可逆）。要重编是人的决定，走 `opts.renameDuplicateIds`。
 */
export function foldCanvasIdentity<T extends AnyNode>(nodes: T[], opts?: { renameDuplicateIds?: boolean }): {
  nodes: T[]
  renamedIds: Array<{ index: number; from: string; to: string }>
  renamedTitles: Array<{ index: number; id: string; from: string; to: string }>
  /** 子作用域里的改动（按"揣着这一层的那颗壳"归组，下标是**那一层内部**的下标，不与顶层混） */
  subChanges: Array<{ hostId: string; ids: Array<{ index: number; from: string; to: string }>; titles: Array<{ index: number; id: string; from: string; to: string }> }>
  /** 撞号（同一 id 出现 ≥2 次）的 id 清单：**没被改**，报给调用方出声用 */
  idConflicts: string[]
  changed: boolean
} {
  const src = Array.isArray(nodes) ? nodes : []
  const rename = opts?.renameDuplicateIds === true
  const work = src.map(n => ({ ...n, data: { ...(n.data || {}) } }) as T)
  const idConflicts: string[] = [...conflictIds(work)]
  const renamedIds = rename ? dedupeNodeIds(work) : fillMissingIds(work)
  const renamedTitles = dedupeNodeTitles(work, {
    nameOf: n => canvasNameOf(n),
    setTitle: (n, title) => { (n.data ||= {}).title = title },
    skip: n => nameComesFromParam(n),
  })
  const subChanges: Array<{ hostId: string; ids: Array<{ index: number; from: string; to: string }>; titles: Array<{ index: number; id: string; from: string; to: string }> }> = []
  const touched = new Set<number>()
  // 子作用域（实例容器 / 蓝图壳揣在 data.subgraph 里那一层）一起折：钻进去看的那一屏也是画布。
  // 只在**这一层真改了**的时候才换掉 subgraph 那一格（copy-on-write，与 migrate 同口径）；
  // 换了的那颗壳自己也算"动过"，否则下面交回原对象时会把它那份子改动丢掉。
  work.forEach((n, i) => {
    const scope = subgraphScopeOf(n as { data?: Record<string, any> })
    if (!scope) return
    const sub = (scope.nodes as T[]).map(x => ({ ...x, data: { ...(x.data || {}) } }) as T)
    for (const id of conflictIds(sub)) idConflicts.push(id)
    const subIds = rename ? dedupeNodeIds(sub) : fillMissingIds(sub)
    const subTitles = dedupeNodeTitles(sub, {
      nameOf: x => canvasNameOf(x),
      setTitle: (x, title) => { (x.data ||= {}).title = title },
      skip: x => nameComesFromParam(x),
    })
    if (!subIds.length && !subTitles.length) return
    // 撞号重编**不搬线**（与顶层同一条口径）：`from` 那一串此刻仍归第一颗持有，
    // 子层里的 `link.source = 's1'` 分辨不出本来指的是哪一颗 —— 搬过去就是把一条确定的线
    // 猜到一个猜的对象上；不搬则线仍归第一颗（确定、可复核）。要人裁的事不由折一次替人裁。
    const prevSub = (n.data as { subgraph?: Record<string, unknown> } | undefined)?.subgraph
    n.data = { ...(n.data || {}), subgraph: { ...(prevSub || {}), nodes: sub } }
    subChanges.push({ hostId: String(n?.id ?? ''), ids: subIds, titles: subTitles })
    touched.add(i)
  })
  for (const r of renamedIds) touched.add(r.index)
  for (const r of renamedTitles) touched.add(r.index)
  return {
    nodes: work.map((n, i) => (touched.has(i) ? n : src[i])),
    renamedIds,
    renamedTitles,
    subChanges,
    idConflicts,
    changed: touched.size > 0,
  }
}
