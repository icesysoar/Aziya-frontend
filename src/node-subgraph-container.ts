/**
 * node-subgraph-container.ts — 容器节点实例子图契约层 (nodes-14 §2 V4/V2 数据闭环)
 * ============================================================================
 * nodes-14 定调 L5: 节点 = 壳 + 内容 + 接口。
 *   - 内容 = 实例子图 (nodes/links), 数据真源 = 容器节点 data.subgraph, 可递归嵌套;
 *   - 接口 = 壳 inputs[]/outputs[] (含参数提升端口, 见 node-promote.ts)。
 *
 * 本模块负责「容器节点实例子图」的装载 / 编辑 / 写回三个数据动作的纯函数契约:
 *     createContainerView()   进入下钻时给出编辑视图 (出厂默认或读实例子图, 深拷贝防污染源);
 *     loadContainerView(n)    读取容器节点实例子图 (缺失时创建默认空子图, 幂等);
 *     commitContainerView()   下钻返回时把编辑结果校验 + 写回 data.subgraph (保持提升端口/接口段)。
 *
 * 位置: 契约层, 与渲染/画布解耦 → node:test 可直测; 画布切换(双击/面包屑)由 UI 批次消费此契约。
 * ============================================================================
 */

import { readPromotedParams, shellBypassTogglesOf } from './node-promote.ts'
import { applyShellToggleBypass } from './node-bypass.ts'
import { hdaParamSpecsOf } from './h6-hda-parms.ts'

/** 壳接口端口 (与 node-promote 的 promotedFrom 兼容) */
export interface ShellPort {
  id: string
  label?: string
  type?: string
  promotedFrom?: { nodeId: string; widgetKey: string }
  [k: string]: unknown
}

/** 实例子图 (L5 内容段 + 接口段) */
export interface ContainerSubgraph {
  id?: string
  name?: string
  version?: number
  inputs?: ShellPort[]
  outputs?: ShellPort[]
  nodes?: unknown[]
  links?: unknown[]
  /**
   * HDA 输入口约束（对齐 Houdini 数字资产的最小/最大输入数）。
   * maxInputs = 输入格硬顶：接口段「长新格」时闸（重绑已有格不闸）；
   * minInputs = 执行下限：已接线的输入口少于它则容器拒绝执行（不静默跑空图）。
   * 两者缺省 = 不设限（老容器零改即兼容）。
   */
  minInputs?: number
  maxInputs?: number
  /**
   * 网络类型（类型化网络地基）：决定哪类节点能进这层。缺席/未知 = 'generic' = 不设限
   * ⇒ 老容器零改即兼容。判据与执行期校验都在 core-network-kind.ts（零依赖叶子）。
   */
  networkType?: 'generic' | 'data' | 'control' | 'ui' | 'task'
  /** 该网络产出的数据类型锚（本轮只存不校验，留作后续连线类型强校验的单一出处） */
  dataKind?: string
  /**
   * 这一层自己的分组矩形（①）。缺席 = 这一层没有组，**不是**「继续用外面那份」：
   * 矩形此前是整页一份的全局列表，下钻只换 nodes/edges，于是外面那几块框被送进里面，
   * 而在里面拖动一块写回的也是那份全局列表（用户实拍：四块空框 + 「外面也会跟着动」）。
   */
  groups?: unknown[]
  [k: string]: unknown
}

/** 下钻编辑视图 = 实例子图的内容/接口的深拷贝 (可独立编辑) */
export interface ContainerView {
  subgraph: ContainerSubgraph
}

