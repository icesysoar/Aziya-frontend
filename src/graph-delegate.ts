/**
 * graph-delegate.ts — A03 整图执行委托：协议类型、状态枚举与结果编码（无 Electron/无引擎依赖）
 *
 * 画布/主进程/受控进程共用这一份协议定义：
 *   请求：{ runId, graph: { nodes, edges }, opts? }
 *   响应：{ ok, result?, error? }
 * 受控进程回传的 resultJson 用 encodeGraphDelegateResult 编码：保留 undefined 键与 NaN/Infinity，
 * 使 Node IPC（JSON）与 Electron MessagePort（structuredClone）两条传输得到逐字段一致的结果。
 */
export const GRAPH_DELEGATE_IPC = {
  run: 'graph-delegate:run',
  cancel: 'graph-delegate:cancel',
  /** B05：主进程 → 渲染层进度帧推送频道（worker → 宿主 → webContents.send） */
  progress: 'graph-delegate:progress',
} as const

/** 固定 8 状态（顺序即枚举） */
export const GRAPH_STATUS = ['等待', '运行', '完成', '错误', '停止', '缓存', '冻结', '绕过'] as const
export type GraphStatus = (typeof GRAPH_STATUS)[number]

/** 引擎 EvaluationStatus → 固定 8 状态（未知返回 null） */
export function evaluationStatusToGraphStatus(status: unknown): GraphStatus | null {
  switch (status) {
    case 'idle': return '等待'
    case 'cooking': return '运行'
    case 'done': return '完成'
    case 'error': return '错误'
    case 'aborted': return '停止'
    case 'cached': return '缓存'
    case 'frozen': return '冻结'
    default: return null
  }
}

export interface GraphDelegateErrorEntry {
  nodeId: string
  nodeType?: string
  error: string
  port?: string
  reason?: string
  errorKind?: string
  errorCode?: string
  /** E02：子图内部真正出错的节点（外层 nodeId 仍是容器）；两条执行路径同形回传 */
  innerNodeId?: string
  innerNodeType?: string
}

/** B02：逐条结构化节点日志（引擎 onNodeLog 的条目形状；日志面板按它逐行落盘） */
export interface GraphDelegateNodeLogEntry {
  nodeId: string
  type?: string
  level?: string
  page?: string
  message: string
}

export interface GraphDelegateRunResult {
  /** [nodeId, outputs]；保持执行结果表顺序 */
  results: Array<[string, Record<string, unknown>]>
  logs: string[]
  errors: GraphDelegateErrorEntry[]
  order: string[]
  bypassed: string[]
  fragments: string[]
  /** nodeId → 固定 8 状态 */
  statuses: Record<string, GraphStatus>
  /** B02：结构化节点日志（可选：旧结果无此字段时按缺省处理） */
  nodeLogs?: GraphDelegateNodeLogEntry[]
}

/** B05 进度帧（受控进程 → 宿主 → 渲染层）：运行中把节点开跑与执行器显式进度活体送回画布 */
export interface GraphDelegateProgressFrame {
  /** node-start：节点开跑（画布据此起真实时间进度）；node-progress：显式进度（null=清掉该节点）；reset：清空本轮在跑进度 */
  type: 'node-start' | 'node-progress' | 'reset'
  nodeId?: string
  nodeType?: string
  progress?: { value: number; max: number; node?: string } | null
}

export interface GraphDelegateProgressMessage {
  runId: string
  frame: GraphDelegateProgressFrame
}

export interface GraphDelegateRunOptions {
  targetIds?: string[]
  inputSeeds?: Record<string, Record<string, unknown>>
  cacheNamespace?: string
  /** 调用方带 cookCache（浏览器路径共享缓存）时为 true：受控进程用自己进程内的持久缓存，跨 run 命中 */
  cache?: boolean
  /** 画布页键（日志条目 page 字段与缓存 scope 用；B02 日志回传一致必须带上） */
  page?: string
}

export interface GraphDelegateGraph {
  version?: number
  nodes: unknown[]
  edges: unknown[]
}

export interface GraphDelegateRequest {
  runId: string
  graph: GraphDelegateGraph
  opts?: GraphDelegateRunOptions
}

export interface GraphDelegateResponse {
  ok: boolean
  result?: GraphDelegateRunResult
  error?: { name: string; message: string; reason?: string; port?: string }
}

