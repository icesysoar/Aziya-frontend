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
  type GraphDelegateRunResult,
  type GraphDelegateRunOptions,
  type GraphDelegateErrorEntry,
  type GraphStatus,
} from './graph-delegate.ts'

export interface ObservedRunOptions extends GraphDelegateRunOptions {
  signal?: AbortSignal
}

export async function runGraphObserved(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  opts: ObservedRunOptions = {},
): Promise<GraphDelegateRunResult> {
  const liveStatuses: Record<string, GraphStatus> = {}
  const raw = await executeGraph(nodes as any[], edges as any[], {
    ...(opts.targetIds ? { targetIds: opts.targetIds } : {}),
    ...(opts.inputSeeds ? { inputSeeds: opts.inputSeeds } : {}),
    ...(opts.cacheNamespace ? { cacheNamespace: opts.cacheNamespace } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    onNodeStart: (id: string) => {
      liveStatuses[id] = '运行'
    },
    onNodeRuntime: (id: string, runtime: any) => {
      const mapped = evaluationStatusToGraphStatus(runtime?.evaluation?.status)
      if (mapped) liveStatuses[id] = mapped
    },
  })

  const statuses: Record<string, GraphStatus> = {}
  const allIds = (nodes as any[]).map((n) => String(n?.id ?? '')).filter(Boolean)
  const bypassedSet = new Set((raw.bypassed || []).map((x: unknown) => String(x)))
  const errorIds = new Set((raw.errors || []).map((e: any) => String(e?.nodeId ?? '')))
  for (const id of allIds) {
    if (bypassedSet.has(id)) statuses[id] = '绕过'
    else if (errorIds.has(id)) statuses[id] = '错误'
    else if (liveStatuses[id]) statuses[id] = liveStatuses[id]
    else if (raw.results?.has?.(id)) statuses[id] = '完成'
    else statuses[id] = '等待'
  }
  for (const id of bypassedSet) if (!(id in statuses)) statuses[id] = '绕过'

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
      return entry
    }),
    order: (raw.order || []).map((x: unknown) => String(x)),
    bypassed: (raw.bypassed || []).map((x: unknown) => String(x)),
    fragments: (raw.fragments || []).map((x: unknown) => String(x)),
    statuses,
  }
  // 归一化：确保 undefined 键保留、结果可 JSON 文本传输且严格相等
  return decodeGraphDelegateResult(encodeGraphDelegateResult(result))
}
