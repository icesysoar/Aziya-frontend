/**
 * subgraph-run.ts — 容器（子图）节点的递归执行（用户 2026-10-04「跟 ComfyUI 子工作流一样」）。
 * 补的是断链：容器执行器出现前，带 data.subgraph 的节点按「没有执行器」走 _passthrough，里面三颗一次不跑而
 * 界面显示成功（§1.6 拿空结果冒充成功）。
 * 判据是「带不带子图」不是类型名（与 applyBypass 读 data.bypass 同手法，引擎处理结构不处理型号）。
 * 三条语义：① 外壳被外部连线的端口按 drivenInputIds 递进内部（数据口走 inputSeeds，参数提升走 widgetValues
 * 运行时覆盖）；② 里面的失败=容器失败，不吞不降级；③ 每个输出端口按它记的内部落点交回，没记的不猜最近。
 */
import { handlePortTypeOf, isEdgeTypeMismatch, parsePortName } from './node-port-types.ts'
import { drivenInputIds, paramCellOf, portSourceOf, readMinInputs } from './node-subgraph-interface.ts'
import { readPromotedParams, shellBypassTogglesOf } from './node-promote.ts'
import { applyShellToggleBypass } from './node-bypass.ts'
import { readWidgetSpec } from './node-widget-spec.ts'
import { networkAcceptsNode, normalizeNetworkType, type NetworkKindDef } from './core-network-kind.ts'
import { isDataCarrier, type DataCarrier } from './core-data-carrier.ts'
import type { AnyShellPort, EdgeLike } from './node-subgraph-interface.ts'

const CARRIER_INPUT_KEY = '__carrier__'
interface CarrierView { byPort?: Record<string, unknown[]>; carriers?: unknown[] }

function hasCarrier(v: unknown): boolean {
  return isDataCarrier(v) || (Array.isArray(v) && v.some(isDataCarrier))
}

function carrierViewOf(inputs: Record<string, unknown> | null | undefined): CarrierView | null {
  if (!inputs || typeof inputs !== 'object') return null
  const attached = inputs[CARRIER_INPUT_KEY] as CarrierView | undefined
  if (attached && attached.byPort && typeof attached.byPort === 'object' && Array.isArray(attached.carriers)) return attached
  const byPort: Record<string, unknown[]> = {}
  const carriers: unknown[] = []
  for (const [port, v] of Object.entries(inputs)) {
    if (port === CARRIER_INPUT_KEY) continue
    const found: unknown[] = []
    if (isDataCarrier(v)) found.push(v)
    else if (Array.isArray(v)) {
      for (const item of v) if (isDataCarrier(item)) found.push(item)
    }
    if (found.length) { byPort[port] = found; carriers.push(...found) }
  }
  return carriers.length ? { byPort, carriers } : null
}

function carrierOfResult(got: Record<string, unknown>, portName: string): DataCarrier | null {
  const attached = got[CARRIER_INPUT_KEY]
  if (isDataCarrier(attached)) return attached
  const atPort = got[portName]
  if (isDataCarrier(atPort)) return atPort
  if (Array.isArray(atPort)) {
    const hit = atPort.find(isDataCarrier)
    if (isDataCarrier(hit)) return hit
  }
  const view = carrierViewOf(got)
  const hit = view?.carriers?.find(isDataCarrier)
  return isDataCarrier(hit) ? hit : null
}
/** 递归执行口：由引擎注入（见 execution-engine 的 ctx.runGraph），本文件不 import 引擎 ⇒ 没有循环依赖 */
export type RunGraphFn = (
  nodes: unknown[],
  edges: unknown[],
  extra?: Record<string, unknown>,
) => Promise<{
  results: Map<string, Record<string, unknown>>
  logs: string[]
  errors: Array<{
    nodeId?: string
    nodeType?: string
    error?: string
    reason?: string
    port?: string
    innerNodeId?: string
    innerNodeType?: string
    errorKind?: string
    errorCode?: number
  }>
}>

interface ContainerCtx {
  __currentNode?: { id?: string; data?: Record<string, unknown> }
  edges?: EdgeLike[]
  runGraph?: RunGraphFn
  /** 引擎注入的节点定义查询（用于类型化网络准入校验）；缺席时校验自动跳过 */
  getNodeDef?: (type: string) => Record<string, unknown> | null
  log?: (m: string) => void
  warn?: (m: string) => void
}

