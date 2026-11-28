/**
 * stock-pipeline-container.ts — 「容器」实例子图节点的后端执行器（，2026-10-04）。
 * 股票图五阶段选中「转换为实例子图」（data.subgraph，use-instance-container.ts 零新建），运行时对本子图跑 executeGraph，并把 run/各阶段/real K 线落 sqlite（三表见 stock-pipeline-db.ts）。
 * 为什么住 src/mock/：'容器' 是 CJK 类型 id，R18 禁 node.json 用 CJK、R3 要求包内 executor 必配 node.json ⇒ 包目录过不去；由 run-surface.assembleRunners() 显式登记（provenance 'pipeline-container'）。
 * gating：子图里没有 st.* 子节点的容器 = 其他页的容器，保持 _passthrough 同形返回、零落库零执行。落库：mock 行情留 run/stages 不进 daily_kline（seed42 自欺）；real 逐日 REPLACE。
 * 前端画布走 node-executors 薄代理进本实现（§1.6 同一份），source 标 'canvas-proxy' 与机器面 'machine' 分账。
 */
import { executeGraph } from '../../../src/core-execution-engine.ts'
import { CONTAINER_TYPE } from '../../../src/core-container-type.ts'
// : gating 判据住在前后端共读的那一叶 —— 画布那侧的代理也要问同一句，而它不能 import 本文件
import { isStockPipelineSubgraph } from '../../../src/node-graph-contract.ts'
// : 「带 id 而内容没解开」那句话与画布侧代理共读同一个函数（两处各写迟早不一致）
import { unresolvedRefReason } from '../../../src/node-blueprint-ref.ts'
import {
  recordPipelineRun,
  recordPipelineStages,
  upsertDailyKline,
  type KlineRow,
} from './stock-pipeline-db.ts'
// 类型 id 唯一定义处在 workflow-engine/container-type.ts（零依赖叶子，前后端共读）；此处 re-export 保持老引用
export { CONTAINER_TYPE }

/** 引擎形状执行器（与 run-surface.assembleRunners 的 map 同形） */
export type RunnerExecutor = (
  inputs: Record<string, unknown>,
  wv: Record<string, unknown>,
  ctx: Record<string, unknown>,
) => unknown

interface SubgraphLike {
  nodes?: unknown
  links?: unknown
  outputs?: unknown
  name?: unknown
}

interface ContainerNodeLike {
  id?: unknown
  data?: {
    subgraph?: SubgraphLike
    nodeType?: unknown
    label?: unknown
    pipelineSource?: unknown
    widgetValues?: Record<string, unknown>
  } & Record<string, unknown>
}

interface ExecOutcome {
  results: Map<string, Record<string, unknown>>
  order: string[]
  errors: Array<{ nodeId?: unknown; error?: unknown }>
  duration?: number
}

/** 子节点类型键：data.nodeType 优先回落 type（与 run-surface.typesInGraph 同一口径） */
function childTypeOf(n: unknown): string {
  const d = (n as { data?: { nodeType?: unknown } } | null)?.data
  const t = d && typeof d.nodeType === 'string' && d.nodeType ? d.nodeType : (n as { type?: unknown } | undefined)?.type
  return String(t ?? '')
}

/** gating 判据的旧 import 路径仍然可用（判据本体在 graph-contract.ts，两侧共读那一份） */
export { isStockPipelineSubgraph }

/** 与 run-surface._passthrough / node-executors._passthrough 同形（非 stock 容器零行为变化） */
function passthroughShape(inputs: Record<string, unknown>): Record<string, unknown> {
  const vals = Object.values(inputs || {})
  return { OUTPUT: vals[0], ALL: vals }
}

/** 把手 id → 端口名（`type:KLINE:JSON` → `KLINE`；口径同 lib/node-type-names.handlePortOf） */
function portOfHandle(handle: unknown): string {
  const h = String(handle ?? '')
  if (!h.startsWith('type:')) return h
  const body = h.slice(5)
  const i = body.lastIndexOf(':')
  return i > 0 ? body.slice(0, i) : body
}

