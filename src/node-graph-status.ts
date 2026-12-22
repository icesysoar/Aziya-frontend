/**
 * node-graph-status.ts — 节点固定 8 状态（等待/运行/完成/错误/停止/缓存/冻结/绕过）的唯一判据。
 *
 * 同一份状态枚举来自整图委托协议（GRAPH_STATUS，顺序一致）；
 * 节点瓦片、运行条、自动化 shell_node_inspect 三处都只调这里的函数，不各写一套映射。
 * 纯函数、不依赖 Vue / DOM。
 *
 * 判据优先级：绕过(bypass) > 冻结(frozen) > 运行/缓存/错误/停止/完成 > 等待。
 * 数据来源合并读取：节点数据（data.bypass / data.frozen）+ 界面运行态表（nodeStatus 的 running/done/error）
 * + 运行时表（nodeRuntime 的 idle/cooking/done/error/aborted/frozen/cached/stale）+ 错因文本。
 */
import { GRAPH_STATUS, type GraphStatus } from './graph-delegate.ts'

export const NODE_GRAPH_STATUS = GRAPH_STATUS
export type NodeGraphStatus = GraphStatus

export interface NodeGraphStatusInput {
  /** 节点数据（只读 data.bypass / data.frozen） */
  data?: Record<string, unknown> | null
  /** core-node-status 的 nodeStatus 原值（running/done/error） */
  runStatus?: string | null
  /** core-node-status 的 nodeRuntime 读数（{ status, cached }） */
  runtime?: { status?: string; cached?: boolean } | null
  /** 节点错因文本（有错因即错误） */
  errorText?: string | null
}

export function resolveNodeGraphStatus(input: NodeGraphStatusInput | null | undefined): NodeGraphStatus {
  const data = input?.data || {}
  if (data.bypass === true) return '绕过'
  if (data.frozen === true) return '冻结'
  const runStatus = String(input?.runStatus || '')
  const runtime = input?.runtime || {}
  const rt = String(runtime.status || '')
  if (rt === 'frozen') return '冻结'
  if (runStatus === 'running' || rt === 'cooking') return '运行'
  if (rt === 'cached' || runtime.cached === true) return '缓存'
  if (runStatus === 'error' || rt === 'error' || input?.errorText) return '错误'
  if (rt === 'aborted') return '停止'
  if (runStatus === 'done' || rt === 'done') return '完成'
  return '等待'
}

export interface NodeGraphStatusSources {
  runStatusOf?: (id: string) => string | undefined | null
  runtimeOf?: (id: string) => { status?: string; cached?: boolean } | null | undefined
  errorTextOf?: (id: string) => string | undefined | null
}

/** 运行条用：按节点清单统计固定 8 状态各有多少个（八键恒在，计数从 0 起） */
export function summarizeNodeGraphStatuses(
  nodes: readonly unknown[],
  sources: NodeGraphStatusSources = {},
): Record<NodeGraphStatus, number> {
  const counts = Object.fromEntries(NODE_GRAPH_STATUS.map((s) => [s, 0])) as Record<NodeGraphStatus, number>
  for (const raw of nodes || []) {
    if (!raw || typeof raw !== 'object') continue
    const n = raw as { id?: unknown; data?: Record<string, unknown> }
    const id = String(n.id ?? '')
    if (!id) continue
    const status = resolveNodeGraphStatus({
      data: n.data,
      runStatus: sources.runStatusOf?.(id),
      runtime: sources.runtimeOf?.(id),
      errorText: sources.errorTextOf?.(id),
    })
    counts[status]++
  }
  return counts
}