/**
 * 这颗节点是不是「带内容的容器」。
 * 只认结构不认名：蓝图型容器（`data.blueprintId`）没有内联内容，本文件不管它 ——
 * 它的执行要先把蓝图 defs 取进来，那是另一件事，别在这里假装已经支持。
 */
export function isContainerNode(node: unknown): boolean {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  const sg = data?.subgraph
  return !!sg && typeof sg === 'object' && !Array.isArray(sg)
}

/** 子图里的内部连线：`links` 是真源，兼容旧文档里的 `edges`（与下钻载入那一份同口径） */
function innerEdgesOf(sub: Record<string, unknown>): EdgeLike[] {
  const links = Array.isArray(sub.links) ? sub.links : []
  const legacy = Array.isArray(sub.edges) ? sub.edges : []
  const src = links.length ? links : legacy
  return src.map((raw, i) => {
    const lk = (raw || {}) as Record<string, unknown>
    return {
      id: String(lk.id != null ? lk.id : `i_${i}`),
      source: String(lk.source ?? ''),
      target: String(lk.target ?? ''),
      sourceHandle: (lk.sourceHandle ?? null) as string | null,
      targetHandle: (lk.targetHandle ?? null) as string | null,
    }
  })
}

/** 一个壳端口的端口名（引擎 collectInputs 用的就是这一套把手解析，两处必须同一个答案） */
function portKeyOf(port: AnyShellPort | null | undefined): string {
  return parsePortName(String((port as { id?: unknown } | null | undefined)?.id ?? ''))
}

/**
 * 容器执行器。签名与引擎的执行器完全一致 `(inputs, widgetValues, ctx)`，
 * 所以两条运行路（浏览器 executeGraph / 机器面 run-surface 注入的 map）都能直接用，
 * 不需要为机器面再抄一份。
 */
