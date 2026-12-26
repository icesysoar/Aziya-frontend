/**
 * graph-delegate-route.ts — A04 整图开关路由（浏览器路径 ↔ 应用内部路径）
 *
 * 开关：localStorage['aziya.graphDelegate.enabled'] —— '0'/'false'/'off'（去空白、忽略大小写）关闭，
 * 其余（含未设置）默认开启。每次运行现读：同一进程内切换后下一轮立即生效，无需重载。
 *
 * 路由规则：
 *   1) 开关关闭 / 无 Electron 桥 / 图中含受控进程未注册执行器的节点（如包节点）⇒ 走浏览器路径 executeGraph；
 *   2) 其余 ⇒ 整图裸数据（A02 toPlainGraph）经 bridge 交给受控进程执行，结果/日志/错误/状态原样回传。
 * 两条路径每次都返回同一形状（results Map / logs / errors / order / duration / bypassed / fragments / statuses）。
 */
import { executeGraph } from './core-execution-engine.ts'
import { DYNAMIC_EXECUTOR_TYPES, NODE_EXECUTORS } from './node-executors.ts'
import { toPlainGraph } from './graph-plain.ts'
import {
  evaluationStatusToGraphStatus,
  finalizeGraphStatuses,
  type GraphDelegateBridge,
  type GraphDelegateResponse,
  type GraphDelegateRunResult,
  type GraphStatus,
} from './graph-delegate.ts'

export const GRAPH_DELEGATE_TOGGLE_KEY = 'aziya.graphDelegate.enabled'

export interface GraphDelegateScope {
  localStorage?: { getItem?: (key: string) => string | null }
  electron?: { graphDelegate?: GraphDelegateBridge }
  window?: {
    localStorage?: { getItem?: (key: string) => string | null }
    electron?: { graphDelegate?: GraphDelegateBridge }
  }
}

export function isGraphDelegateToggleOff(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false
  const v = raw.trim().toLowerCase()
  return v === '0' || v === 'false' || v === 'off'
}

function safeGlobalLocalStorage(): { getItem?: (key: string) => string | null } | undefined {
  try {
    const g = globalThis as any
    if (g.localStorage) return g.localStorage
    if (g.window?.localStorage) return g.window.localStorage
  } catch { /* 访问被拒时视为未设置 */ }
  return undefined
}

function safeGlobalBridge(): GraphDelegateBridge | undefined {
  try {
    const g = globalThis as any
    return g.electron?.graphDelegate || g.window?.electron?.graphDelegate
  } catch {
    return undefined
  }
}

/** 现读开关 + Electron 桥（scope 仅单测注入用） */
export function resolveCanvasGraphDelegate(scope?: GraphDelegateScope): { enabled: boolean; bridge: GraphDelegateBridge | null } {
  const ls = scope?.localStorage || scope?.window?.localStorage || safeGlobalLocalStorage()
  let raw: string | null = null
  try { raw = ls?.getItem?.(GRAPH_DELEGATE_TOGGLE_KEY) ?? null } catch { raw = null }
  const enabled = !isGraphDelegateToggleOff(raw)
  const bridge = scope?.electron?.graphDelegate || scope?.window?.electron?.graphDelegate || safeGlobalBridge()
  return { enabled, bridge: bridge && typeof bridge.run === 'function' ? bridge : null }
}

