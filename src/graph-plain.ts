/**
 * graph-plain.ts — A02 整图数据搬家：画布图 → 可结构化复制的裸数据
 *
 * 输入：画布上的 nodes / edges（可能是 Vue 响应式 Proxy，带 dimensions/selected/events 等界面对象）。
 * 输出：纯 JSON 数据（plain object / array / 基础类型），可 structuredClone、可 IPC 传输、
 *       与输入互不共享引用。只保留执行所需字段：
 *   节点 { id, type, nodeType, widgetValues, data(执行语义白名单), position, collapsed }
 *   连线 { id, source, target, sourceHandle, targetHandle }
 * 不在这里做调度/执行，也不认识具体节点型号；节点执行语义由 data 白名单透传
 * （bypass/muted/frozen/frozenResults/input_order/subgraph/display/standalone/mode）。
 */
export const PLAIN_GRAPH_VERSION = 1 as const

/** 节点 data 中允许进入裸数据的执行语义键（界面对象一律剥掉） */
export const PLAIN_NODE_DATA_KEYS = [
  'bypass',
  'muted',
  'frozen',
  'frozenResults',
  'input_order',
  'subgraph',
  'display',
  'standalone',
  'mode',
  // T6/T8：循环协议声明（'decision'）—— 受控执行进程识别决策循环/shell.agent 的结构判据，
  // 漏掉它则整图委托路径把它当普通容器子图（只跑 1 轮，判停/中断/预算全失效）。
  'loopProtocol',
  // M4-a：资产版本（`assetVersion`）—— 实例用的是哪一版资产；与 loopProtocol 同属身份信息：受控执行进程按它判断资产版本语义，漏掉就退化成「当前版本」，旧图在资产升版后跑出来的结果可能与当年不一致。
  'assetVersion',
] as const

export interface PlainGraphNode {
  id: string
  type: string
  nodeType: string
  widgetValues: Record<string, unknown>
  data: Record<string, unknown>
  position: { x: number; y: number }
  collapsed: boolean
}

export interface PlainGraphEdge {
  id: string
  source: string
  target: string
  sourceHandle: string
  targetHandle: string
}

export interface PlainGraph {
  version: typeof PLAIN_GRAPH_VERSION
  nodes: PlainGraphNode[]
  edges: PlainGraphEdge[]
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false
  if (Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

/**
 * 把任意值转成 JSON 可表达的纯数据（读穿 Proxy/访问器）。
 * - function / symbol / undefined：返回 undefined（对象里删键、数组里占位 null）
 * - 非有限数字 → null；bigint → 字符串；Date → ISO 字符串
 * - 循环引用或非普通对象（Map/Set/RegExp/类实例）→ null
 */
export function toPlainValue(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null) return null
  const t = typeof value
  if (t === 'string' || t === 'boolean') return value
  if (t === 'number') return Number.isFinite(value as number) ? value : null
  if (t === 'bigint') return String(value)
  if (t === 'undefined' || t === 'function' || t === 'symbol') return undefined
  const obj = value as object
  if (obj instanceof Date) {
    const time = obj.getTime()
    return Number.isFinite(time) ? obj.toISOString() : null
  }
  if (seen.has(obj)) return null
  seen.add(obj)
  try {
    if (Array.isArray(obj)) {
      const arr: unknown[] = []
      for (let i = 0; i < obj.length; i++) {
        const item = toPlainValue(obj[i], seen)
        arr.push(item === undefined ? null : item)
      }
      return arr
    }
    if (isPlainRecord(obj)) {
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(obj)) {
        let item: unknown
        try {
          item = obj[key]
        } catch {
          continue
        }
        const plain = toPlainValue(item, seen)
        if (plain !== undefined) out[key] = plain
      }
      return out
    }
    return null
  } finally {
    seen.delete(obj)
  }
}

function plainNumber(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** 画布节点数组 → 裸节点数组（逐个读穿 Proxy，只留执行字段） */
export function toPlainGraphNodes(nodes: readonly unknown[]): PlainGraphNode[] {
  const out: PlainGraphNode[] = []
  for (const raw of nodes || []) {
    if (!raw || typeof raw !== 'object') continue
    const n = raw as Record<string, any>
    const data = n.data && typeof n.data === 'object' ? n.data : {}
    const nodeType = String(data.nodeType ?? n.type ?? '')
    const type = String(n.type ?? nodeType)
    const wv = toPlainValue(data.widgetValues ?? {})
    const widgetValues = isPlainRecord(wv) ? wv : {}
    const plainData: Record<string, unknown> = {}
    for (const key of PLAIN_NODE_DATA_KEYS) {
      if (key in data) {
        const v = toPlainValue(data[key])
        if (v !== undefined) plainData[key] = v
      }
    }
    const pos = n.position && typeof n.position === 'object' ? n.position : {}
    out.push({
      id: String(n.id ?? ''),
      type,
      nodeType,
      widgetValues,
      data: plainData,
      position: { x: plainNumber(pos.x), y: plainNumber(pos.y) },
      collapsed: Boolean(data.collapsed ?? n.collapsed ?? false),
    })
  }
  return out
}

/** 画布连线数组 → 裸连线数组（去掉 selected/style/sourceNode 等界面对象） */
export function toPlainGraphEdges(edges: readonly unknown[]): PlainGraphEdge[] {
  const out: PlainGraphEdge[] = []
  for (const raw of edges || []) {
    if (!raw || typeof raw !== 'object') continue
    const e = raw as Record<string, any>
    out.push({
      id: String(e.id ?? `${String(e.source ?? '')}->${String(e.target ?? '')}`),
      source: String(e.source ?? ''),
      target: String(e.target ?? ''),
      sourceHandle: String(e.sourceHandle ?? ''),
      targetHandle: String(e.targetHandle ?? ''),
    })
  }
  return out
}

/** 画布整图 → 裸图（结构化可复制、无界面对象） */
export function toPlainGraph(nodes: readonly unknown[], edges: readonly unknown[]): PlainGraph {
  return {
    version: PLAIN_GRAPH_VERSION,
    nodes: toPlainGraphNodes(nodes),
    edges: toPlainGraphEdges(edges),
  }
}

/** 断言：值只含 JSON 可表达的纯数据（不含函数/Date/Map/类实例/循环引用） */
export function isPlainGraphData(value: unknown, stack: WeakSet<object> = new WeakSet()): boolean {
  if (value === null) return true
  const t = typeof value
  if (t === 'string' || t === 'boolean') return true
  if (t === 'number') return Number.isFinite(value as number)
  if (t !== 'object') return false
  const obj = value as object
  if (stack.has(obj)) return false
  stack.add(obj)
  try {
    if (Array.isArray(obj)) return obj.every((item) => isPlainGraphData(item, stack))
    if (!isPlainRecord(obj)) return false
    for (const key of Object.keys(obj)) {
      if (!isPlainGraphData(obj[key], stack)) return false
    }
    return true
  } finally {
    stack.delete(obj)
  }
}
