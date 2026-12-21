/**
 * graph-delegate-host.ts — A03 主进程侧整图委托宿主（不 import electron，可用真实子进程单测）
 *
 * 职责：
 * - 收 `graph-delegate:run` → 校验请求（runId + graph.nodes/edges 数组）→ fork 受控进程；
 * - 受控进程 ready 后下发 `{ type:'run', runId, request }`；
 * - 收 `{ type:'result', runId, ok, resultJson?, error? }` → 解码回传；随后回收受控进程；
 * - 收 `graph-delegate:cancel` → 发 `{ type:'cancel', runId }`，等 cancel-ack（或宽限期强制 kill）；
 * - 超时（reason:'timeout'）/崩溃只影响本次运行，不影响宿主后续运行。
 */
import {
  decodeGraphDelegateResult,
  type GraphDelegateRequest,
  type GraphDelegateResponse,
} from './graph-delegate.ts'

export interface GraphDelegateChild {
  postMessage(message: unknown): void
  kill(): void
  onMessage(cb: (message: unknown) => void): void
  onExit(cb: (code: number | null) => void): void
}

export interface GraphDelegateHostOptions {
  /** 由主进程注入：Electron 下为 utilityProcess.fork(workerPath)；单测注入 Node 子进程 */
  fork: () => GraphDelegateChild
  timeoutMs?: number
  cancelGraceMs?: number
  log?: (message: string) => void
}

export interface GraphDelegateHost {
  run(req: unknown): Promise<GraphDelegateResponse>
  cancel(runId: unknown): boolean
  activeRunIds(): string[]
  dispose(): void
}

type CancelReason = 'cancel' | 'timeout'
type PendingState = 'starting' | 'running' | 'cancelling' | 'settled'

interface Pending {
  runId: string
  request: GraphDelegateRequest
  child: GraphDelegateChild
  resolve: (res: GraphDelegateResponse) => void
  state: PendingState
  cancelReason: CancelReason | null
  timeoutTimer: ReturnType<typeof setTimeout> | null
  graceTimer: ReturnType<typeof setTimeout> | null
}