function newRunId(): string {
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 造「容器」执行器。deps.executors 必须传**同一张总表**（注入模式下引擎 :223 不回落
 * nodeRegistry）—— 嵌套容器递归、st.* 冷扫描执行器都从这张表解析。
 *
 * deps.runGeneric（2026-10-04 合并云端时补的一格）：不是炒股流水线的容器**必须**交给通用
 * 递归口，而不是同形透传。透传就是「界面显示这颗跑完了而里面一个节点都没执行」——
 * 本仓数过的那类假成功，也是 那条引擎侧兜底存在的全部理由；这一型既然注册了执行器，
 * 引擎那条兜底就让位给本函数，所以"别域的容器怎么办"必须在**这里**有答案，不能没有答案。
 * 没注 runGeneric 时仍按旧行为（单测直调本函数、只想验炒股那一条路时不必拖进整张表）。
 */
export function createContainerExecutor(deps: {
  executors: Record<string, RunnerExecutor>
  runGeneric?: RunnerExecutor
}): RunnerExecutor {
  return async (inputs, _wv, ctx) => {
    const node = (ctx as { __currentNode?: ContainerNodeLike } | undefined)?.__currentNode
    const sub = node?.data?.subgraph
    if (sub && !isStockPipelineSubgraph(sub)) {
      if (deps.runGeneric) return deps.runGeneric(inputs, _wv, ctx)
      return passthroughShape(inputs)
    }
    if (!sub) {
      // 带着 blueprintId 而现在没有内容 ⇒ 不是"这颗容器是空的"，是**那份定义没解开**。
      // 同形透传 = 界面显示跑完了而里面一个节点都没执行（本仓数过的那类假成功），必须点名。
      const why = unresolvedRefReason(node)
      if (why) throw new Error(`容器里那份蓝图没能解开：${why}`)
      return passthroughShape(inputs)
    }

    const nodes = (Array.isArray(sub.nodes) ? sub.nodes : []) as Array<Record<string, unknown>>
    const links = (Array.isArray(sub.links) ? sub.links : []) as never
    const started = Date.now()
    const res = (await executeGraph(nodes as never, links, {
      executors: deps.executors as never,
      log: (ctx as { log?: (m: string) => void } | undefined)?.log,
    })) as unknown as ExecOutcome
    const durationMs = Math.max(0, Math.round(res.duration ?? Date.now() - started))
    const ok = res.errors.length === 0
    const source =
      String(node?.data?.pipelineSource ?? 'machine') === 'canvas-proxy' ? 'canvas-proxy' : 'machine'
    const runId = newRunId()

    recordPipelineRun({
      runId,
      containerNodeId: String(node?.id ?? ''),
      containerName: String(node?.data?.label ?? sub.name ?? ''),
      source,
      ok,
      durationMs,
      order: res.order,
    })

    // 阶段账：按拓扑序逐子节点记录；错误的节点记 error 不记 ports（不许空结果冒充成功）
    const stageRows = res.order.map((id, i) => {
      const child = nodes.find((n) => String(n?.id ?? '') === id)
      return {
        nodeId: id,
        nodeType: childTypeOf(child),
        order: i,
        ports: (res.results.get(id) ?? null) as unknown,
        error: null as string | null,
      }
    })
    for (const e of res.errors) {
      const id = String(e?.nodeId ?? '')
      const hit = stageRows.find((s) => s.nodeId === id)
      const msg = String(e?.error ?? 'unknown')
      if (hit) hit.error = msg
      else stageRows.push({ nodeId: id, nodeType: '(未入拓扑序)', order: stageRows.length, ports: null, error: msg })
    }
    recordPipelineStages(runId, stageRows)

    // real K 线沉淀：只认 st.prices 子节点输出的 KLINE.source 以 real: 开头者（mock 不落）
    const klineRows: KlineRow[] = []
    for (const n of nodes) {
      if (childTypeOf(n) !== 'st.prices') continue
      const ports = res.results.get(String(n?.id ?? '')) as
        | { KLINE?: { source?: unknown; closes?: unknown; points?: unknown; volumes?: unknown; asOf?: unknown } }
        | undefined
      const k = ports?.KLINE
      const src = String(k?.source ?? '')
      if (!k || !src.startsWith('real:')) continue
      const code = src.slice('real:'.length).trim() || String((n?.data as { widgetValues?: { code?: unknown } })?.widgetValues?.code ?? '')
      const points = (Array.isArray(k.points) ? k.points : []) as Array<{ date?: unknown; close?: unknown }>
      const vols = Array.isArray(k.volumes) ? (k.volumes as unknown[]) : null
      points.forEach((p, i) => {
        const date = String(p?.date ?? '')
        const close = Number(p?.close)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close)) return
        const v = vols ? Number(vols[i]) : NaN
        klineRows.push({
          code,
          tradeDate: date,
          open: close, // 妙想 real 通道只保收盘+量（open/high/low 允许 = close，契约）
          high: close,
          low: close,
          close,
          volume: Number.isFinite(v) ? v : 0,
          source: src,
          asOf: String(k.asOf ?? ''),
        })
      })
    }
    const klineUpserted = klineRows.length ? upsertDailyKline(klineRows) : 0

    // 容器出口：把 outputs 端口壳映射回内部节点的那份端口值（from 记的就是接的是谁）
    const outPorts: Record<string, unknown> = {}
    const outShells = (Array.isArray(sub.outputs) ? sub.outputs : []) as Array<{
      id?: unknown
      from?: { nodeId?: unknown; handle?: unknown }
    }>
    for (const shell of outShells) {
      const inner = res.results.get(String(shell?.from?.nodeId ?? ''))
      if (!inner) continue
      const port = portOfHandle(shell?.from?.handle)
      outPorts[String(shell?.id ?? '')] = port && port in inner ? inner[port] : Object.values(inner)[0]
    }
    outPorts.PIPELINE = {
      runId,
      ok,
      stages: stageRows.length,
      errors: res.errors.length,
      durationMs,
      source,
      klineUpserted,
    }
    return outPorts
  }
}
