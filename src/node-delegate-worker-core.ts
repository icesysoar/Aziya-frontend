/**
 * node-delegate-worker-core.ts — 受控进程侧协议核心（可单测，不依赖 Electron）
 * ============================================================================
 * 协议（主进程 ↔ 受控进程 MessagePort）：
 *   主 → 子：{ type: 'run', runId, nodeType, inputs, widgetValues }
 *            { type: 'cancel', runId, reason? }
 *   子 → 主：{ type: 'ready' }
 *            { type: 'cancel-ack', runId, hadTask }
 *            { type: 'result', runId, ok, outputs?, logs?, error? }
 * 受控进程只认点名节点（allowedNodeType），其余类型直接拒绝；
 * 每个 runId 一个 AbortController，取消消息按 runId 命中并 abort 对应任务。
 * ============================================================================
 */
import type { NodeDelegateErrorPayload, NodeDelegateLogEntry, NodeDelegateResult } from './node-delegate.ts'

export interface DelegateWorkerPort {
  onMessage(cb: (message: unknown) => void): void
  postMessage(message: unknown): void
}

export interface CreateDelegateWorkerOptions {
  executors: Record<string, unknown>
  allowedNodeType: string
  port: DelegateWorkerPort
}

export interface DelegateWorkerHandle {
  activeCount(): number
}

export function serializeDelegateError(err: unknown): NodeDelegateErrorPayload {
  if (err && typeof err === 'object') {
    const e = err as { name?: unknown; message?: unknown; reason?: unknown; port?: unknown }
    const payload: NodeDelegateErrorPayload = {
      name: String(e.name || 'Error'),
      message: String(e.message ?? err),
    }
    if (typeof e.reason === 'string' && e.reason) payload.reason = e.reason
    if (typeof e.port === 'string' && e.port) payload.port = e.port
    return payload
  }
  return { name: 'Error', message: String(err) }
}

export function createDelegateWorker(options: CreateDelegateWorkerOptions): DelegateWorkerHandle {
  const active = new Map<string, AbortController>()
  const { port, executors, allowedNodeType } = options

  const post = (message: unknown) => {
    try { port.postMessage(message) } catch { /* 主进程已退出：消息丢弃 */ }
  }

  const runTask = async (msg: Record<string, unknown>) => {
    const runId = String(msg.runId ?? '')
    const nodeType = String(msg.nodeType ?? '')
    const logs: NodeDelegateLogEntry[] = []
    const sendResult = (result: NodeDelegateResult) => post({ type: 'result', runId, ...result })
    if (!runId) return
    if (nodeType !== allowedNodeType) {
      sendResult({ ok: false, logs, error: { name: 'Error', message: `[node-delegate] 受控进程拒绝未点名节点类型: ${nodeType || '(空)'}` } })
      return
    }
    const executor = executors[nodeType]
    if (typeof executor !== 'function') {
      sendResult({ ok: false, logs, error: { name: 'Error', message: `[node-delegate] 受控进程找不到执行器: ${nodeType}` } })
      return
    }
    if (active.has(runId)) {
      sendResult({ ok: false, logs, error: { name: 'Error', message: `[node-delegate] runId 重复: ${runId}` } })
      return
    }
    const ac = new AbortController()
    active.set(runId, ac)
    const ctx = {
      log: (m: unknown) => { logs.push({ level: 'info', message: String(m) }) },
      warn: (m: unknown) => { logs.push({ level: 'warn', message: String(m) }) },
      signal: ac.signal,
    }
    try {
      const outputs = await Promise.resolve().then(() =>
        (executor as (i: unknown, w: unknown, c: unknown) => unknown)(msg.inputs ?? {}, msg.widgetValues ?? {}, ctx),
      )
      if (ac.signal.aborted) {
        sendResult({ ok: false, logs, error: { name: 'AbortError', message: `[node-delegate] 任务已取消: ${runId}` } })
      } else {
        sendResult({ ok: true, outputs: (outputs ?? {}) as Record<string, unknown>, logs })
      }
    } catch (err) {
      if (ac.signal.aborted) {
        sendResult({ ok: false, logs, error: { name: 'AbortError', message: `[node-delegate] 任务已取消: ${runId}` } })
      } else {
        sendResult({ ok: false, logs, error: serializeDelegateError(err) })
      }
    } finally {
      active.delete(runId)
    }
  }

  port.onMessage((raw) => {
    if (!raw || typeof raw !== 'object') return
    const msg = raw as Record<string, unknown>
    const type = String(msg.type || '')
    if (type === 'cancel') {
      const runId = String(msg.runId ?? '')
      const ac = active.get(runId)
      if (ac) {
        try { ac.abort() } catch { /* ignore */ }
      }
      post({ type: 'cancel-ack', runId, hadTask: !!ac })
      return
    }
    if (type === 'run') {
      void runTask(msg)
    }
  })

  return { activeCount: () => active.size }
}