export interface GraphDelegateBridge {
  run: (request: GraphDelegateRequest) => Promise<GraphDelegateResponse>
  cancel?: (runId: string) => void
  /** B05：订阅主进程推送的进度帧（preload 桥在真实壳里实现；缺省 = 无活体进度） */
  onProgress?: (cb: (message: GraphDelegateProgressMessage) => void) => (() => void) | void
}

import { isDataCarrier, packCarrierEnvelope, unpackCarrierEnvelope } from './core-data-carrier.ts'

const TAG_UNDEF = '__aziyaUndefined__'
const TAG_NUM = '__aziyaNumber__'

/** 把结果编成可过 JSON 文本的字符串（undefined / 非有限数字用标记保留；载体打包成 JSON 安全信封） */
export function encodeGraphDelegateResult(result: GraphDelegateRunResult): string {
  // 信封的 body 自身也是载体形状，JSON.stringify 遍历信封属性时会再次把它交给 replacer：
  // 记下已打包的 body，命中则原样放行，避免对信封二次打包造成自递归。
  const packedBodies = new WeakSet<object>()
  return JSON.stringify(result, (_key, value) => {
    if (value === undefined) return { [TAG_UNDEF]: true }
    if (typeof value === 'number' && !Number.isFinite(value)) return { [TAG_NUM]: String(value) }
    if (isDataCarrier(value)) {
      if (packedBodies.has(value)) return value
      const env = packCarrierEnvelope(value)
      if (env.body && typeof env.body === 'object') packedBodies.add(env.body as object)
      return env
    }
    return value
  })
}

function reviveGraphValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reviveGraphValue)
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>
    const keys = Object.keys(rec)
    if (keys.length === 1 && keys[0] === TAG_UNDEF) return undefined
    if (keys.length === 1 && keys[0] === TAG_NUM) {
      const n = Number(rec[TAG_NUM])
      return Number.isNaN(n) ? NaN : n
    }
    const env = unpackCarrierEnvelope(rec)
    if (env !== null) return env
    const out: Record<string, unknown> = {}
    for (const key of keys) out[key] = reviveGraphValue(rec[key])
    return out
  }
  return value
}

export function decodeGraphDelegateResult(json: string): GraphDelegateRunResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(String(json))
  } catch (err) {
    throw new Error(`[graph-delegate] 结果不是合法 JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
  const revived = reviveGraphValue(parsed) as GraphDelegateRunResult
  if (!revived || typeof revived !== 'object' || !Array.isArray(revived.results)) {
    throw new Error('[graph-delegate] 结果信封缺少 results 数组')
  }
  return {
    results: revived.results,
    logs: Array.isArray(revived.logs) ? revived.logs.map((l) => String(l)) : [],
    errors: Array.isArray(revived.errors) ? revived.errors : [],
    order: Array.isArray(revived.order) ? revived.order.map((x) => String(x)) : [],
    bypassed: Array.isArray(revived.bypassed) ? revived.bypassed.map((x) => String(x)) : [],
    fragments: Array.isArray(revived.fragments) ? revived.fragments.map((x) => String(x)) : [],
    statuses: revived.statuses && typeof revived.statuses === 'object' ? revived.statuses : {},
    ...(Array.isArray(revived.nodeLogs) ? { nodeLogs: revived.nodeLogs } : {}),
  }
}

/** 由执行结果 + 观察到的 runtime 状态收束每个节点的固定 8 状态 */
export function finalizeGraphStatuses(
  allNodeIds: readonly string[],
  raw: {
    results?: Map<string, unknown> | Array<[string, unknown]>
    errors?: readonly { nodeId?: unknown }[]
    bypassed?: readonly unknown[]
  },
  live: Record<string, GraphStatus> = {},
): Record<string, GraphStatus> {
  const statuses: Record<string, GraphStatus> = {}
  const resultIds = raw.results instanceof Map
    ? new Set([...raw.results.keys()].map(String))
    : new Set((raw.results || []).map(([id]) => String(id)))
  const bypassedSet = new Set((raw.bypassed || []).map((x) => String(x)))
  const errorIds = new Set((raw.errors || []).map((e) => String(e?.nodeId ?? '')))
  for (const nodeId of allNodeIds) {
    const id = String(nodeId)
    if (bypassedSet.has(id)) statuses[id] = '绕过'
    else if (errorIds.has(id)) statuses[id] = '错误'
    else if (live[id]) statuses[id] = live[id]
    else if (resultIds.has(id)) statuses[id] = '完成'
    else statuses[id] = '等待'
  }
  for (const id of bypassedSet) if (!(id in statuses)) statuses[id] = '绕过'
  return statuses
}