let runIdSeq = 0
export function createGraphRunId(): string {
  try {
    const c = (globalThis as any).crypto
    if (c && typeof c.randomUUID === 'function') return `gd-${c.randomUUID()}`
  } catch { /* 兜底 */ }
  runIdSeq = (runIdSeq + 1) % 1_000_000
  return `gd-${Date.now().toString(36)}-${runIdSeq.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function collectUnsupported(nodes: any[], out: Set<string>): void {
  for (const n of nodes || []) {
    if (!n || typeof n !== 'object') continue
    const type = String(n.data?.nodeType || n.type || '')
    const hasExecutor = !DYNAMIC_EXECUTOR_TYPES.has(type)
      && typeof (NODE_EXECUTORS as Record<string, unknown>)[type] === 'function'
    const subgraph = n.data?.subgraph
    const isContainer = subgraph && typeof subgraph === 'object' && Array.isArray(subgraph.nodes)
    if (!hasExecutor && !isContainer) {
      if (type) out.add(type)
      continue
    }
    if (isContainer) collectUnsupported(subgraph.nodes, out)
  }
}

/** 受控进程当前只注册了内置 NODE_EXECUTORS：含未注册类型（如包节点）的图回落浏览器路径 */
export function canDelegateGraphToWorker(nodes: readonly unknown[]): { ok: boolean; unsupportedTypes: string[] } {
  const out = new Set<string>()
  collectUnsupported(nodes as any[], out)
  const unsupportedTypes = [...out]
  return { ok: unsupportedTypes.length === 0, unsupportedTypes }
}

function normalizedLogs(logs: unknown): string[] {
  return Array.isArray(logs) ? logs.map((l) => String(l)) : []
}

async function runLocalObserved(nodes: any[], edges: any[], opts: any): Promise<any> {
  const live: Record<string, GraphStatus> = {}
  const wrapped = {
    ...(opts || {}),
    onNodeStart: (id: string, type: string) => {
      live[id] = '运行'
      opts?.onNodeStart?.(id, type)
    },
    onNodeRuntime: (id: string, runtime: any) => {
      const mapped = evaluationStatusToGraphStatus(runtime?.evaluation?.status)
      if (mapped) live[id] = mapped
      opts?.onNodeRuntime?.(id, runtime)
    },
  }
  const res = await executeGraph(nodes, edges, wrapped)
  const allIds = (nodes || []).map((n: any) => String(n?.id ?? '')).filter(Boolean)
  const statuses = finalizeGraphStatuses(allIds, res as any, live)
  return { ...res, statuses }
}

function wireOpts(opts: any): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {}
  if (Array.isArray(opts?.targetIds) && opts.targetIds.length) out.targetIds = opts.targetIds
  if (opts?.inputSeeds && typeof opts.inputSeeds === 'object') out.inputSeeds = opts.inputSeeds
  if (typeof opts?.cacheNamespace === 'string' && opts.cacheNamespace) out.cacheNamespace = opts.cacheNamespace
  // A05：浏览器路径共用 cookCache（实例不能过 IPC）；委托路径让受控进程用自己的持久缓存
  if (opts?.cookCache && opts.cache !== false) out.cache = true
  if (typeof opts?.page === 'string' && opts.page) out.page = opts.page
  return Object.keys(out).length ? out : undefined
}

function errorFromResponse(resp: GraphDelegateResponse): Error {
  const payload = resp.error || { name: 'Error', message: '整图委托执行失败' }
  const err = new Error(String(payload.message || '整图委托执行失败'))
  if (payload.name && payload.name !== 'Error') {
    try { err.name = payload.name } catch { /* 保持默认 */ }
  }
  if (payload.reason) (err as any).reason = payload.reason
  if (payload.port) (err as any).port = payload.port
  return err
}

function replayCallbacks(nodes: any[], opts: any, r: GraphDelegateRunResult, results: Map<string, Record<string, unknown>>, duration: number) {
  const typeOf = (id: string) => {
    const n = (nodes || []).find((x: any) => String(x?.id) === id)
    return String(n?.data?.nodeType || n?.type || '')
  }
  const errorByNode = new Map(r.errors.map((e) => [e.nodeId, e]))
  // B02：先按引擎发出顺序回放结构化节点日志（含「执行失败: …」错误行），与浏览器路径同序
  if (Array.isArray(r.nodeLogs)) {
    for (const entry of r.nodeLogs) opts?.onNodeLog?.({ ...entry })
  } else {
    // 旧结果缺 nodeLogs：退回按 errors 合成错误行，至少不丢错因
    for (const e of r.errors) {
      opts?.onNodeLog?.({
        nodeId: e.nodeId,
        type: e.nodeType || typeOf(e.nodeId),
        level: 'error',
        page: opts?.page,
        message: `执行失败: ${e.error}`,
      })
    }
  }
  for (const id of r.order) {
    const type = typeOf(id)
    opts?.onNodeStart?.(id, type)
    const err = errorByNode.get(id)
    if (err) {
      // B02：错误回传保持 Error 形态（message=真错因，附 errorKind/errorCode/reason/port），不让下游收到裸对象打出 [object Object]
      const e = new Error(String(err.error || '执行失败'))
      if (err.errorKind !== undefined) (e as any).errorKind = err.errorKind
      if (err.errorCode !== undefined) (e as any).errorCode = err.errorCode
      if (err.reason !== undefined) (e as any).reason = err.reason
      if (err.port !== undefined) (e as any).port = err.port
      ;(e as any).nodeId = id
      ;(e as any).nodeType = err.nodeType || type
      opts?.onNodeDone?.(id, type, {}, e)
    } else {
      opts?.onNodeDone?.(id, type, results.get(id) || {})
    }
  }
  for (const line of r.logs) {
    if (typeof opts?.log === 'function') opts.log(line)
    if (typeof opts?.onLog === 'function' && opts.onLog !== opts.log) opts.onLog(line)
  }
  void duration
}

export interface AutoRunResult {
  results: Map<string, Record<string, unknown>>
  logs: string[]
  errors: any[]
  order: string[]
  duration: number
  bypassed: string[]
  fragments: string[]
  statuses: Record<string, GraphStatus>
  path: 'browser' | 'delegate'
}

/**
 * 整图运行入口（A04）：按 localStorage 开关在同一进程内选择浏览器路径或应用内部路径。
 * 返回值在原 executeGraph 形状上补 statuses（固定 8 状态）与 path（实际走的路径）。
 */
export async function executeGraphAuto(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  opts: any = {},
  scope?: GraphDelegateScope,
): Promise<AutoRunResult> {
  const route = resolveCanvasGraphDelegate(scope)
  const fallback = async (): Promise<AutoRunResult> => {
    const res = await runLocalObserved(nodes as any[], edges as any[], opts)
    return { ...res, path: 'browser' }
  }
  if (!route.enabled || !route.bridge) return fallback()
  if (!canDelegateGraphToWorker(nodes).ok) return fallback()

  const bridge = route.bridge
  const signal: AbortSignal | undefined = opts?.signal
  // B03：已预先停止的请求不进受控进程（不产生 runId、不发 cancel、不执行任何节点），直接 AbortError
  if (signal?.aborted) {
    const ae = new Error('已取消')
    ae.name = 'AbortError'
    throw ae
  }
  const runId = createGraphRunId()
  const plain = toPlainGraph(nodes, edges)
  const t0 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
  let aborted = false
  const onAbort = () => {
    aborted = true
    try { bridge.cancel?.(runId) } catch { /* 桥断开时忽略 */ }
  }
  if (signal) signal.addEventListener?.('abort', onAbort, { once: true })
  // B05：运行中活体进度帧（节点开跑 / 显式进度）→ 画布回调；失败/取消收尾时清掉在跑进度
  const liveStarted = new Set<string>()
  const clearLiveProgress = () => {
    for (const id of [...liveStarted]) {
      try { opts?.onNodeProgress?.(id, null) } catch { /* 回调失败不影响收束 */ }
    }
    liveStarted.clear()
  }
  const progressSub = typeof bridge.onProgress === 'function' ? (() => {
    try {
      return bridge.onProgress((msg) => {
        if (!msg || msg.runId !== runId) return
        if (aborted || signal?.aborted) return
        const frame = msg.frame
        if (!frame || typeof frame !== 'object') return
        if (frame.type === 'node-start' && frame.nodeId) {
          const id = String(frame.nodeId)
          liveStarted.add(id)
          try { opts?.onNodeStart?.(id, String(frame.nodeType || '')) } catch { /* 忽略回调异常 */ }
          return
        }
        if (frame.type === 'node-progress' && frame.nodeId) {
          try { opts?.onNodeProgress?.(String(frame.nodeId), frame.progress ?? null) } catch { /* 忽略回调异常 */ }
          return
        }
        if (frame.type === 'reset') clearLiveProgress()
      })
    } catch {
      return undefined
    }
  })() : undefined
  try {
    const request = {
      runId,
      graph: { version: plain.version, nodes: plain.nodes, edges: plain.edges },
      ...(wireOpts(opts) ? { opts: wireOpts(opts) } : {}),
    }
    let resp: GraphDelegateResponse
    try {
      resp = await bridge.run(request)
    } catch (err) {
      clearLiveProgress()
      if (aborted || signal?.aborted) {
        const ae = new Error('已取消')
        ae.name = 'AbortError'
        throw ae
      }
      throw err
    }
    if (aborted || signal?.aborted) {
      clearLiveProgress()
      if (resp.ok) {
        const ae = new Error('已取消')
        ae.name = 'AbortError'
        throw ae
      }
      throw errorFromResponse(resp)
    }
    if (!resp.ok) {
      clearLiveProgress()
      throw errorFromResponse(resp)
    }
    const r = resp.result
    if (!r) throw new Error('[graph-delegate] 委托响应缺少 result')
    const now = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()
    const duration = Math.max(0, now - t0)
    const results = new Map<string, Record<string, unknown>>(r.results.map(([id, out]) => [id, out]))
    replayCallbacks(nodes as any[], opts, r, results, duration)
    return {
      results,
      logs: normalizedLogs(r.logs),
      errors: r.errors,
      order: [...r.order],
      duration,
      bypassed: [...r.bypassed],
      fragments: [...r.fragments],
      statuses: r.statuses,
      path: 'delegate',
    }
  } finally {
    if (signal) signal.removeEventListener?.('abort', onAbort)
    try { if (typeof progressSub === 'function') progressSub() } catch { /* 忽略退订异常 */ }
  }
}
