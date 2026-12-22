/**
 * graph-delegate-runner.ts — A03 整图执行观察层
 *
 * 仍调同一个 executeGraph（不新建第二套调度器），只在 opts 上挂观察回调：
 *   onNodeStart / onNodeRuntime 收集每个节点的固定 8 状态（等待/运行/完成/错误/停止/缓存/冻结/绕过）。
 * 输出转成 GraphDelegateRunResult，并经 encode→decode 归一化保证可过 wire 且保留 undefined 键。
 * 浏览器路径与受控进程路径都使用本函数，A03/A04 的对照才只差「在哪个进程跑」。
 */
import { executeGraph } from './core-execution-engine.ts'
import {
  encodeGraphDelegateResult,
  decodeGraphDelegateResult,
  evaluationStatusToGraphStatus,
  finalizeGraphStatuses,
  type GraphDelegateRunResult,
  type GraphDelegateRunOptions,
  type GraphDelegateErrorEntry,
  type GraphDelegateNodeLogEntry,
  type GraphDelegateProgressFrame,
  type GraphStatus,
} from './graph-delegate.ts'

export interface ObservedRunOptions extends GraphDelegateRunOptions {
  signal?: AbortSignal
  /** 受控进程内持久缓存（worker 核心在 request.opts.cache=true 时注入；浏览器路径直接传自己的 cookCache） */
  cookCache?: import('./node-cook-cache.ts').NodeCookCache
  /** B05：运行中活体进度帧出口（受控进程核心接到 worker → 宿主 → 画布；缺省不上报） */
  onProgressFrame?: (frame: GraphDelegateProgressFrame) => void
}

/**
 * 把裸节点（A02 plain：widgetValues 在顶层）还原成引擎认识的画布节点形状
 * （data.nodeType + data.widgetValues + 执行语义键），画布节点原样透传。
 */
export function toEngineNodes(nodes: readonly unknown[]): any[] {
  return (nodes || []).map((raw) => {
    const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
    const data = (n.data && typeof n.data === 'object' ? { ...n.data } : {}) as Record<string, any>
    const nodeType = String(data.nodeType ?? n.nodeType ?? n.type ?? '')
    data.nodeType = nodeType
    if (n.widgetValues && typeof n.widgetValues === 'object') data.widgetValues = n.widgetValues
    else if (!data.widgetValues || typeof data.widgetValues !== 'object') data.widgetValues = {}
    return {
      ...n,
      id: String(n.id ?? ''),
      type: String(n.type ?? nodeType),
      position: n.position && typeof n.position === 'object' ? n.position : { x: 0, y: 0 },
      data,
    }
  })
}

export async function runGraphObserved(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  opts: ObservedRunOptions = {},
): Promise<GraphDelegateRunResult> {
  const engineNodes = toEngineNodes(nodes)
  const liveStatuses: Record<string, GraphStatus> = {}
  const nodeLogs: GraphDelegateNodeLogEntry[] = []
  const raw = await executeGraph(engineNodes, edges as any[], {
    ...(opts.targetIds ? { targetIds: opts.targetIds } : {}),
    ...(opts.inputSeeds ? { inputSeeds: opts.inputSeeds } : {}),
    ...(opts.cacheNamespace ? { cacheNamespace: opts.cacheNamespace } : {}),
    ...(opts.cookCache ? { cookCache: opts.cookCache } : {}),
    ...(opts.page ? { page: opts.page } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    onNodeStart: (id: string, type?: string) => {
      liveStatuses[id] = '运行'
      // B05：节点开跑即时回流（画布把 this node 标 running 并起真实时间进度时钟）
      opts.onProgressFrame?.({ type: 'node-start', nodeId: id, ...(type ? { nodeType: String(type) } : {}) })
    },
    // B05：执行器 reportProgress(nodeId, p) 的显式进度（真值），null = 清掉该节点进度
    onNodeProgress: (id: string, p: { value?: number; max?: number; node?: string } | null) => {
      if (!p) {
        opts.onProgressFrame?.({ type: 'node-progress', nodeId: id, progress: null })
        return
      }
      const progress: { value: number; max: number; node?: string } = {
        value: Number(p.value) || 0,
        max: Number(p.max) || 0,
      }
      if (p.node !== undefined) progress.node = String(p.node)
      opts.onProgressFrame?.({ type: 'node-progress', nodeId: id, progress })
    },
    onNodeRuntime: (id: string, runtime: any) => {
      const mapped = evaluationStatusToGraphStatus(runtime?.evaluation?.status)
      if (mapped) liveStatuses[id] = mapped
    },
    // B02：结构化节点日志逐条收下（顺序即引擎发出顺序），随结果回传画布日志面板
    onNodeLog: (entry: any) => {
      const item: GraphDelegateNodeLogEntry = {
        nodeId: String(entry?.nodeId ?? ''),
        message: String(entry?.message ?? ''),
      }
      if (entry?.type !== undefined) item.type = String(entry.type)
      if (entry?.level !== undefined) item.level = String(entry.level)
      if (entry?.page !== undefined) item.page = String(entry.page)
      nodeLogs.push(item)
    },
  })

  const allIds = (nodes as any[]).map((n) => String(n?.id ?? '')).filter(Boolean)
  const statuses = finalizeGraphStatuses(allIds, raw as any, liveStatuses)

  const result: GraphDelegateRunResult = {
    results: [...raw.results.entries()].map(([id, out]) => [
      String(id),
      out && typeof out === 'object' ? (out as Record<string, unknown>) : {},
    ]),
    logs: (raw.logs || []).map((l: unknown) => String(l)),
    errors: (raw.errors || []).map((e: any): GraphDelegateErrorEntry => {
      const entry: GraphDelegateErrorEntry = {
        nodeId: String(e?.nodeId ?? ''),
        error: String(e?.error ?? ''),
      }
      if (e?.nodeType !== undefined) entry.nodeType = String(e.nodeType)
      if (e?.port !== undefined) entry.port = String(e.port)
      if (e?.reason !== undefined) entry.reason = String(e.reason)
      if (e?.errorKind !== undefined) entry.errorKind = String(e.errorKind)
      if (e?.errorCode !== undefined) entry.errorCode = String(e.errorCode)
      if (e?.innerNodeId !== undefined) entry.innerNodeId = String(e.innerNodeId)
      if (e?.innerNodeType !== undefined) entry.innerNodeType = String(e.innerNodeType)
      return entry
    }),
    order: (raw.order || []).map((x: unknown) => String(x)),
    bypassed: (raw.bypassed || []).map((x: unknown) => String(x)),
    fragments: (raw.fragments || []).map((x: unknown) => String(x)),
    statuses,
    nodeLogs,
  }
  // 归一化：确保 undefined 键保留、结果可 JSON 文本传输且严格相等
  return decodeGraphDelegateResult(encodeGraphDelegateResult(result))
}
