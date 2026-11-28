/**
 * port-edge-count.ts — 「这个端口接了几条线」的共享索引（渲染层唯一实现）。
 * 病（2026-10-02「连线多时操作节点特别卡」）：每个端口渲染扫全量边表 + 解析 handle id，48节点×6端口×43边 ≈1.2万次循环，
 * 且每个节点各算一份。现在按边表建一次索引共读：O(边数) 一次；WeakMap 键=边表身份 + 长度判据（写入都是 edges.value=新数组）。
 * 「同身份同长度但内容被改」不防（要防就回旧写法），前提写在两处写入形状上；浏览器安全，只依赖 port-types 的 handle 解析。
 */
import { handlePortNameOf } from './node-port-types.ts'
/** 一条边的最小形状（vue-flow 的 Edge 有这些；本模块刻意不 require 整个类型） */
export interface EdgeLike {
  source?: unknown
  target?: unknown
  sourceHandle?: unknown
  targetHandle?: unknown
}

interface PortIndex {
  /** 建表时的边数：原地 push/splice 的兜底判据 */
  len: number
  /** 键 = `节点 id + '\u0000' + 端口名`，值 = 条数 */
  counts: Map<string, number>
}

/** WeakMap 而非 Map：边表被换掉后旧索引可以被回收，不会随切图越积越多 */
const CACHE = new WeakMap<object, PortIndex>()

/**
 * 建表次数 —— 给锁用的**可复现读数**，不是给人看的日志。
 * 为什么要有它：「共享索引比每端口各扫一遍快」这句话如果要能被证伪，就得有一个数可以断言
 * （200 次查询只建 1 次表）。没有这个出口，我就只能写一条比对源码文本的假锁 ——
 * 而源码在场不等于行为还在（本仓那句话，今天已经在我自己头上验证过第三次）。
 */
let BUILD_COUNT = 0
export function portIndexBuilds(): number { return BUILD_COUNT }

function keyOf(nodeId: unknown, portName: unknown): string {
  return `${String(nodeId)}\u0000${String(portName)}`
}

/**
 * 建一次全表索引：每条边只解析两个 handle（源与目标各一次），此后每个端口查表 O(1)。
 * 方向记在键里（`dir` 前缀），因为同一颗节点的「输出 X」与「输入 X」可能同名不同口。
 */
function buildIndex(edges: readonly EdgeLike[]): PortIndex {
  BUILD_COUNT++
  const counts = new Map<string, number>()
  for (const e of edges) {
    if (!e || typeof e !== 'object') continue
    const s = e.source
    const t = e.target
    if (s === undefined || s === null || t === undefined || t === null) continue
    // 端口名走 handlePortNameOf —— 与连线闸同一个解析口，两处各写一遍迟早一份认 `widget:` 一份不认
    const sp = handlePortNameOf(e.sourceHandle)
    const tp = handlePortNameOf(e.targetHandle)
    if (sp) counts.set(`source\u0000${keyOf(s, sp)}`, (counts.get(`source\u0000${keyOf(s, sp)}`) || 0) + 1)
    if (tp) counts.set(`target\u0000${keyOf(t, tp)}`, (counts.get(`target\u0000${keyOf(t, tp)}`) || 0) + 1)
  }
  return { len: edges.length, counts }
}

/**
 * 这个端口现在接了几条线。坏输入（边表不是数组 / 没给节点或端口名）回 0，不抛 ——
 * 渲染路径上抛一条错就会把整块节点画成空白，而 0 只是「形状退回圆点」。
 */
export function countPortEdges(
  edges: unknown,
  nodeId: unknown,
  portName: unknown,
  dir: 'source' | 'target',
): number {
  if (!Array.isArray(edges) || !portName || nodeId === undefined || nodeId === null) return 0
  const list = edges as EdgeLike[]
  let idx = CACHE.get(list)
  if (!idx || idx.len !== list.length) {
    idx = buildIndex(list)
    CACHE.set(list, idx)
  }
  return idx.counts.get(`${dir}\u0000${keyOf(nodeId, portName)}`) || 0
}

/**
 * 只给测试与调试用的出口：这份边表的索引是不是已经在缓存里。
 * （不把缓存本身交出去 —— 交出去就会有人在外面改它，那就又是第二份真相。）
 */
export function hasPortIndexFor(edges: unknown): boolean {
  return Array.isArray(edges) && CACHE.has(edges)
}
