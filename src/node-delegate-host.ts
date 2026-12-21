/**
 * node-delegate-host.ts — 主进程侧委托宿主（不 import electron，可用真实子进程单测）
 * ============================================================================
 * 职责：
 * - 收到画布 `node-delegate:run` → 校验 runId / 点名节点类型 → fork 受控进程；
 * - 受控进程 ready 后下发 `{ type:'run', runId, nodeType, inputs, widgetValues }`；
 * - 收 `{ type:'result', runId, ... }` 回传结果，随后回收受控进程；
 * - 收 `node-delegate:cancel` → 向受控进程发 `{ type:'cancel', runId }`，
 *   宽限期内未确认则 kill()（死循环也能杀掉）；超时同理（reason:'timeout'）；
 * - 受控进程崩溃/异常退出只让本次委托返回失败信封，不影响主进程后续委托。
 * ============================================================================
 */
import { NODE_DELEGATE_TARGET_TYPE, type NodeDelegateResult } from './node-delegate.ts'

export interface DelegateChild {
  postMessage(message: unknown): void
  kill(): void
  onMessage(cb: (message: unknown) => void): void
  onExit(cb: (code: number | null) => void): void
}

export interface NodeDelegateHostOptions {
  /** 由主进程注入：Electron 下是 utilityProcess.fork(workerPath, ...)；单测注入 Node 子进程 */
  fork: () => DelegateChild
  allowedNodeType?: string
  /** 单次委托总超时（含受控进程启动握手），默认 30s */
  timeoutMs?: number
  /** 发出 cancel 后等待受控进程确认/退出的宽限期，到期强制 kill()，默认 300ms */
  cancelGraceMs?: number
  log?: (message: string) => void
}

export interface NodeDelegateHost {
  run(req: unknown): Promise<NodeDelegateResult>
  cancel(runId: unknown): boolean
  activeRunIds(): string[]
  dispose(): void
}

type CancelReason = 'cancel' | 'timeout'
type PendingState = 'starting' | 'running' | 'cancelling' | 'settled'

interface Pending {
  runId: string
  nodeType: string
  inputs: Record<string, unknown>
  widgetValues: Record<string, unknown>
  child: DelegateChild
  resolve: (result: NodeDelegateResult) => void
  state: PendingState
  cancelReason: CancelReason | null
  timeoutTimer: ReturnType<typeof setTimeout> | null
  graceTimer: ReturnType<typeof setTimeout> | null
}