/** 提升参数接口或输出显式绑定的子图 = 同画布网络层，不铺接口伪节点与派生线 */
export function isNetworkLayerSubgraph(sub: unknown, nodeType?: unknown): boolean {
  const s = (sub && typeof sub === 'object' ? sub : {}) as Record<string, unknown>
  if (!Array.isArray(s.nodes)) return false
  if (Array.isArray(s.paramInterface) && s.paramInterface.length > 0) return true
  const ids = new Set(s.nodes.map((n) => String((n as { id?: unknown } | null)?.id ?? '')))
  const ports = [...(Array.isArray(s.inputs) ? s.inputs : []), ...(Array.isArray(s.outputs) ? s.outputs : [])]
  if (ports.some((p) => {
    const from = (p as { from?: { nodeId?: unknown } } | null)?.from
    return !!from && ids.has(String(from.nodeId ?? ''))
  })) return true
  return !!nodeType && hdaParamSpecsOf({ type: String(nodeType), data: { subgraph: s } }).length > 0
}

/**
 * 「这颗容器该以什么参数进子图」—— 双击与右键两条入口共读这一份。
 *
 * 为什么要抽：右键那条此前自己拼了一遍 detail，而它**漏了 blueprintId/locked** ——
 * 于是一颗水合过的蓝图引用从右键进来会被当成实例，退出时那句「改动去哪」走实例分支
 * （写进 data.subgraph，而存盘那一步又把它剥掉）= 改动静默消失。两条路各拼一份参数，
 * 就是同一颗节点有两种下钻语义（§0 硬规则 2 的活例，且这次两条都在盘上跑过）。
 *
 * 没东西可进 ⇒ null，调用方要说那一句「这颗节点没有可进的地方」，不许安静地不响应。
 */
export function subgraphEnterDetail(node: unknown): Record<string, unknown> | null {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  if (!data) return null
  const id = String((node as { id?: unknown })?.id ?? '')
  const name = String(data.title || data.blueprintName || data.label || '子图')
  if (data.subgraph && typeof data.subgraph === 'object') {
    const sub = JSON.parse(JSON.stringify(data.subgraph)) as Record<string, unknown>
    const layerName = String(data.title || sub.name || data.blueprintName || data.label || '子图')
    const hostWv = data.widgetValues as Record<string, unknown> | undefined
    // 下钻视图按外壳参数注入内部控件值，再按外壳开关派生 bypass 旗标（只改副本，不写回用户数据）
    const subNodes = Array.isArray(sub.nodes) ? (sub.nodes as Array<Record<string, unknown>>) : []
    for (const p of readPromotedParams(sub)) {
      if (!hostWv || !Object.prototype.hasOwnProperty.call(hostWv, p.id) || hostWv[p.id] === undefined) continue
      const target = subNodes.find((n) => String(n?.id ?? '') === p.promotedFrom.nodeId)
      const targetData = target?.data && typeof target.data === 'object' ? (target.data as Record<string, unknown>) : null
      const wv = targetData?.widgetValues && typeof targetData.widgetValues === 'object'
        ? (targetData.widgetValues as Record<string, unknown>)
        : null
      if (wv && p.promotedFrom.widgetKey) wv[p.promotedFrom.widgetKey] = hostWv[p.id]
    }
    const toggles = shellBypassTogglesOf(sub, hostWv)
    const toggled = applyShellToggleBypass(
      { nodes: Array.isArray(sub.nodes) ? (sub.nodes as never[]) : [], edges: Array.isArray(sub.links) ? (sub.links as never[]) : [] },
      toggles,
    )
    sub.nodes = toggled.nodes
    sub.links = toggled.edges
    return {
      nodeId: id,
      subgraph: sub,
      name: layerName,
      blueprintId: typeof data.blueprintId === 'string' ? data.blueprintId : '',
      blueprintName: layerName,
      blueprintLocked: !!data.locked,
    }
  }
  // 走到这里 = 没有内容段可进：引用而定义没水合上来（defs 读失败 / 那份蓝图被删了），
  // 或者这颗根本不是容器。两种都不许开一份空子图进去 —— 那会把「我没查到」变成「它是空的」。
  return null
}

/** 出厂默认实例子图 (nodes-14 定调: 内容可递归、接口留空但结构在) */
function createDefaultContainerSubgraph(label = '容器'): ContainerSubgraph {
  return {
    id: `sub_${Date.now().toString(36)}`,
    name: label,
    version: 1,
    inputs: [],
    outputs: [],
    nodes: [],
    links: [],
  }
}

