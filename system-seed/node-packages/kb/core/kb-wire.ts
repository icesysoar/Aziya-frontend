/**
 * kb-wire.ts — 知识库板块连线的活数据总线（，唯一一份）。
 * 用户 2026-10-21：关系图谱/文档阅读/文件列表/白板四颗板应串联；此前各自粘 kb-store，连线是摆设。
 * 本模块：上游 emitKbDoc(节点id, docRef) → 读当前画布 ui-store.edges 的真实边 → 把引用送到下游 onDoc；
 * 下游做分内事（打开/定位/聚光/落卡/高亮）。线上形状 KbDocRef = 库相对路径（比整对象轻，比文件名准）。
 * 防环：改值才发 + 收货侧去重；边的真相源 = ui-store 的 shallowRef edges（预览实例同 block.id 一起动）。
 */

/** 线上跑的数据形状：库相对路径（`folder/name.md`） */
export type KbDocRef = string

/** 本总线认的唯一口名（四颗板的 DOC 口；白板的 text 口不走这里） */
export const KB_WIRE_PORT = 'DOC'

type DocHandler = (docRef: KbDocRef) => void

/**
 * 边路由真相源的**注入口**：应用装配时把「当前画布的边」喂进来（`setKbWireEdgeSource`），
 * 本模块不静态 import 任何 store —— 知识库总线的单测不再被画布组件链拖累，
 * 应用里也只此一处知道"边住在哪"（§0 硬规则 2）。默认空表 = 没装配 = 不投递。
 */
let edgeSource: () => Array<{ source?: unknown; target?: unknown; sourceHandle?: unknown }> = () => []
export function setKbWireEdgeSource(fn: () => Array<{ source?: unknown; target?: unknown; sourceHandle?: unknown }>): void {
  edgeSource = fn
}

/** nodeId → 活板回调集（Board 挂载登记 / 卸载注销） */
const handlers = new Map<string, Set<DocHandler>>()
/** 收货侧去重：同一颗节点连续收到同一篇只处理一次 */
const lastDelivered = new Map<string, KbDocRef>()
/** 发货侧去重：选中没变就不发（watcher 语义的补充保险） */
const lastEmitted = new Map<string, KbDocRef>()

/**
 * vue-flow 的 handle 形如 `type:<端口>:<类型>`（graph-contract 同款）；
 * 也兼容裸端口名。取**端口名**那一段。
 */
function portNameOf(handle: unknown): string {
  const s = String(handle ?? '')
  const m = s.match(/^type:([^:]+)/)
  return m ? m[1] : s
}

/** Board（画布实例 / dock 预览）挂载时登记自己的收货口；返回注销函数 */
export function registerKbWire(nodeId: string, onDoc: DocHandler): () => void {
  if (!nodeId) return () => {}
  let set = handlers.get(nodeId)
  if (!set) {
    set = new Set()
    handlers.set(nodeId, set)
  }
  set.add(onDoc)
  return () => {
    const cur = handlers.get(nodeId)
    if (!cur) return
    cur.delete(onDoc)
    if (cur.size === 0) handlers.delete(nodeId)
  }
}

/** 测试与重装配用：清空登记表与去重账（本仓 vitest isolate:false，跨用例模块态会串；生产代码别调） */
export function resetKbWireForTest(): void {
  handlers.clear()
  lastDelivered.clear()
  lastEmitted.clear()
}

/** 库内两要素 → 线上形状（`folder/name.md`；根下文件无前缀） */
export function kbDocRefOf(name: string, folder?: string): KbDocRef {
  const n = String(name ?? '').trim()
  const f = String(folder ?? '').trim()
  if (!n) return ''
  return f ? `${f}/${n}` : n
}

/** 线上形状 → 库内两要素（消费口各取所需） */
export function splitKbDocRef(ref: KbDocRef): { name: string; folder: string } {
  const s = String(ref ?? '').replace(/^\/+/, '')
  const i = s.lastIndexOf('/')
  if (i <= 0) return { name: s, folder: '' }
  return { name: s.slice(i + 1), folder: s.slice(0, i) }
}

/**
 * 上游板广播：从 `nodeId` 的 `DOC` 口沿真实连线把一篇文档送到各下游板。
 * 没连线 = 没有收货方 = 什么也不发生（连线是能力不是义务，R15 口径）；
 * 画布 store 不可用（单测无 pinia）= 同样安静返回，不抛。
 */
export function emitKbDoc(nodeId: string, docRef: KbDocRef): void {
  const ref = String(docRef ?? '').trim()
  if (!nodeId || !ref) return
  if (lastEmitted.get(nodeId) === ref) return
  lastEmitted.set(nodeId, ref)
  let edges: Array<{ source?: unknown; target?: unknown; sourceHandle?: unknown }> = []
  try {
    edges = edgeSource() || []
  } catch {
    return
  }
  for (const e of edges) {
    if (String(e.source ?? '') !== nodeId) continue
    if (portNameOf(e.sourceHandle) !== KB_WIRE_PORT) continue
    const target = String(e.target ?? '')
    const set = handlers.get(target)
    if (!set || !set.size) continue
    if (lastDelivered.get(target) === ref) continue
    lastDelivered.set(target, ref)
    for (const fn of set) {
      try {
        fn(ref)
      } catch (err) {
        console.warn('[kb-wire] 下游板处理文档引用失败（不拦其他收货方）:', target, err)
      }
    }
  }
}