function errorResponse(message: string, name = 'Error'): GraphDelegateResponse {
  return { ok: false, error: { name, message } }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function createGraphDelegateHost(options: GraphDelegateHostOptions): GraphDelegateHost {
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || 30000)
  const cancelGraceMs = Math.max(0, Number(options.cancelGraceMs ?? 300))
  const log = (message: string) => { try { options.log?.(message) } catch { /* 日志失败不影响协议 */ } }
  const pending = new Map<string, Pending>()

  const killChild = (entry: Pending) => {
    try { entry.child.kill() } catch { /* 已经退出 */ }
  }

  const cancelOutcome = (entry: Pending): GraphDelegateResponse => {
    if (entry.cancelReason === 'timeout') {
      return errorResponse(`[graph-delegate] 执行超时（${timeoutMs}ms）: ${entry.runId}`)
    }
    return errorResponse(`[graph-delegate] 已取消运行: ${entry.runId}`, 'AbortError')
  }

  const clearTimers = (entry: Pending) => {
    if (entry.timeoutTimer) { clearTimeout(entry.timeoutTimer); entry.timeoutTimer = null }
    if (entry.graceTimer) { clearTimeout(entry.graceTimer); entry.graceTimer = null }
  }

  const settle = (entry: Pending, res: GraphDelegateResponse, reap = true) => {
    if (entry.state === 'settled') return
    entry.state = 'settled'
    clearTimers(entry)
    pending.delete(entry.runId)
    if (reap) {
      killChild(entry)
      if (entry.cancelReason) log(`[graph-delegate] 终止受控进程 runId=${entry.runId} reason=${entry.cancelReason}`)
    }
    entry.resolve(res)
  }

  const requestCancel = (entry: Pending, reason: CancelReason) => {
    if (entry.state === 'settled' || entry.state === 'cancelling') return
    entry.state = 'cancelling'
    entry.cancelReason = reason
    if (entry.timeoutTimer) { clearTimeout(entry.timeoutTimer); entry.timeoutTimer = null }
    try {
      entry.child.postMessage({ type: 'cancel', runId: entry.runId, reason })
    } catch { /* 子进程可能已崩，靠 exit/grace 兜底 */ }
    log(`[graph-delegate] cancel runId=${entry.runId} reason=${reason}`)
    entry.graceTimer = setTimeout(() => {
      log(`[graph-delegate] 取消未确认，强制终止受控进程 runId=${entry.runId}`)
      settle(entry, cancelOutcome(entry))
    }, cancelGraceMs)
  }

  const onMessage = (entry: Pending, raw: unknown) => {
    if (entry.state === 'settled') return
    if (!raw || typeof raw !== 'object') return
    const msg = raw as Record<string, unknown>
    if (msg.runId != null && String(msg.runId) !== entry.runId) return
    const type = String(msg.type || '')
    if (type === 'ready') {
      if (entry.state !== 'starting') return
      entry.state = 'running'
      try {
        entry.child.postMessage({ type: 'run', runId: entry.runId, request: entry.request })
        log(`[graph-delegate] run runId=${entry.runId} nodes=${entry.request.graph.nodes.length} edges=${entry.request.graph.edges.length}`)
      } catch (err) {
        settle(entry, errorResponse(`[graph-delegate] 下发任务失败: ${err instanceof Error ? err.message : String(err)}`))
      }
      return
    }
    if (type === 'cancel-ack') {
      if (entry.state === 'cancelling') {
        log(`[graph-delegate] 受控进程确认取消 runId=${entry.runId}`)
        settle(entry, cancelOutcome(entry))
      }
      return
    }
    if (type === 'result') {
      if (entry.state === 'cancelling') {
        settle(entry, cancelOutcome(entry))
        return
      }
      if (msg.ok === true) {
        try {
          const result = decodeGraphDelegateResult(String(msg.resultJson ?? ''))
          settle(entry, { ok: true, result })
        } catch (err) {
          settle(entry, errorResponse(`[graph-delegate] 结果解码失败: ${err instanceof Error ? err.message : String(err)}`))
        }
      } else {
        const err = asRecord(msg.error)
        settle(entry, {
          ok: false,
          error: {
            name: String(err.name || 'Error'),
            message: String(err.message || '整图执行失败'),
            ...(typeof err.reason === 'string' ? { reason: err.reason } : {}),
            ...(typeof err.port === 'string' ? { port: err.port } : {}),
          },
        })
      }
    }
  }

  const onExit = (entry: Pending, code: number | null) => {
    if (entry.state === 'settled') return
    if (entry.state === 'cancelling') {
      log(`[graph-delegate] 受控进程已退出（取消流程）runId=${entry.runId} code=${code == null ? 'null' : code}`)
      settle(entry, cancelOutcome(entry), false)
      return
    }
    log(`[graph-delegate] 受控进程异常退出 runId=${entry.runId} code=${code == null ? 'null' : code}`)
    settle(entry, errorResponse(`[graph-delegate] 受控进程异常退出（code=${code == null ? 'null' : code}，runId=${entry.runId}）`), false)
  }

  const run = (rawReq: unknown): Promise<GraphDelegateResponse> => {
    const req = asRecord(rawReq)
    const runId = typeof req.runId === 'string' ? req.runId.trim() : ''
    if (!runId) return Promise.resolve(errorResponse('[graph-delegate] 缺少 runId'))
    if (pending.has(runId)) return Promise.resolve(errorResponse(`[graph-delegate] runId 正在执行中: ${runId}`))
    const graph = asRecord(req.graph)
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
      return Promise.resolve(errorResponse('[graph-delegate] 请求缺少 graph.nodes/graph.edges 数组'))
    }
    const opts = req.opts && typeof req.opts === 'object' ? (req.opts as GraphDelegateRequest['opts']) : undefined
    const request: GraphDelegateRequest = {
      runId,
      graph: { nodes: graph.nodes, edges: graph.edges as unknown[] },
      ...(opts ? { opts } : {}),
    }
    return new Promise<GraphDelegateResponse>((resolve) => {
      let child: GraphDelegateChild
      try {
        child = options.fork()
      } catch (err) {
        resolve(errorResponse(`[graph-delegate] 受控进程启动失败: ${err instanceof Error ? err.message : String(err)}`))
        return
      }
      const entry: Pending = {
        runId,
        request,
        child,
        resolve,
        state: 'starting',
        cancelReason: null,
        timeoutTimer: null,
        graceTimer: null,
      }
      pending.set(runId, entry)
      log(`[graph-delegate] fork runId=${runId}`)
      try {
        child.onMessage((message) => onMessage(entry, message))
        child.onExit((code) => onExit(entry, code))
      } catch (err) {
        settle(entry, errorResponse(`[graph-delegate] 受控进程挂接失败: ${err instanceof Error ? err.message : String(err)}`))
        return
      }
      entry.timeoutTimer = setTimeout(() => {
        if (entry.state === 'settled') return
        log(`[graph-delegate] timeout runId=${runId} after ${timeoutMs}ms`)
        requestCancel(entry, 'timeout')
      }, timeoutMs)
    })
  }

  const cancel = (runIdRaw: unknown): boolean => {
    const runId = typeof runIdRaw === 'string' ? runIdRaw.trim() : ''
    if (!runId) return false
    const entry = pending.get(runId)
    if (!entry) return false
    requestCancel(entry, 'cancel')
    return true
  }

  const dispose = () => {
    for (const entry of [...pending.values()]) {
      if (entry.state === 'settled') continue
      clearTimers(entry)
      settle(entry, errorResponse(`[graph-delegate] 宿主退出，任务中断: ${entry.runId}`, 'AbortError'))
    }
    pending.clear()
  }

  return {
    run,
    cancel,
    activeRunIds: () => [...pending.keys()],
    dispose,
  }
}