function errorEnvelope(message: string, name = 'Error'): NodeDelegateResult {
  return { ok: false, error: { name, message }, logs: [] }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function createNodeDelegateHost(options: NodeDelegateHostOptions): NodeDelegateHost {
  const allowedNodeType = options.allowedNodeType || NODE_DELEGATE_TARGET_TYPE
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || 30000)
  const cancelGraceMs = Math.max(0, Number(options.cancelGraceMs ?? 300))
  const log = (message: string) => { try { options.log?.(message) } catch { /* 日志失败不影响协议 */ } }
  const pending = new Map<string, Pending>()

  const killChild = (entry: Pending) => {
    try { entry.child.kill() } catch { /* 已经退出 */ }
  }

  const cancelOutcome = (entry: Pending): NodeDelegateResult => {
    if (entry.cancelReason === 'timeout') {
      return errorEnvelope(`[node-delegate] 执行超时（${timeoutMs}ms）: ${entry.runId}`)
    }
    return errorEnvelope(`[node-delegate] 已取消任务: ${entry.runId}`, 'AbortError')
  }

  const clearTimers = (entry: Pending) => {
    if (entry.timeoutTimer) { clearTimeout(entry.timeoutTimer); entry.timeoutTimer = null }
    if (entry.graceTimer) { clearTimeout(entry.graceTimer); entry.graceTimer = null }
  }

  const settle = (entry: Pending, result: NodeDelegateResult, reap = true) => {
    if (entry.state === 'settled') return
    entry.state = 'settled'
    clearTimers(entry)
    pending.delete(entry.runId)
    if (reap) {
      killChild(entry)
      if (entry.cancelReason) log(`[node-delegate] 终止受控进程 runId=${entry.runId} reason=${entry.cancelReason}`)
    }
    entry.resolve(result)
  }

  const requestCancel = (entry: Pending, reason: CancelReason) => {
    if (entry.state === 'settled' || entry.state === 'cancelling') return
    entry.state = 'cancelling'
    entry.cancelReason = reason
    if (entry.timeoutTimer) { clearTimeout(entry.timeoutTimer); entry.timeoutTimer = null }
    try {
      entry.child.postMessage({ type: 'cancel', runId: entry.runId, reason })
    } catch { /* 子进程可能已崩，靠 exit/grace 兜底 */ }
    log(`[node-delegate] cancel runId=${entry.runId} reason=${reason}`)
    entry.graceTimer = setTimeout(() => {
      log(`[node-delegate] 取消未确认，强制终止受控进程 runId=${entry.runId}`)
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
        entry.child.postMessage({
          type: 'run',
          runId: entry.runId,
          nodeType: entry.nodeType,
          inputs: entry.inputs,
          widgetValues: entry.widgetValues,
        })
        log(`[node-delegate] run runId=${entry.runId} nodeType=${entry.nodeType}`)
      } catch (err) {
        settle(entry, errorEnvelope(`[node-delegate] 下发任务失败: ${err instanceof Error ? err.message : String(err)}`))
      }
      return
    }
    if (type === 'cancel-ack') {
      if (entry.state === 'cancelling') {
        log(`[node-delegate] 受控进程确认取消 runId=${entry.runId}`)
        settle(entry, cancelOutcome(entry))
      }
      return
    }
    if (type === 'result') {
      if (entry.state === 'cancelling') {
        settle(entry, cancelOutcome(entry))
        return
      }
      const logs = Array.isArray(msg.logs) ? (msg.logs as NodeDelegateResult['logs']) : []
      if (msg.ok === true) {
        settle(entry, { ok: true, outputs: asRecord(msg.outputs), logs })
      } else {
        const err = asRecord(msg.error)
        settle(entry, {
          ok: false,
          logs,
          error: {
            name: String(err.name || 'Error'),
            message: String(err.message || '节点委托执行失败'),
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
      log(`[node-delegate] 受控进程已退出（取消流程）runId=${entry.runId} code=${code == null ? 'null' : code}`)
      settle(entry, cancelOutcome(entry), false)
      return
    }
    log(`[node-delegate] 受控进程异常退出 runId=${entry.runId} code=${code == null ? 'null' : code}`)
    settle(entry, errorEnvelope(`[node-delegate] 受控进程异常退出（code=${code == null ? 'null' : code}，runId=${entry.runId}）`), false)
  }

  const run = (rawReq: unknown): Promise<NodeDelegateResult> => {
    const req = asRecord(rawReq)
    const runId = typeof req.runId === 'string' ? req.runId.trim() : ''
    const nodeType = typeof req.nodeType === 'string' ? req.nodeType : ''
    if (!runId) return Promise.resolve(errorEnvelope('[node-delegate] 缺少 runId'))
    if (pending.has(runId)) return Promise.resolve(errorEnvelope(`[node-delegate] runId 正在执行中: ${runId}`))
    if (nodeType !== allowedNodeType) {
      return Promise.resolve(errorEnvelope(`[node-delegate] 仅允许委托点名节点 ${allowedNodeType}，收到 ${nodeType || '(空)'}`))
    }
    return new Promise<NodeDelegateResult>((resolve) => {
      let child: DelegateChild
      try {
        child = options.fork()
      } catch (err) {
        resolve(errorEnvelope(`[node-delegate] 受控进程启动失败: ${err instanceof Error ? err.message : String(err)}`))
        return
      }
      const entry: Pending = {
        runId,
        nodeType,
        inputs: asRecord(req.inputs),
        widgetValues: asRecord(req.widgetValues),
        child,
        resolve,
        state: 'starting',
        cancelReason: null,
        timeoutTimer: null,
        graceTimer: null,
      }
      pending.set(runId, entry)
      log(`[node-delegate] fork runId=${runId} nodeType=${nodeType}`)
      try {
        child.onMessage((message) => onMessage(entry, message))
        child.onExit((code) => onExit(entry, code))
      } catch (err) {
        settle(entry, errorEnvelope(`[node-delegate] 受控进程挂接失败: ${err instanceof Error ? err.message : String(err)}`))
        return
      }
      entry.timeoutTimer = setTimeout(() => {
        if (entry.state === 'settled') return
        log(`[node-delegate] timeout runId=${runId} after ${timeoutMs}ms`)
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
      settle(entry, errorEnvelope(`[node-delegate] 宿主退出，任务中断: ${entry.runId}`, 'AbortError'))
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