/** 读取容器节点实例子图 (真源 = data.subgraph; 缺失 → 默认空, 不污染原对象) */
export function loadContainerView(nodeData: Record<string, unknown> | null | undefined): ContainerView {
  const src = (nodeData && nodeData.subgraph && typeof nodeData.subgraph === 'object')
    ? (nodeData.subgraph as ContainerSubgraph)
    : null
  const subgraph = src
    ? JSON.parse(JSON.stringify(src))
    : createDefaultContainerSubgraph(String((nodeData as any)?.label || nodeData?.title || '容器'))
  // 结构兜底: 接口段/内容段缺则补默认 (契约稳健性)
  if (!Array.isArray(subgraph.inputs)) subgraph.inputs = []
  if (!Array.isArray(subgraph.outputs)) subgraph.outputs = []
  if (!Array.isArray(subgraph.nodes)) subgraph.nodes = []
  if (!Array.isArray(subgraph.links)) subgraph.links = []
  return { subgraph }
}

/** 校验编辑结果是否可写 (结构完整性; 返回错误串, 空数组 = 可写) */
function validateContainerView(view: ContainerView | null | undefined): string[] {
  const errors: string[] = []
  if (!view || typeof view !== 'object' || !view.subgraph) {
    return ['编辑视图为空']
  }
  const sg = view.subgraph
  if (sg.inputs != null && !Array.isArray(sg.inputs)) errors.push('inputs 须为数组')
  if (sg.outputs != null && !Array.isArray(sg.outputs)) errors.push('outputs 须为数组')
  if (sg.nodes != null && !Array.isArray(sg.nodes)) errors.push('nodes 须为数组')
  if (sg.links != null && !Array.isArray(sg.links)) errors.push('links 须为数组')
  if (sg.inputs && sg.inputs.some((p) => !p || !p.id)) errors.push('存在缺 id 的输入端口')
  if (sg.outputs && sg.outputs.some((p) => !p || !p.id)) errors.push('存在缺 id 的输出端口')
  return errors
}

/**
 * 下钻返回: 把编辑视图写回容器节点 data.subgraph。
 *  - 无视图 / 校验失败 → 不写 (安全丢弃), 返回 { saved:false, reason };
 *  - 写回用深拷贝, 不生成对编辑视图的引用 (真源 = 节点实例)。
 * @param nodeData 容器节点 data (会原地写 data.subgraph)
 * @param view 下钻编辑器返回的编辑视图 (或 null 表示放弃编辑)
 * @returns { saved, reason? }
 */
export function commitContainerView(
  nodeData: Record<string, unknown>,
  view: ContainerView | null | undefined,
): { saved: boolean; reason?: string } {
  if (!view) return { saved: false, reason: '放弃编辑 (无视图)' }
  const errs = validateContainerView(view)
  if (errs.length) return { saved: false, reason: `校验失败: ${errs.join('; ')}` }
  nodeData.subgraph = JSON.parse(JSON.stringify(view.subgraph))
  return { saved: true }
}

/** 面包屑路径条目 */
export interface DrillCrumb {
  id: string
  name: string
}

/**
 * V4 下钻数据面: 进入容器节点子画布时, 计算面包屑路径(供 UI 批次消费)。
 *  - 纯函数: 输入当前路径与即将进入的容器节点, 返回新路径(无 side-effect);
 *  - 同名容器进入时追加序号避免面包屑歧义(与 node-promote id 冲突策略一致);
 *  - 顶层(root) 用 '' 表示。
 * @param path    当前面包屑路径 (根之后已进入的容器链, 空 = 顶层)
 * @param entry   { id, name } 本次双击进入的容器节点
 * @returns 追加后的新路径 (已按 name 去歧义)
 */

/**
 * V4 下钻数据面: 出栈返回上一级时计算新路径。
 *  - 空/单元素 → 返回顶层 (空数组 = 回到根画布);
 *  - 非空 → 移除末位后剩余 (顶层之上不再有祖先 = 空)。
 */