export async function runContainerSubgraph(
  inputs: Record<string, unknown> | null | undefined,
  /**
   * 这颗**壳自己**的值袋（`data.widgetValues`）。引用壳上填的参数值住在这里 —— 按壳端口 id 记，
   * 不按 widget 名（同一颗蓝图里两颗内部节点可能有同名格子，按名记就会互相盖）。
   * 实例容器用不上它（值直接写在内部那一格），所以缺省空袋是合法输入。
   */
  hostWv: Record<string, unknown> | null | undefined,
  ctx: ContainerCtx | null | undefined,
): Promise<Record<string, unknown>> {
  const node = ctx?.__currentNode
  const data = node?.data
  const sub = data?.subgraph as Record<string, unknown> | undefined
  const label = String(data?.label || data?.blueprintName || data?.nodeType || '容器')
  if (!sub) throw new Error(`${label}：这颗容器没有子图内容（data.subgraph 缺失）—— 双击进去把节点放进来，或把它拆回普通节点`)
  if (typeof ctx?.runGraph !== 'function') {
    // 递归口是引擎给的。缺它只在「执行器被脱离引擎单独调用」时发生（单测直调、或将来别的宿主）。
    // 这种情况必须抛而不是静默交回空：空 = 上面那颗容器看起来"跑成功了"。
    throw new Error(`${label}：递归执行口（ctx.runGraph）没挂上 —— 容器只能由图执行引擎驱动`)
  }
  const innerSrc = Array.isArray(sub.nodes) ? (sub.nodes as Array<Record<string, unknown>>) : []
  if (!innerSrc.length) throw new Error(`${label}：里面一个节点都没有 —— 空容器交不出任何东西，双击进去放节点`)

  // 类型化网络准入（地基第一件）：带类型且节点定义明确声明了别的归属 → 拒绝执行，
  // 对齐 Houdini「节点不属于该网络」的 fail-fast。判据在零依赖叶子；getNodeDef 由引擎注入 ctx。
  // 缺省/generic/无定义一律放行 ⇒ 老容器与老节点零改（兼容矩阵见方案文档）。
  const netKind = normalizeNetworkType(sub.networkType)
  if (netKind !== 'generic' && typeof ctx?.getNodeDef === 'function') {
    const bad = innerSrc.find((n) => {
      const type = String((n as { type?: unknown } | null)?.type ?? '')
      if (!type) return false
      return !networkAcceptsNode(netKind, ctx.getNodeDef!(type) as NetworkKindDef | null)
    })
    if (bad) {
      const badType = String((bad as { type?: unknown } | null)?.type ?? '(未命名)')
      throw new Error(`${label}：这层是「${netKind}」网络，节点「${badType}」不属于该类网络 —— 换同类节点或把这层改为通用网络`)
    }
  }

  // 深拷贝：参数提升的运行时覆盖绝不能写回文档（写回去 = 把「这一轮外部给了什么值」
  // 永久烙进用户的那一格默认值里，下一轮他就再也填不回自己的值了）。
  const inner = JSON.parse(JSON.stringify(innerSrc)) as Array<Record<string, unknown>>
  const edges = innerEdgesOf(sub)
  const shellInputs: AnyShellPort[] = Array.isArray(sub.inputs) ? (sub.inputs as AnyShellPort[]) : []
  const shellOutputs: AnyShellPort[] = Array.isArray(sub.outputs) ? (sub.outputs as AnyShellPort[]) : []

  // E02 子图排错①：开跑前先查内部连线类型不兼容。判据与画布红色虚线同一处（isEdgeTypeMismatch），
  // 抛错落到「目标内部节点 id/类型、端口、源→目标类型」——不让不兼容的值悄悄流进执行器。
  for (const e of edges) {
    if (!isEdgeTypeMismatch(e.sourceHandle, e.targetHandle)) continue
    const src = inner.find((n) => String(n?.id ?? '') === e.source)
    const dst = inner.find((n) => String(n?.id ?? '') === e.target)
    if (!src || !dst) continue
    const srcNodeType = String((src as { type?: unknown }).type || (src.data as { nodeType?: unknown } | undefined)?.nodeType || '未命名节点')
    const dstNodeType = String((dst as { type?: unknown }).type || (dst.data as { nodeType?: unknown } | undefined)?.nodeType || '未命名节点')
    const srcPort = parsePortName(e.sourceHandle) || '?'
    const dstPort = parsePortName(e.targetHandle) || '?'
    const srcPortType = handlePortTypeOf(e.sourceHandle)
    const dstPortType = handlePortTypeOf(e.targetHandle)
    const err = new Error(
      `子图「${label}」内节点 ${dstNodeType}（${e.target}）@${dstPort}：端口类型不匹配: ${srcPortType} → ${dstPortType}（来自 ${srcNodeType}（${e.source}）@${srcPort}）`,
    ) as Error & Record<string, unknown>
    err.reason = 'port-type-mismatch'
    err.port = dstPort
    err.innerNodeId = String(e.target)
    err.innerNodeType = dstNodeType
    throw err
  }

  // 「外部在供值」这一判据不许在这里重算一遍：界面灰那格与执行喂那格必须是同一个答案。
  const driven = drivenInputIds(shellInputs, (ctx.edges || []) as EdgeLike[], String(node?.id ?? ''))
  // HDA minInputs 执行下限（对齐 Houdini 数字资产的最小输入数）：已接线的输入口少于它，
  // 容器拒绝执行 —— 对齐本文件既有的 fail-fast 风格（空容器、缺递归口都抛），不静默跑空图。
  const minIn = readMinInputs(sub)
  if (minIn !== undefined && driven.size < minIn) {
    throw new Error(`${label}：这颗容器至少要接 ${minIn} 个输入口（HDA minInputs），现在只接了 ${driven.size} 个 —— 补齐外面的线再跑`)
  }

  // 无边但有值的注入位（数据口）与运行时参数覆盖（提升格）分开走：
  // 前者交给引擎的 inputSeeds（必填校验因此也认它），后者进那一格的 widgetValues。
  const seeds: Record<string, Record<string, unknown>> = {}
  let injectedWires = 0
  let injectedParams = 0
  /**
   * 「这一格到底是不是一格可填的参数」不在这里重判（`paramCellOf` 一处，壳上那一屏共读）。
   * 之前这里只认 `promotedFrom`，于是历史记成 `from` 的那几格出现一个说不通的现象：
   * 壳上填了值、刷新还在，跑起来却用的是内部默认 —— 引用壳上填的值住在 `hostWv[壳端口 id]`，
   * 而只有参数格那一条路才会去读它（乙）。
   *
   * ⚠ 提升记录那一支**不问规格**：定义表这一刻读不到（能力包没装载 / 重启中间态）时，
   * 壳上填过的值照样得进内部那一格。显示那一份问规格是防"假控件"，
   * 执行这一份问规格就会把用户填的值悄悄丢掉 —— 两件不同的事不能共用一个条件。
   */
  const paramCellOfPort = (p: AnyShellPort) => {
    const src = portSourceOf(p)
    if (!src) return null
    if (src.kind === 'widget') return { nodeId: src.nodeId, widgetKey: src.widgetKey }
    const node = inner.find((n) => String(n?.id ?? '') === src.nodeId)
    const cell = node ? paramCellOf(src, node, readWidgetSpec) : null
    return cell ? { nodeId: cell.nodeId, widgetKey: cell.widgetKey } : null
  }
  const inCarrierView = carrierViewOf(inputs)
  for (const p of shellInputs) {
    const id = String((p as { id?: unknown } | null | undefined)?.id ?? '')
    if (!id) continue
    const src = portSourceOf(p)
    const portKey = portKeyOf(p)
    const viewCarriers = inCarrierView?.byPort?.[portKey]
    // 本轮随 inputs 递进来的壳端口值（如循环每轮的当前项 / 下标 i）：即使外面没有线指到这颗容器，
    // 也算「这一轮有值」，同样按 from 落点注入内部节点（循环批处理靠这一条把 i 喂进循环体）。
    const supplied = !!inputs && Object.prototype.hasOwnProperty.call(inputs, portKey)
    if (!driven.has(id) && !supplied && !viewCarriers?.length) {
      // 没被外部供值的参数格：壳上那一格填了什么，就得真的进内部那一格。
      // 不填就什么都不做 —— 内部那一格自己的默认值说了算，绝不往袋里塞 undefined 冒充"用户填了"。
      const cell = paramCellOfPort(p)
      if (cell && hostWv && hostWv[id] !== undefined) {
        const target = inner.find((n) => String(n?.id ?? '') === cell.nodeId)
        const wv = (target?.data as { widgetValues?: Record<string, unknown> } | undefined)?.widgetValues
        if (wv && typeof wv === 'object') {
          wv[cell.widgetKey] = hostWv[id]
          injectedParams++
        } else {
          ctx.warn?.(`壳上填的「${id}」找不到内部那一格「${cell.widgetKey}」—— 提升关系还在而格子没了，这一轮不覆盖`)
        }
      }
      continue
    }
    let value = (inputs || {})[portKey]
    if (viewCarriers?.length && !hasCarrier(value)) {
      value = viewCarriers.length === 1 ? viewCarriers[0] : viewCarriers
    }
    if (value === undefined) {
      if (supplied && !driven.has(id)) continue
      ctx.warn?.(`壳端口「${String((p as { label?: unknown } | null | undefined)?.label || id)}」说外部在供值，可这一轮没拿到东西 —— 上游那颗没产出`)
      continue
    }
    if (!src) {
      ctx.warn?.(`壳端口「${id}」被外部供了值，但它没记内部落点 —— 这一格在接口上还接不到里面去`)
      continue
    }
    const target = inner.find((n) => String(n?.id ?? '') === src.nodeId)
    if (!target) {
      ctx.warn?.(`壳端口「${id}」记的内部落点「${src.nodeId}」已经不在子图里 —— 这一格接的是历史，本轮不注入`)
      continue
    }
    if (src.kind === 'widget') {
      const wv = (target.data as { widgetValues?: Record<string, unknown> } | undefined)?.widgetValues
      if (wv && typeof wv === 'object') {
        wv[src.widgetKey] = value
        injectedParams++
      } else {
        ctx.warn?.(`内部「${src.nodeId}」没有参数格「${src.widgetKey}」 —— 提升关系还在而格子没了`)
      }
      continue
    }
    const portName = parsePortName(src.handle)
    seeds[src.nodeId] = { ...(seeds[src.nodeId] || {}), [portName]: value }
    injectedWires++
  }

  // 外壳参数接口（paramInterface）独立于连线端口：壳上填的值按参数 key 注入内部对应原子控件。
  for (const param of readPromotedParams(sub)) {
    const src = param.promotedFrom
    if (!src || !src.nodeId || !src.widgetKey) continue
    if (!hostWv || !Object.prototype.hasOwnProperty.call(hostWv, param.id)) continue
    const value = hostWv[param.id]
    if (value === undefined) continue
    const target = inner.find((n) => String(n?.id ?? '') === src.nodeId)
    if (!target) {
      ctx.warn?.(`外壳参数「${param.id}」记的内部落点「${src.nodeId}」已经不在子图里 —— 这一格本轮不注入`)
      continue
    }
    const targetData = target.data && typeof target.data === 'object' ? (target.data as Record<string, unknown>) : null
    const wv = targetData?.widgetValues && typeof targetData.widgetValues === 'object'
      ? (targetData.widgetValues as Record<string, unknown>)
      : null
    if (wv) {
      wv[src.widgetKey] = value
      injectedParams++
    } else {
      ctx.warn?.(`外壳参数「${param.id}」找不到内部那一格「${src.widgetKey}」—— 提升关系还在而格子没了，这一轮不覆盖`)
    }
  }

  const toggled = applyShellToggleBypass({ nodes: inner, edges } as never, shellBypassTogglesOf(sub, hostWv))
  if (toggled.bypassed.length) {
    ctx.log?.(`[子图] ${label}: 外壳开关置入 bypass ${toggled.bypassed.length} 个原子（${toggled.bypassed.join(', ')}）`)
  }

  ctx.log?.(`[子图] ${label}: ${inner.length} 节点 / ${edges.length} 内部连线；外部供值 ${injectedWires} 个端口、参数覆盖 ${injectedParams} 格`)

  const res = await ctx.runGraph(toggled.nodes, edges, { inputSeeds: seeds })

  // 里面的失败 = 容器的失败。交回半成品并让下游以为「这一颗成功了」，
  // 就是把子图当成一个把所有错误都收进静音盒的东西。
  if (res.errors.length) {
    const first = res.errors[0] as ((typeof res.errors)[number] & Record<string, unknown>) | undefined
    // E02 子图排错②：内部失败定位到「节点（id+类型）@端口 + 原因」，字段带 innerNodeId/innerNodeType，
    // 外层引擎原样透传到 errors[] —— 画布给容器标红，日志直接说清是里面哪一颗、哪个口。
    const innerId = String(first?.innerNodeId || first?.nodeId || '')
    const innerType = String(first?.innerNodeType || first?.nodeType || '内部节点')
    const port = String(first?.port || 'unknown')
    const reason = String(first?.reason || 'executor-error')
    const detail = String(first?.error || first?.reason || '未给出原因')
    const where = innerId ? `${innerType}（${innerId}）@${port}` : `${innerType}@${port}`
    const err = new Error(`子图「${label}」内有 ${res.errors.length} 个节点失败，第一个是 ${where}：${detail}`) as Error & Record<string, unknown>
    err.reason = reason
    err.port = port
    if (innerId) err.innerNodeId = innerId
    err.innerNodeType = innerType
    if (first?.errorKind !== undefined) err.errorKind = first.errorKind
    if (first?.errorCode !== undefined) err.errorCode = first.errorCode
    throw err
  }
  for (const l of res.logs || []) ctx.log?.(`  ${l}`)

  const out: Record<string, unknown> = {}
  let liftedCarrier: DataCarrier | null = null
  for (const p of shellOutputs) {
    const id = String((p as { id?: unknown } | null | undefined)?.id ?? '')
    if (!id) continue
    const src = portSourceOf(p)
    const key = portKeyOf(p)
    if (!src) {
      ctx.warn?.(`连出「${String((p as { label?: unknown } | null | undefined)?.label || id)}」没记内部来源 —— 这一格交不出东西`)
      continue
    }
    if (src.kind !== 'port') {
      // 出口指向一个 widget：那是「把外壳的一格参数原样递出去」，不是产出。
      // 与其猜一个值，不如说一句人话 —— 这一格要出东西得从内部那节点的出口接上来。
      ctx.warn?.(`连出「${id}」记的是内部参数格「${src.widgetKey}」而不是出口 —— 容器输出只能来自内部节点的出口`)
      continue
    }
    const got = res.results.get(src.nodeId) as Record<string, unknown> | undefined
    if (!got) {
      ctx.warn?.(`连出「${id}」的内部来源「${src.nodeId}」这一轮没有产出（没跑、被忽略、或失败了）`)
      continue
    }
    const portName = parsePortName(src.handle)
    out[key] = got[portName]
    const c = carrierOfResult(got, portName)
    if (c && !liftedCarrier) liftedCarrier = c
  }
  if (liftedCarrier) {
    Object.defineProperty(out, CARRIER_INPUT_KEY, {
      value: liftedCarrier, enumerable: true, configurable: true, writable: true,
    })
  }
  return out
}
