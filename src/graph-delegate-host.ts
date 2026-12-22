/**
 * graph-delegate-host.ts — A03 主进程侧整图委托宿主（不 import electron，可用真实子进程单测）
 *
 * 职责：
 * - 收 `graph-delegate:run` → 校验请求（runId + graph.nodes/edges 数组）→ fork 受控进程；
 * - 受控进程 ready 后下发 `{ type:'run', runId, request }`；
 * - 收 `{ type:'result', runId, ok, resultJson?, error? }` → 解码回传；随后回收受控进程；
 * - 收 `graph-delegate:cancel` → 发 `{ type:'cancel', runId }`，等 cancel-ack（或宽限期强制 kill）；
 * - 超时（reason:'timeout'）/崩溃只影响本次运行，不影响宿主后续运行。
 *
 * A05 keepAlive（默认关；主进程注入 true）：正常结束的受控进程留在温池里供下一次 run 复用，
 * 以便进程内 cook 缓存（opts.cache）跨 run 生效；取消/超时/崩溃/退出/dispose 一律弃用并回收，
 * 下一次 run 重新 fork。默认关时保持 A03 契约：一次 run 一个受控进程，结束即回收。
 */
import {
  decodeGraphDelegateResult,
  type GraphDelegateProgressFrame,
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
  /** A05：复用正常结束的受控进程（跨 run 保留进程内缓存）；默认 false = 每次 run 一个进程、结束即回收 */
  keepAlive?: boolean
  /** B05：受控进程运行中回传的进度帧（节点开跑 / 显式进度）；主进程经 IPC 推给渲染层 */
  onProgress?: (runId: string, frame: GraphDelegateProgressFrame) => void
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
  binding: ChildBinding | null
  resolve: (res: GraphDelegateResponse) => void
  state: PendingState
  cancelReason: CancelReason | null
  timeoutTimer: ReturnType<typeof setTimeout> | null
  graceTimer: ReturnType<typeof setTimeout> | null
}

/** 一个受控进程只挂一次消息/退出监听；当前归属的运行态写在 entry 上 */
interface ChildBinding {
  child: GraphDelegateChild
  entry: Pending | null
  exited: boolean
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
  const keepAlive = options.keepAlive === true
  const log = (message: string) => { try { options.log?.(message) } catch { /* 日志失败不影响协议 */ } }
  const pending = new Map<string, Pending>()
  /** 温池：正常结束、进程仍存活且空闲的受控进程（仅 keepAlive） */
  let warm: ChildBinding | null = null
  let disposed = false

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
    const binding = entry.binding
    if (binding) binding.entry = null
    if (reap) {
      // 仅「正常结果且未取消/超时、进程仍存活、宿主未销毁、keepAlive 开」才留温池；其余回收
      const canWarm = keepAlive && !disposed && !entry.cancelReason && !!binding && !binding.exited && warm === null
      if (canWarm && binding) {
        warm = binding
        log(`[graph-delegate] 保留受控进程待复用 runId=${entry.runId}`)
      } else {
        killChild(entry)
        if (entry.cancelReason) log(`[graph-delegate] 终止受控进程 runId=${entry.runId} reason=${entry.cancelReason}`)
      }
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
    if (type === 'progress') {
      // B05：活体进度帧只在本轮仍在跑时前推（取消中/已收束一律丢弃）
      if (entry.state !== 'running') return
      const frame = msg.frame
      if (!frame || typeof frame !== 'object') return
      const f = frame as GraphDelegateProgressFrame
      if (f.type !== 'node-start' && f.type !== 'node-progress' && f.type !== 'reset') return
      try { options.onProgress?.(entry.runId, f) } catch { /* 推送失败不影响执行 */ }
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

  const bindChild = (child: GraphDelegateChild): ChildBinding => {
    const binding: ChildBinding = { child, entry: null, exited: false }
    child.onMessage((message) => {
      const entry = binding.entry
      if (entry) onMessage(entry, message)
    })
    child.onExit((code) => {
      binding.exited = true
      if (warm === binding) warm = null
      const entry = binding.entry
      binding.entry = null
      if (entry) onExit(entry, code)
    })
    return binding
  }

  const dispatch = (entry: Pending): void => {
    try {
      entry.child.postMessage({ type: 'run', runId: entry.runId, request: entry.request })
      log(`[graph-delegate] run runId=${entry.runId} nodes=${entry.request.graph.nodes.length} edges=${entry.request.graph.edges.length}`)
    } catch (err) {
      if (entry.binding) entry.binding.exited = true
      settle(entry, errorResponse(`[graph-delegate] 下发任务失败: ${err instanceof Error ? err.message : String(err)}`))
    }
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
      let binding: ChildBinding | null = null
      let reused = false
      if (keepAlive && warm && !warm.exited) {
        binding = warm
        warm = null
        reused = true
      }
      if (!binding) {
        let child: GraphDelegateChild
        try {
          child = options.fork()
        } catch (err) {
          resolve(errorResponse(`[graph-delegate] 受控进程启动失败: ${err instanceof Error ? err.message : String(err)}`))
          return
        }
        try {
          binding = bindChild(child)
        } catch (err) {
          resolve(errorResponse(`[graph-delegate] 受控进程挂接失败: ${err instanceof Error ? err.message : String(err)}`))
          return
        }
        log(`[graph-delegate] fork runId=${runId}`)
      } else {
        log(`[graph-delegate] reuse runId=${runId}`)
      }
      const entry: Pending = {
        runId,
        request,
        child: binding.child,
        binding,
        resolve,
        state: reused ? 'running' : 'starting',
        cancelReason: null,
        timeoutTimer: null,
        graceTimer: null,
      }
      binding.entry = entry
      pending.set(runId, entry)
      entry.timeoutTimer = setTimeout(() => {
        if (entry.state === 'settled') return
        log(`[graph-delegate] timeout runId=${runId} after ${timeoutMs}ms`)
        requestCancel(entry, 'timeout')
      }, timeoutMs)
      if (reused) dispatch(entry)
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
    disposed = true
    if (warm) {
      const b = warm
      warm = null
      try { b.child.kill() } catch { /* 已退出 */ }
    }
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
