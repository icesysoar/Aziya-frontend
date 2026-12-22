/**
 * graph-delegate-worker-core.ts — A03 受控进程侧整图执行协议核心（可单测，不依赖 Electron）
 *
 * 协议（主进程 ↔ 受控进程）：
 *   主 → 子：{ type:'run', runId, request:{ runId, graph:{nodes,edges}, opts? } }
 *            { type:'cancel', runId, reason? }
 *   子 → 主：{ type:'ready' }（由入口发）
 *            { type:'cancel-ack', runId, hadTask }
 *            { type:'result', runId, ok, resultJson?, error? }
 * 每个 runId 一个 AbortController → 传给引擎 signal；取消按 runId 命中并中止整图运行。
 * 不依赖 window/document；真实执行走 runGraphObserved（与浏览器路径同一个 executeGraph）。
 */
import {
  encodeGraphDelegateResult,
  type GraphDelegateRequest,
  type GraphDelegateRunResult,
} from './graph-delegate.ts'
import { runGraphObserved, type ObservedRunOptions } from './graph-delegate-runner.ts'
import { NodeCookCache } from './node-cook-cache.ts'

export interface GraphDelegateWorkerPort {
  onMessage(cb: (message: unknown) => void): void
  postMessage(message: unknown): void
}

export type GraphRunFn = (
  nodes: readonly unknown[],
  edges: readonly unknown[],
  opts?: ObservedRunOptions,
) => Promise<GraphDelegateRunResult>

export interface CreateGraphDelegateWorkerOptions {
  port: GraphDelegateWorkerPort
  runGraph?: GraphRunFn
  maxGraphNodes?: number
}

export interface GraphDelegateWorkerHandle {
  activeCount(): number
}

function errorPayload(err: unknown, fallback: string): { name: string; message: string } {
  if (err && typeof err === 'object') {
    const e = err as { name?: unknown; message?: unknown }
    return { name: String(e.name || 'Error'), message: String(e.message ?? fallback) }
  }
  return { name: 'Error', message: String(err ?? fallback) }
}

export function createGraphDelegateWorker(options: CreateGraphDelegateWorkerOptions): GraphDelegateWorkerHandle {
  const { port } = options
  const runGraph = options.runGraph || runGraphObserved
  const maxNodes = Math.max(1, Number(options.maxGraphNodes) || 20000)
  const active = new Map<string, AbortController>()
  // A05：受控进程内持久 cook 缓存（跨 run 保留）；仅当请求 opts.cache=true（调用方带 cookCache）时启用
  const cookCache = new NodeCookCache()

  const post = (message: unknown) => {
    try { port.postMessage(message) } catch { /* 主进程已退出：丢弃 */ }
  }

  const runTask = async (rawMsg: Record<string, unknown>) => {
    const runId = String(rawMsg.runId ?? '')
    if (!runId) return
    const request = (rawMsg.request && typeof rawMsg.request === 'object' ? rawMsg.request : {}) as Partial<GraphDelegateRequest>
    const graph = request.graph
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
      post({ type: 'result', runId, ok: false, error: { name: 'Error', message: '[graph-delegate] 请求缺少 graph.nodes/graph.edges' } })
      return
    }
    if (graph.nodes.length > maxNodes || graph.edges.length > maxNodes * 4) {
      post({ type: 'result', runId, ok: false, error: { name: 'Error', message: `[graph-delegate] 图规模超限: nodes=${graph.nodes.length} edges=${graph.edges.length}` } })
      return
    }
    if (active.has(runId)) {
      post({ type: 'result', runId, ok: false, error: { name: 'Error', message: `[graph-delegate] runId 重复: ${runId}` } })
      return
    }
    const ac = new AbortController()
    active.set(runId, ac)
    const opts = (request.opts && typeof request.opts === 'object' ? request.opts : {}) as ObservedRunOptions
    try {
      const result = await runGraph(graph.nodes, graph.edges, {
        ...opts,
        ...(opts.cache ? { cookCache } : {}),
        signal: ac.signal,
        // B05：运行中把进度帧活体发回主进程（节点开跑 / 显式进度；已取消后不再发）
        onProgressFrame: (frame) => {
          if (ac.signal.aborted) return
          post({ type: 'progress', runId, frame })
        },
      })
      const resultJson = encodeGraphDelegateResult(result)
      if (ac.signal.aborted) {
        post({
          type: 'result',
          runId,
          ok: false,
          error: { name: 'AbortError', message: `[graph-delegate] 已取消运行: ${runId}` },
          resultJson,
        })
      } else {
        post({ type: 'result', runId, ok: true, resultJson })
      }
    } catch (err) {
      post({ type: 'result', runId, ok: false, error: errorPayload(err, '整图执行失败') })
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
      if (ac && !ac.signal.aborted) {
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
