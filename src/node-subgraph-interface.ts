/**
 * subgraph-interface.ts — 子图「接口层」的视图派生与编辑判据（一处定义）。
 * 真源只有一个：容器节点 `data.subgraph` 的**接口段**（`inputs[]` / `outputs[]`，壳端口）；那两块「连入 / 连出」代理节点与它们的线全是**派生**的 —— 派生件不写回 `sub.nodes` / `sub.links`。
 * 不照 ComfyUI 把「内部连线」当真相源：本仓已经是「接口段 + `promotedFrom` / `from` 记录」这一套（提升编辑口在 `node-promote.ts`，运行时注入的内联实现在容器执行器 `subgraph-run.ts` 的执行函数里 —— 旧名 `injectPromotedValuesIntoSubgraph` 已被那次内联取代，是个零调用的遗留导出，别再照着它找"执行入口"），
 * 再存一份内部连线就是两件事实两份存储 ⇒ 打脸表现为「画布上看着接好了，跑起来用的是另一套」。它的结构（入口/出口两块、参数被连线接管后不可填）照搬，存储形状不照搬。
 * 方向按本仓口径 **上入下出**（数据往下流；ComfyUI 是左入右出），与画布上其它节点的端口方位同一条规则。
 * （用户第二轮：「虽然你弄了上下行，但跟我们实际做的不一样…拖动一个，它会增长一个」）：方位留着我们的，**交互与名字照 ComfyUI 那两块边界补上** ——
 *  ① 每块尾部挂一颗空槽把手（`SG_NEW_SLOT_*`）：把内部端口拖到它上面 = 长出一格，拖到已有那一格上 = 改这一格接的是谁。只有后者没有前者时，一颗子图里第二个想暴露的端口根本没有出口（这不是显示问题，是能力被堵住了）。
 *  ② 每一格带着它的来源路径（`批量mask.遮罩` 那种形状，`exposedPortName` 一处算）：两颗内部节点都有 `mask0` 时，边界上那两格不会撞成同一个词。
 *  ③ 名字只有一份读法（`portLabelOf`）：里面那块读 `label`、外面那颗壳读 `name || id` —— 同一个端口在两处显示成两个名字，那是界面在替用户说两句不一致的话。
 */
import { portHandleId, handlePortNameOf, handlePortTypeOf } from './node-port-types.ts'
import { resolveNodeSize } from './node-size.ts'
import { readWidgetSpec } from './node-widget-spec.ts'
import type { WidgetSpec } from './node-widget-spec.ts'
import { findPromotionForWidget, promoteWidgetToInput, promoteWidgetToDefinition, revokePromotedInput, uniquePortId, readPromotedParams, writePromotedParams, orderPortsByPromotedParams, PARAM_INTERFACE_KEY } from './node-promote.ts'
import type { PromotedParamDef } from './node-promote.ts'
/** 壳端口的宽松形状（本文件只读它认识的几个键，不要求调用方交出完整 ShellPort） */
export type AnyShellPort = Record<string, unknown>
import type { ContainerSubgraph } from './node-subgraph-container.ts'
/** 代理节点固定 id（派生件，绝不进文档）：根 id = 空槽增长块；每口一块用前缀 + 1-based 序号 */
export const SG_INPUT_NODE_ID = '__sg_input__'
export const SG_OUTPUT_NODE_ID = '__sg_output__'
/** Houdini 21 原版 subnet 内部一处一个伪节点：`Sub-Network Input #N` / `Output #N` */
export const SG_INPUT_NODE_PREFIX = '__sg_input__:'
export const SG_OUTPUT_NODE_PREFIX = '__sg_output__:'
/** 派生一块逐口伪节点的 id（不在文档里，写回前由 stripInterfaceView 剥掉） */
export function interfaceNodeId(dir: 'in' | 'out', index: number): string {
    return (dir === 'in' ? SG_INPUT_NODE_PREFIX : SG_OUTPUT_NODE_PREFIX) + String(index)
}
/** 一个 id 属于哪一侧的派生接口块；不是派生块返回 null */
export function interfaceNodeDirOf(id: unknown): 'in' | 'out' | null {
    const s = String(id ?? '')
    if (s === SG_INPUT_NODE_ID || s.startsWith(SG_INPUT_NODE_PREFIX)) return 'in'
    if (s === SG_OUTPUT_NODE_ID || s.startsWith(SG_OUTPUT_NODE_PREFIX)) return 'out'
    return null
}
/** 代理节点的类型名（在 node-registry 注册组件；不是能力包型，故无 node.json） */
export const SG_INPUT_NODE_TYPE = '子图入口'
export const SG_OUTPUT_NODE_TYPE = '子图出口'

/** 代理节点上的把手 id 前缀：出口侧（连入块往下发）/ 入口侧（连出块从上面收） */
export const SG_OUT_HANDLE = 'sg-out:'
const SG_IN_HANDLE = 'sg-in:'

/**
 * 每块边界上那颗**空槽**把手（，用户原话「拖动一个，它会增长一个」）。
 * ComfyUI 那块边界括号下面永远挂着那颗灰点：把内部节点的端口拖到它上面，就**多出一格**，
 * 而不是把已有那一格重新指过去 —— 后者是"改这一格"，不是"再要一格"，两件事必须有两个落点。
 *
 * 两侧各一个固定 id（不按端口拼）：它是"哪一个端口"还没有答案的那一颗，
 * 拿 `sg-out:__new__` 这种形状去混进端口 id 里，早晚有人把它当成一个真端口去查接口段。
 */
export const SG_NEW_SLOT_OUT = 'sg-new:out'
export const SG_NEW_SLOT_IN = 'sg-new:in'

/** 某一块上的空槽把手 id（dir 是这块的方向，与 interfaceHandleId 同一口径） */
export function newSlotHandleId(dir: 'in' | 'out'): string {
  return dir === 'in' ? SG_NEW_SLOT_OUT : SG_NEW_SLOT_IN
}

/** 这根把手是不是那颗空槽（连线落点上「长一格」与「改这一格」的分岔判据，只这一处认） */
export function isNewSlotHandle(handleId: unknown): boolean {
  const s = String(handleId ?? '')
  return s === SG_NEW_SLOT_OUT || s === SG_NEW_SLOT_IN
}

/**
 * 边界块的一格占多宽 / 块左右各留多少（③）。
 * 为什么这两个数住在 TS 而不是只住在 CSS：块的**摆位**要按它算 —— 病灶之一是这块永远摆在内容包围盒的**左上角**
 * （旧写法 `x = minX`），四格的点串整体偏左、第一格的名字压到左边角上那枚牌；摆正就得知道它多宽，而宽度是「格数 × 一格宽」—— 只有 CSS 知道的数没法用。
 * 所以：**TS 算摆位，CSS 只负责读**。两处数值必须逐字相同，这条由 `subgraph-takeover.test.ts` ⑩ 组钉着
 * （与 那条「兜底值与令牌真值逐字相同」同一手法 —— 两个文件说同一件事而不互查，就是等着哪天一边改了另一边没改）。
 * 从 58 抬到 88：那一格要放得下一个名字 + 它下面那颗点（名字屏上只放 4 个字、剩下靠浮窗，但格子不能按 4 个字收，
 * 否则相邻两格的点又挤回 13.5px 那一档）。CSS 那一份 `--an-sgio-slot-w` 必须跟着同一个数（⑩-7 那把锁逐字比这两个值）。
 * 第四轮改了**数什么**：只数摆着名字的那几格。以前多留一格给尾部那颗"拖到我就多长一格"的空点，于是十二格的边界右边
 * 永远挂着一整格 88px 的空档（实拍图1 那支红箭头指的就是它）。现在与顶部那排标签同一形状：空点不吃布局位，由 CSS 钉在轨道右端外（`.alpha-sgio__handle--new`）。
 */
export const SGIO_SLOT_W = 88
export const SGIO_PAD = 10
/** Houdini 21 逐口 `Sub-Network Input/Output #N` 伪节点瓦片尺寸与竖排步距 */
export const SGIO_TILE_W = 52
export const SGIO_TILE_STEP = 46
/** 空块（只有那颗空槽）时给那句「怎么让它不空」留的位置：比两格宽一点，句子不必折行 */
const SGIO_EMPTY_MIN_W = 260

/** 一块边界（摆着名字的那几格）该有多宽 —— 组件的 inline 宽与派生口的摆位共读这一处 */
export function sgioBlockWidth(slots: number, empty = false): number {
  const bySlots = Math.max(1, slots) * SGIO_SLOT_W + SGIO_PAD * 2
  return empty ? Math.max(bySlots, SGIO_EMPTY_MIN_W) : bySlots
}

/**
 * 这一格**在界面上叫什么**（④：改名）。优先序只这一处：
 *  `alias`（用户双击改过的名字）> 它连的那个属性/端口的名字 > 接口段自带的名字 > id。
 *
 * 为什么把用户自己起的名字排在最前而不是最后：他这句「输出接口默认连上去是原来的名字，
 * 双击连到那里的名字后，应该可以进行修改」说的就是「默认 = 跟着属性，改过 = 我说了算」。
 * 反过来排的话改完还是显示属性名 —— 那是「改了但说不出」，比没有改名口更坏（§1.6）。
 *
 * 名字与**身份**是两件事：`id` 才是边数据里的把手名（`sg-out:<id>`），改显示名绝不动 id，
 * 否则外面已经连好的线当场失配 —— 「端点穿节点中心」那一族在接口上的版本。
 */
export function portDisplayName(port: AnyShellPort | null | undefined, source: PortSource): string {
  const p = (port || {}) as Record<string, unknown>
  const alias = typeof p.alias === 'string' ? p.alias.trim() : ''
  if (alias) return alias
  return innerPortName(source, p) || portLabelOf(p) || String(p.id ?? '')
}

/** 这一格现在用的是谁起的名字（界面上要说得出「这是你改过的」，否则改完看不出改没改） */
function portNameIsCustom(port: AnyShellPort | null | undefined): boolean {
  const p = (port || {}) as Record<string, unknown>
  return typeof p.alias === 'string' && !!p.alias.trim()
}

/**
 * 一格**在该块上摆不摆**（判的是外壳那一屏，这里判的是下钻里那两块边界 —— 两处不同屏）。
 * 三条理由，任一成立就摆：
 *  - `driven` —— 外面真在这格上供值/取走，那根线的另一头就在这儿；
 *  - `wiredInternally` —— 里面那一格认得出（节点在、把手在），所以**线画得出来**：起提升格也有一根真线从块上拉到里面那一行的插座（照 ComfyUI 的入口块），于是"这格暴露的是谁"是看得见的，不用 hover；
 *  - `source` 在而上面两条都不成立 —— 落点记着但那颗节点/把手没了。这一格**必须**摆，因为它要说得出「我接的东西
 *    不见了」；不摆就没人知道出事了（`state` 走 `missing`）。反过来三条都没有 ⇒ 不摆。
 * 那条「没有连上的接口就不用显示出来」判的是"一整屏没人用过的插座"，当时提升格既没线也没格子所以藏了它；
 * 之后提升格**有线**了，藏它的理由随之消失（用户并排实拍：那边 12 格全在、全有线，我们这边只出现 5 格）。
 * 外壳那一屏的同一件事在 [[]]，两处共读 `buildShellRows` / 这里的同一份 `driven` 事实。
 */
export function portShowsOnBlock(source: PortSource, driven: boolean, wiredInternally = false): boolean {
  if (driven) return true
  if (wiredInternally) return true
  return !!source
}

/**
 * 这一格显示成什么名字。用户口径：「接上去后，那个接口名会按照对应的属性名来显示」——
 * 边界上那一行说的是「这是哪一格」（`图片`、`提示词`），不是「它接在内部的谁身上」；
 * 后者仍然要说，但那是悬浮说明的活（`src` 那份路径名）。
 * 落点读不出来（还没接）时退回接口段自己带的名字，不交空串 —— 空行读起来像渲染坏了。
 */
export function innerPortName(source: PortSource, port: AnyShellPort | null | undefined): string {
  if (source) {
    const n = source.kind === 'widget' ? source.widgetKey : handlePortNameOf(source.handle)
    if (n) return n
  }
  const p = (port || {}) as Record<string, unknown>
  for (const k of ['name', 'label', 'id']) {
    const v = p[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

/**
 * 这一格的**类型**：跟着它所连的内部端口走（用户那句「比如是蓝色的属性还是什么样的属性，
 * 它都会跟着变。这就相当于一个万能接口」）。
 * 有内部落点 ⇒ 读那根把手的真实类型段（`handlePortTypeOf`，与连线闸同一份解析）；
 * 提升出来的参数格没有把手 ⇒ 只能用接口段自己声明的那个类型，并说明这是声明不是实测。
 */
export function portFaceType(source: PortSource, port: AnyShellPort | null | undefined): string {
  if (source?.kind === 'port') return handlePortTypeOf(source.handle) || 'STRING'
  return String((port as { type?: unknown } | null | undefined)?.type || 'STRING')
}

/**
 * 接口段的一格在界面上叫什么。
 * 历史形状有三种键：`label`（提升口写的）、`name`（收纳/转换写的）、只有 `id`。
 * 而外壳那几行读的是 `name || id`、边界块读的是 `label` —— 同一个端口在两处显示成两个名字
 * （实测盘上那份就是：id `prompt_out` / name `prompt_out` / label `增强后的提示词`，
 * 于是里面那块说「增强后的提示词」而外面那颗说 `prompt_out`）。判据收成这一处，两边共读。
 *
 * 注意它**只管显示**：把手 id 与边数据的重连仍按 `id`（`collectNodeHandleIds` 那条），
 * 把 label 拿去当身份就是又一次「端点穿节点中心」。
 */
export function portLabelOf(port: AnyShellPort | null | undefined): string {
  if (!port || typeof port !== 'object') return ''
  const p = port as Record<string, unknown>
  for (const k of ['label', 'name', 'id']) {
    const v = p[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

/** 内部节点在界面上的名字（板块与边界块要说同一个名字，不许一处用 label 一处用 type） */
function innerNodeLabel(node: unknown): string {
  if (!node || typeof node !== 'object') return ''
  const n = node as { id?: unknown; type?: unknown; data?: Record<string, unknown> }
  const d = (n.data && typeof n.data === 'object' ? n.data : {}) as Record<string, unknown>
  return String(d.label || d.title || d.displayName || d.nodeType || n.type || n.id || '')
}

/**
 * 一格被暴露出来时叫什么：`<内部节点名>.<端口名>`。
 * 这就是他截图里那颗 `masks.mask0` 的形状 —— 名字自己说得出"它是谁的哪一口"，
 * 于是两颗内部节点都有 `mask0` 时，边界上那两格不会撞成同一个词。
 */
export function exposedPortName(nodeLabel: unknown, portName: unknown): string {
  const l = String(nodeLabel ?? '').trim()
  const n = String(portName ?? '').trim()
  if (!l) return n
  if (!n || n === l) return l
  return `${l}.${n}`
}

/** 从「内部落点」算出这一格的名字（把手 id 的端口名段先剥出来，再按同一规则拼） */
export function portNameFromSource(source: PortSource, innerNode: unknown): string {
  if (!source) return ''
  const portName = source.kind === 'widget'
    ? source.widgetKey
    : (handlePortNameOf(source.handle) || source.handle)
  return exposedPortName(innerNodeLabel(innerNode), portName)
}

export type InterfaceNode = {
  id: string
  type: string
  position: { x: number; y: number }
  data: Record<string, unknown>
}
export type InterfaceEdge = {
  id: string
  source: string
  target: string
  sourceHandle: string
  targetHandle: string
}

/** 端口来源：提升到内部的 widget，或普通端口的内部落点 */
export type PortSource =
  | { kind: 'widget'; nodeId: string; widgetKey: string }
  | { kind: 'port'; nodeId: string; handle: string }
  | null

export interface EdgeLike {
  id?: string
  source?: string
  target?: string
  sourceHandle?: string | null
  targetHandle?: string | null
}

/** 这一格是不是代理节点（按 id 认，不按类型名 —— 类型名是显示用的；含逐口派生的 #N 块） */
export function isInterfaceNodeId(id: unknown): boolean {
  return interfaceNodeDirOf(id) !== null
}

/** 代理节点的把手 id（出口侧/入口侧各一种前缀，逐端口唯一） */
export function interfaceHandleId(dir: 'out' | 'in', portId: string): string {
  return (dir === 'out' ? SG_OUT_HANDLE : SG_IN_HANDLE) + String(portId ?? '')
}

/**
 * 一个壳端口的内部落点。
 *  - `promotedFrom`（参数提升）⇒ 指向内部某节点的某个 widget；
 *  - `from`（转换/下钻里连线建立的落点）⇒ 指向内部某节点的某个把手；
 *  - 两者都没有 ⇒ null：这一格**还不知道要接到谁**，视图必须把它说出来，
 *    不许拿「最近的那颗节点」猜一个（猜出来的线会被读成用户接的线）。
 */
export function portSourceOf(port: AnyShellPort | null | undefined): PortSource {
  if (!port || typeof port !== 'object') return null
  const promoted = (port as { promotedFrom?: { nodeId?: unknown; widgetKey?: unknown } }).promotedFrom
  if (promoted && promoted.nodeId != null && promoted.widgetKey != null) {
    return { kind: 'widget', nodeId: String(promoted.nodeId), widgetKey: String(promoted.widgetKey) }
  }
  const from = (port as { from?: { nodeId?: unknown; handle?: unknown } }).from
  if (from && from.nodeId != null && from.handle != null) {
    return { kind: 'port', nodeId: String(from.nodeId), handle: String(from.handle) }
  }
  return null
}

/** 把 PortSource 换成「内部节点上的真实把手 id」；widget 提升按三段格式拼（与 createWidgetHandle 同源） */
export function sourceHandleOf(source: PortSource, portType: string): { nodeId: string; handle: string } | null {
  if (!source) return null
  if (source.kind === 'port') return { nodeId: source.nodeId, handle: source.handle }
  return { nodeId: source.nodeId, handle: portHandleId(source.widgetKey, portType || 'STRING') }
}

/**
 * 这一格的落点到底是「一格可填的参数」还是「一根数据线」。
 * 为什么必须单立一处：这两种事实**可以同时成立** —— 复刻族（`krea2r/*`）的控件格在契约里被同时声明成进口
 * （`replica-defs.ts` 的 `capOf` 把 `widgetPorts` 也写进 `ports.input` ⇒ 进 `zones` ⇒ 画布真画得出那根把手）。
 * 于是"有把手"不能反推"它是数据线"，而 那一版 `!hasSocket && hasWidget` 正是这么反推的 —— 用户实拍的那句
 * 就是产物：「我把模型系列拉出来，连接到连入上面，外面应该就能看到这个参数了」而壳上什么都没有（记成 `from` +
 * 没被外部供值 ⇒ `buildShellRows` 不给行，而 `buildInterfaceView` 照摆）。
 * 判据读的是控件规格里那一格 `widget_type`：`'none'` = 纯数据口（IMAGE / QWENLLAMA 那些只连不填的），画不出控件
 * —— 把它当参数摆到壳上就是 说过的「假控件」。
 */
export function isFillableWidgetSpec(spec: WidgetSpec | null | undefined): boolean {
  const wt = String(((spec?.[1] || {}) as Record<string, unknown>).widget_type ?? '')
  return !!wt && wt !== 'none'
}

/** 一格算出来的「可填参数」落点（内部节点 id + 那一格的名字 + 它的控件规格） */
export type ParamCell = { nodeId: string; widgetKey: string; spec: WidgetSpec | null }

/**
 * 这一格是不是（或者说**该不该是**）一格可填的参数 —— 两种记录形状都认：
 *  · `promotedFrom`（kind widget）：新数据，也是浮窗「暴露参数」写的那一份 —— **记录本身就是答案**，
 *    规格读不出来也交回这一格（`spec: null`，由调用方说那句「读不到控件规格」）；
 *  · `from`（kind port）且那根把手同名的一格在契约里是可填控件：**用户盘上已经存在的那一份**
 *    （之前拖出来的线都记成了 `from`）。不认它就得先洗数据才能修好显示，而洗数据不是判据。
 *
 * @param specOf 规格读法由调用方交进来（`buildShellRows` 那一处 `opts.specOf || readWidgetSpec`），
 *               本函数自己不 import 定义表 —— 环是 量过的坑。
 */
export function paramCellOf(
  src: PortSource,
  node: Record<string, unknown> | null | undefined,
  specOf: (type: unknown, key: string) => WidgetSpec | null,
): ParamCell | null {
  if (!src || !node) return null
  const type = String((node as { type?: unknown }).type ?? ((node.data as Record<string, unknown> | undefined)?.nodeType ?? ''))
  if (!type) return null
  if (src.kind === 'widget') {
    // 提升记录**本身**就是答案，所以规格读不到也交回这一格（`spec: null`）：
    // 调用方拿 null 说的是「读不到控件规格 · 只能在这里看值」，退成"这不是参数"会撒另一个谎（⑭-7 钉着）。
    return { nodeId: src.nodeId, widgetKey: src.widgetKey, spec: specOf(type, src.widgetKey) }
  }
  const key = handlePortNameOf(src.handle) || src.handle
  if (!key) return null
  const spec = specOf(type, key)
  return isFillableWidgetSpec(spec) ? { nodeId: src.nodeId, widgetKey: key, spec } : null
}

/**
 * 边界那一格**显示**几个字（，用户 2026-10-06 裁定：
 * 「名字太长会重叠的，显示名字就是 4 个字，超过就不完整展示，鼠标悬停才显示全称浮窗」）。
 *
 * 为什么按"字"而不是按像素截：这一排是**等宽格子**（一格 = `SGIO_SLOT_W`），
 * 按内容宽度截会让长短不一的胶囊互相挤；而中文按字计数才能保证"最长的那枚也不越过邻格的中心"。
 * 只影响显示 —— `label` / `alias` / `id` 一字未动，改名框里预填的仍是全称（`title` 也是全称）。
 */
const PORT_LABEL_VISIBLE_MAX = 4

export function shortPortLabel(raw: unknown, max = PORT_LABEL_VISIBLE_MAX): string {
  const s = String(raw ?? '')
  if (!s) return ''
  const chars = [...s]
  return chars.length > max ? chars.slice(0, max).join('') + '…' : s
}

/**
 * 壳端口的**端口名**（两边比的是"哪一个口"，不是"这一格字符串长什么样"）。
 *
 * 盘上实测（2026-10-10，`.aziya/subgraphs.json` 那三份蓝图）：接口段的 `id` 有**两种写法混在同一份接口里**
 * —— 提升出来的数据口记三段 `type:图片:IMAGE`，而参数口只记裸名 `图片` / `模型系列`（后者连 `name` 都没有）。
 * 画布那侧的把手**一律三段**（`portHandleId` 造的），导入别人的图也是三段。
 * 于是「这条边是不是落在这个口上」按 id **逐字**比就会漏掉裸名那一类：
 * 活体读数是一句看着矛盾的话 —— 引擎报「执行 容器 (247), 输入端口: skill加载器, 图片, 图片2, 图片3, 图片4」，
 * 而同一次 `[子图]` 那行报「外部供值 0 个端口」，里面那颗因此看不见图（抓到的那一格）。
 * 两边都折成端口名再比，两种写法就都是同一个口。
 */
function shellPortName(p: AnyShellPort | null | undefined): string {
  const port = (p || {}) as Record<string, unknown>
  return portNameOf(port.id) || String(port.name ?? '') || String(port.id ?? '')
}

/** 一个字符串折成端口名：三段把手取其名，裸名**原样算自己的名字**（历史文档与库里那两份蓝图都有这一档）。 */
function portNameOf(raw: unknown): string {
  const s = String(raw ?? '')
  return handlePortNameOf(s) || s
}

/**
 * 哪些壳输入端口「本轮的值来自外部连线」。
 * 判据只这一处（界面接管态、代理块上的说法、将来容器执行都共读）：
 * 一条**指进这颗容器**的边落在该端口上 ⇒ 内部那一格的值就是死的。
 * 命中按端口名比（见上一条），交回的仍是**端口自己的 id** —— 调用方拿它索引，换成名字就对不上号。
 */
export function drivenInputIds(shellInputs: AnyShellPort[] | null | undefined, outerEdges: EdgeLike[] | null | undefined, containerId: string): Set<string> {
  const out = new Set<string>()
  if (!Array.isArray(shellInputs) || !Array.isArray(outerEdges)) return out
  const byName = new Map<string, string>()
  for (const p of shellInputs) {
    const id = String((p && (p as Record<string, unknown>).id) ?? '')
    const nm = shellPortName(p)
    if (id && nm) byName.set(nm, id)
  }
  for (const e of outerEdges) {
    if (!e || String(e.target ?? '') !== String(containerId)) continue
    const id = byName.get(portNameOf(e.targetHandle))
    if (id) out.add(id)
  }
  return out
}

/**
 * HDA 输入口约束读取（对齐 Houdini 数字资产的最小/最大输入数）。
 * 字段落 `data.subgraph.minInputs / maxInputs`，缺省 = 不设限（老容器零改即兼容）。
 * 只认正整数：0 或负数当没写（minInputs=0 本就无意义，maxInputs<=0 会让容器接不了任何输入）。
 */
export function readMinInputs(sub: ContainerSubgraph | null | undefined): number | undefined {
  const v = (sub as { minInputs?: unknown } | null | undefined)?.minInputs
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined
}
export function readMaxInputs(sub: ContainerSubgraph | null | undefined): number | undefined {
  const v = (sub as { maxInputs?: unknown } | null | undefined)?.maxInputs
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined
}

/**
 * 哪些壳**输出**端口「外面真有人接」。与上面那条是镜像判据（方向反过来：边从这颗容器**出去**），
 * 也同样是界面与读数的唯一答案。
 *
 * 为什么要这一处而不是让外壳自己 filter 一遍边表：用户口径「连上一个接口，出现一个新属性，
 * 而不是像之前那样一大堆都没连上」—— 输入侧「连没连」已经由 drivenInputIds 一处判了，
 * 输出侧若在外面再手写一份 `edges.some(...)`，两份判据迟早一边算 handle id、一边算端口名，
 * 表现就是同一根线在壳上出现两次或一次都不出现（§0 硬规则 2）。
 */
export function drivenOutputIds(shellOutputs: AnyShellPort[] | null | undefined, outerEdges: EdgeLike[] | null | undefined, containerId: string): Set<string> {
  const out = new Set<string>()
  if (!Array.isArray(shellOutputs) || !Array.isArray(outerEdges)) return out
  const byName = new Map<string, string>()
  for (const p of shellOutputs) {
    const id = String((p && (p as Record<string, unknown>).id) ?? '')
    const nm = shellPortName(p)
    if (id && nm) byName.set(nm, id)
  }
  for (const e of outerEdges) {
    if (!e || String(e.source ?? '') !== String(containerId)) continue
    const hRaw = String(e.sourceHandle ?? '')
    const id = byName.get(handlePortNameOf(hRaw) || hRaw)
    if (id) out.add(id)
  }
  return out
}

/** 端口在代理块上要说的一句话（五种状态各归一种，不合成一句含糊的） */
export type PortState = 'driven' | 'idle' | 'unwired' | 'missing' | 'unknown'
/**
 * @param resolved 落点算出来了，但**内部那一格/那颗节点还在不在**（缺省按"在"处理 ——
 *   调用方没有把手清单时不许把「我没查」说成「它没了」）。
 */
function portStateOf(source: PortSource, driven: boolean, resolved = true): PortState {
  if (!source) return 'unknown'
  if (!resolved) return 'missing'
  if (driven) return 'driven'
  return source.kind === 'widget' ? 'idle' : 'unwired'
}

export interface InterfacePort {
  dir: 'in' | 'out'
  id: string
  /** 显示名 = 用户改过的名字 > 它接的那个属性/端口的名字（portDisplayName 一处优先序） */
  label: string
  /** 这一格的名字是用户自己起的（界面上要能看出「改过」，也决定改名框里预填什么） */
  custom?: boolean
  type: string
  state: PortState
  /** 这一格现在接在内部的谁身上（`批量mask.遮罩` 那种路径名）；没落点就是空串。只进悬浮说明 */
  src: string
  /** 这块边界上要不要摆这一行（判据 `portShowsOnBlock` 一处，组件不再自己猜） */
  visible: boolean
}

/** 一块边界上的那一行（与 InterfacePort 同判据，只是方向由这块块自己带着） */
export type BlockPort = Omit<InterfacePort, 'dir'>

export interface InterfaceView {
  nodes: InterfaceNode[]
  edges: InterfaceEdge[]
  /** 逐端口的状态（代理节点渲染与接管提示共读；不在两处各算一遍） */
  ports: InterfacePort[]
}

/**
 * 派生下钻视图：两块代理节点 + 它们与内部节点之间的线。
 * @param sub    容器实例子图（接口段 + 内容段）
 * @param opts.getHandleIds 内部节点真实存在的把手集合（**必须**用 collectNodeHandleIds 那一份，
 *        不能在这里按端口名再推一遍 —— 配置项 widget 没有把手，凭空连一条出去就是
 *        vue-flow 找不到 handleBounds 的那一族「端点穿节点中心」）
 * @param opts.driven 由 drivenInputIds 算出的「外部在供值」的端口集合
 */
/** 端口表里这是不是旧形态的参数格（挂着 promotedFrom 或与参数接口同 key）：拆轴后边界块只画连线口。 */
function isParamPort(p: unknown, params: PromotedParamDef[]): boolean {
  if (!p || typeof p !== 'object') return false
  const o = p as Record<string, unknown>
  if (o.promotedFrom) return true
  const id = String(o.id ?? '')
  return !!id && params.some((pr) => pr.id === id)
}

/** 把参数接口的元数据并进控件规格的 meta（既有渲染器消费 hint/group/disablewhen/label）。 */
function withParamMeta(spec: WidgetSpec, param: PromotedParamDef): WidgetSpec {
  const arr = Array.isArray(spec) ? (JSON.parse(JSON.stringify(spec)) as unknown[]) : null
  if (!arr) return spec
  const meta = (arr[1] && typeof arr[1] === 'object' && !Array.isArray(arr[1])) ? { ...(arr[1] as Record<string, unknown>) } : {}
  meta.label = param.name
  if (param.group) meta.group = param.group
  if (param.help) meta.hint = param.help
  if (param.disabledWhen) meta.disablewhen = param.disabledWhen
  if (param.hiddenWhen) meta.hiddenwhen = param.hiddenWhen
  arr[1] = meta
  return arr as unknown as WidgetSpec
}

export function buildInterfaceView(
  sub: ContainerSubgraph | null | undefined,
  opts: {
    getHandleIds?: (node: unknown) => Set<string>
    driven?: Set<string>
    /** 输出侧「外面真在取走」的端口集合（drivenOutputIds 那一份）。不给就按「没有一根线出去」算 ——
     *  与输入侧同一口径：没查过不许当成查过是空，但这里确实只能退成空集，因为调用方没交边表。 */
    drivenOut?: Set<string>
    /** 改名口（④）：由下钻导航注进来，块只调它 —— 组件不碰接口段，写只走 renameInterfacePort 一处。
     *  注不进来时界面上那颗改名入口整块不出现（不是按了没反应：没有落点的控件就是假控件）。 */
    rename?: RenamePort
    /** 换序口：同上，块只调它，顺序只由 `moveInterfacePort` 一处改。
     *  注不进来时格子上**不该**出现"可拖"的样子 —— 拖了没落点就是假控件。 */
    reorder?: ReorderPort
  } = {},
): InterfaceView {
  const promotedParams = readPromotedParams(sub)
  const promotedById = new Map<string, PromotedParamDef>()
  const promotedBySrc = new Map<string, PromotedParamDef>()
  for (const p of promotedParams) {
    promotedById.set(p.id, p)
    if (p.promotedFrom.nodeId && p.promotedFrom.widgetKey) {
      promotedBySrc.set(p.promotedFrom.nodeId + '\u0000' + p.promotedFrom.widgetKey, p)
    }
  }
  // 拆轴：提升参数不进边界块端口表（端口只描述连线口）
  const inputs = (Array.isArray(sub?.inputs) ? sub!.inputs! : []).filter((p) => !isParamPort(p, promotedParams))
  const outputs = Array.isArray(sub?.outputs) ? sub!.outputs! : []
  const inner = Array.isArray(sub?.nodes) ? (sub!.nodes as Array<Record<string, unknown>>) : []
  const driven = opts.driven || new Set<string>()
  const drivenOut = opts.drivenOut || new Set<string>()
  const byId = new Map<string, Record<string, unknown>>()
  for (const n of inner) if (n && n.id != null) byId.set(String(n.id), n)

  const ports: InterfacePort[] = []
  const edges: InterfaceEdge[] = []

  const place = (dir: 'in' | 'out', portsArr: AnyShellPort[]) => {
    const list: BlockPort[] = []
    for (const p of portsArr) {
      if (!p || !p.id) continue
      const id = String(p.id)
      const type = String((p as { type?: unknown }).type || 'STRING')
      const src = portSourceOf(p)
      const param = promotedById.get(id)
        || (src?.kind === 'widget' ? promotedBySrc.get(src.nodeId + '\u0000' + src.widgetKey) : undefined)
      const target = sourceHandleOf(src, type)
      const node = target ? byId.get(target.nodeId) : undefined
      // 「落点记着，但那颗节点/那根把手已经不在了」必须与「还没接」分开说：
      // 前者的下一步是回去查是什么被删了，后者的下一步才是拖一根线 —— 合成一句两件都说不清。
      let resolved = true
      if (target && node && opts.getHandleIds) {
        const handles = opts.getHandleIds(node)
        if (handles && handles.size) resolved = handles.has(target.handle)
      }
      const state = portStateOf(src, dir === 'in' && driven.has(id), !!node && resolved)
      const srcText = target && node ? portNameFromSource(src, node) : ''
      const isDriven = dir === 'in' ? driven.has(id) : drivenOut.has(id)
      const row: BlockPort = {
        id,
        // 名字跟着所连的那一格走（`图片`、`提示词`），路径另存一份进悬浮说明 —— 旧写法把
        // `批量mask.图片` 直接铺在行上，一屏里两颗内部节点有同名端口时它有用，
        // 但日常读的时候它只是把真正要说的那个词埋在一串点后面。
        // ④：用户双击改过的名字排在最前（优先序在 portDisplayName 一处）。
        label: portNameIsCustom(p) ? portDisplayName(p, src) : (param?.name || portDisplayName(p, src)),
        custom: portNameIsCustom(p),
        // 点色跟着这根线另一头的那个端口走（万能接口）；没有落点时才用接口段声明的类型。
        type: param?.type || portFaceType(src, p),
        state,
        src: srcText,
        // 这一格**有没有线可画**：逐口伪节点按接口段一条一块地摆 —— 哪怕还没拉到内部节点
        // （Houdini 21 的 Sub-Network Input / Output 是网络里一个独立对象，先摆出来再拉线）。
        // 壳上那一屏要不要摆这一行仍走 portShowsOnBlock（两处不同屏）。
        visible: true,
      }
      list.push(row)
      const slotNo = list.length
      ports.push({ dir, ...row })
      if (!target || !node || !resolved) continue
      // Houdini 21 原版：每口一块 `Sub-Network Input/Output #N` 伪节点，从那一块
      // 一路拉到内部节点对应的插座上 —— "这格暴露的是谁"看得见，不用猜。
      if (dir === 'in') {
        edges.push({ id: `sgl_in_${id}`, source: interfaceNodeId('in', slotNo), target: target.nodeId, sourceHandle: interfaceHandleId('out', id), targetHandle: target.handle })
      } else {
        edges.push({ id: `sgl_out_${id}`, source: target.nodeId, target: interfaceNodeId('out', slotNo), sourceHandle: target.handle, targetHandle: interfaceHandleId('in', id) })
      }
    }
    return list
  }

  const inList = place('in', inputs)
  const outList = place('out', outputs)

  // 上入下出：入口块摆在内部内容之上、出口块摆在之下（按内容包围盒算，不按画布原点猜）。
  // ③：横向**居中**在内容上（旧写法 x = minX = 贴着包围盒左边缘），四格的点串因此
  // 整体偏左、第一格的名字还会压到左边那枚牌上 —— 他说「间距没有按照我们之前说的标准，
  // 也就是从中间开始」，而 `portLeft` 那把算式本来就是「从中间开始、固定上限、放不下才压」：
  // 算式没错，是**这块摆错了位置**让它读起来不像。宽与格数在这里算完一起交下去，
  // 组件不再自己数（两处各数一遍，迟早一个说 5 个、一个说 4 个）。
  let minX = 0, topY = 0, bottomY = 0, seen = false
  for (const n of inner) {
    const pos = (n as { position?: { x?: number; y?: number } }).position
    if (!pos) continue
    const x = Number(pos.x) || 0
    const y = Number(pos.y) || 0
    const size = resolveNodeSize(n)
    if (!seen) {
      minX = x; topY = y; bottomY = y + size.h; seen = true
      continue
    }
    minX = Math.min(minX, x)
    topY = Math.min(topY, y); bottomY = Math.max(bottomY, y + size.h)
  }
  const rootX = seen ? Math.round(minX) : 0

  // Houdini 21 原版 subnet/HDA 内部（nodes.zip!sop/subnet.txt、network.zip!organize.txt:312-344）：
  // 外部每一个输入口对应内部一块独立 `Sub-Network Input #N` 伪节点，输出同理 —— 数量与顺序
  // 完全跟着接口段走（接口段里没有的口就没有伪节点）。2026-12-25 用户点名：
  // 「最终应该不是 4 个接口，而是根据实际情况来；现在连出连入的那个接口还保留着，就很奇怪」
  // ⇒ 旧的「连入 / 连出」两块聚合空槽占位退役，新接口走 `addInterfacePort`（右键直接摆一个伪节点）。
  const nodes: InterfaceNode[] = [
    ...inList.map((row, i) => ({
      id: interfaceNodeId('in', i + 1),
      type: SG_INPUT_NODE_TYPE,
      position: { x: rootX, y: topY - 90 - (inList.length - 1 - i) * SGIO_TILE_STEP },
      data: {
        label: `Sub-Network Input #${i + 1}`, dir: 'in', ports: [row], title: row.label,
        index: i + 1, single: true,
        slots: 1, width: SGIO_TILE_W, rename: opts.rename, reorder: opts.reorder,
      },
    })),
    ...outList.map((row, i) => ({
      id: interfaceNodeId('out', i + 1),
      type: SG_OUTPUT_NODE_TYPE,
      position: { x: rootX, y: bottomY + 60 + i * SGIO_TILE_STEP },
      data: {
        label: `Sub-Network Output #${i + 1}`, dir: 'out', ports: [row], title: row.label,
        index: i + 1, single: true,
        slots: 1, width: SGIO_TILE_W, rename: opts.rename, reorder: opts.reorder,
      },
    })),
  ]
  return { nodes, edges, ports }
}

/** 派生件绝不许进文档：写回前剥掉两块代理节点与它们引发的线（幂等：没有就原样交回） */
export function stripInterfaceView(nodes: unknown[] | null | undefined, edges: unknown[] | null | undefined): { nodes: unknown[]; edges: unknown[] } {
  const n = Array.isArray(nodes) ? nodes.filter((x) => {
    const id = (x as { id?: unknown })?.id
    return !isInterfaceNodeId(id)
  }) : []
  const e = Array.isArray(edges) ? edges.filter((x) => {
    const edge = x as EdgeLike
    return !isInterfaceNodeId(edge?.source) && !isInterfaceNodeId(edge?.target)
  }) : []
  return { nodes: n, edges: e }
}

export interface AddPortResult {
  ok: boolean
  inputs: AnyShellPort[]
  outputs: AnyShellPort[]
  /** 新那一格的 id（连到内部节点时就是它的把手名 `sg-out:<id>` 那一段） */
  portId?: string
  note: string
  reason?: string
}

/**
 * 新增一个「还没拉线」的接口伪节点（Houdini 21：Sub-Network Input / Output 是网络里一个独立对象，
 * 先把它摆出来，再把它拖到内部节点的插座上 —— 拉上那一刻才记下 `from`）。
 * 与 `applyInterfaceConnect` 里「拖线时顺手长一格」分岔：那条是拖线带出来的，这条是右键直接摆；
 * 摆出来的格 `from` 为空，视图里照常有一块 `Sub-Network Input #N` 板（`place()` 里恒 `visible`），
 * 从它那颗把手拉一根线到内部节点、或把内部出口拖到它上面，就由 `applyInterfaceConnect` 的非空槽分支绑上。
 */
export function addInterfacePort(
  sub: ContainerSubgraph | null | undefined,
  dir: 'in' | 'out',
  opts: { label?: string } = {},
): AddPortResult {
  const inputs: AnyShellPort[] = Array.isArray(sub?.inputs) ? [...sub!.inputs!] : []
  const outputs: AnyShellPort[] = Array.isArray(sub?.outputs) ? [...sub!.outputs!] : []
  const list = dir === 'in' ? inputs : outputs
  if (dir === 'in') {
    const maxIn = readMaxInputs(sub)
    if (maxIn !== undefined && inputs.length >= maxIn) {
      return { ok: false, inputs, outputs, note: '', reason: `这颗容器的输入口上限是 ${maxIn}（HDA maxInputs），已经占满` }
    }
  }
  const id = uniquePortId(list, dir === 'in' ? 'in' : 'out')
  const custom = typeof opts.label === 'string' && opts.label.trim() ? opts.label.trim() : ''
  const name = custom || id
  const row: AnyShellPort = { id, name, label: name, type: 'DATA' }
  const next = [...list, row]
  return {
    ok: true,
    inputs: dir === 'in' ? next : inputs,
    outputs: dir === 'out' ? next : outputs,
    portId: id,
    note: dir === 'in'
      ? `新增输入接口「${name}」—— 从它拉一根线到内部节点，或在外部壳上接上它`
      : `新增输出接口「${name}」—— 把内部节点拖到它上面`,
  }
}

export interface ConnectResult {
  inputs: AnyShellPort[]
  outputs: AnyShellPort[]
  /** 写成字面量 true 是有用的：调用方 `if (!r.changed)` 之后才能把 r 收窄成失败形状 */
  changed: true
  /** 说清这一次动了哪一格、动成了什么（界面上要能复述给用户，不能只回一个 true） */
  note: string
}

/** 一格自定义名的上限（边界上它就是一行文字，再长就得折行，折行就是他说的那种丑） */
export const PORT_NAME_MAX = 40

/** 改名结果：`ok:false` 时 `reason` 必非空且界面必须把那句原样贴出来（不许静默失败） */
export interface RenameResult {
  ok: boolean
  inputs: AnyShellPort[]
  outputs: AnyShellPort[]
  renamed?: string
  cleared?: boolean
  note: string
  reason?: string
}

/** 改名口（注入给边界块与外壳行：组件只调它，不自己写接口段） */
export type RenamePort = (dir: 'in' | 'out', portId: string, name: string) => RenameResult

/**
 * 下钻里「从连入块往内部拉一根线」/「从内部往连出块拉一根线」= **编辑接口段**，而不是往内容段塞一条不会执行的边。
 * 判据与浮窗菜单共用同一批函数：widget ⇒ 这一格就地记 `promotedFrom`（与浮窗「暴露参数」写的同一个形状，由
 * `findPromotionForWidget` 一处认）；数据端口 ⇒ 记 `from`。
 * 加的那一半：落在**空槽**把手上（`SG_NEW_SLOT_*`）= 长出一格，不是改已有那一格。用户那句「拖动一个，它会
 * 增长一个」说的就是这个分岔 —— 只有"改"没有"长"，一颗子图里第二个想暴露的端口就没有出口（ComfyUI 那块边界上
 * 永远多挂着的那颗灰点就是它）。新格的名字按 `exposedPortName` 一处算（`<内部节点名>.<端口名>`）；输入侧的提升
 * 仍走 `promoteWidgetToInput` —— 去重与 id 撞车都在它里面，不在这里再写一遍。
 */
export function applyInterfaceConnect(
  sub: ContainerSubgraph | null | undefined,
  params: EdgeLike | null | undefined,
  opts: {
    innerNodes?: unknown[]
    getHandleIds?: (node: unknown) => Set<string>
    /** 浏览器画不画这根把手（与画线/悬停同一份事实）—— 不注进来就按"画得到"处理（老行为）。
     *  ⚠ 起它**不再决定**这一格是不是参数（两根事实可以同时在），只决定这一格的类型。 */
    socketOf?: (node: unknown, handleId: string) => boolean
    /** 契约里这一格是不是**填得动**的控件（`isFillableWidgetSpec`：有 widget_type 且不是 'none'）
     *  —— 不注进来就退回"看用户填没填过" */
    widgetOf?: (nodeType: unknown, widgetKey: string) => boolean
  } = {},
): ConnectResult | { changed: false; reason: string } {
  let inputs: AnyShellPort[] = Array.isArray(sub?.inputs) ? [...sub!.inputs!] : []
  let outputs: AnyShellPort[] = Array.isArray(sub?.outputs) ? [...sub!.outputs!] : []
  if (!params) return { changed: false, reason: '没有连线参数' }
  // 内部节点清单：算名字要用（`<节点名>.<端口名>`），认「那颗节点还在不在」也要用。
  // 调用方没传时回落接口段自己带的那份内容 —— 少这一句，收纳后的第一次拖线就会算不出名字。
  const innerNodes = Array.isArray(opts.innerNodes)
    ? opts.innerNodes
    : (Array.isArray(sub?.nodes) ? (sub!.nodes as unknown[]) : [])
  const findInner = (id: unknown) => innerNodes.find((n) => String((n as { id?: unknown })?.id ?? '') === String(id ?? '')) as Record<string, unknown> | undefined
  /** 把手 id 里的端口名（三段格式才有；裸把手名原样交回 —— 把它变成空串就等于没名字了） */
  const portNameOfHandle = (h: string) => handlePortNameOf(h) || h

  if (interfaceNodeDirOf(params.source) === 'in') {
    const handle = String(params.sourceHandle ?? '')
    // 落在空槽上 = **长一格**；落在已有那一格上 = 改这一格接的是谁。两个落点两件事。
    const growing = isNewSlotHandle(handle)
    const portId = growing ? '' : handle.replace(SG_OUT_HANDLE, '')
    const nodeId = String(params.target ?? '')
    const node = findInner(nodeId)
    if (!node) return { changed: false, reason: '内部目标节点不在了' }
    const wv = (node.data as { widgetValues?: Record<string, unknown> } | undefined)?.widgetValues
    const targetHandle = String(params.targetHandle ?? '')
    const widgetKey = portNameOfHandle(targetHandle)
    /**
     * 「这一格到底是插座还是可填字段」—— 改判的证据来源，再改一次**优先序**。
     * 那一版是 `!hasSocket && hasWidget`（"有把手就当它是数据线"）：它治好了「没有把手的字段被记成 from ⇒ 挂
     * 一枚断了」，却把相反那件事留下来了 —— **两种事实可以同时成立**：复刻族（`krea2r/*`）的控件格在契约里同时是进口
     * （`replica-defs.ts` 的 `capOf` 把 `widgetPorts` 也写进 `ports.input`），于是"有把手"赢了一切。用户实拍那句就是
     * 这一条的产物：「我把模型系列拉出来，连接到连入上面，外面应该就能看到这个参数了」而壳上那一屏什么都没有。
     * 现在的优先序：**能填的字段就是参数格**（记 `promotedFrom`，壳上摆控件、执行侧按提升注入），把手这个事实不丢 ——
     * 它改说这一格的**类型**（`type:名:类型` 里那一段），于是顶边那颗点的颜色与外面那根线的类型闸都跟着真实类型走，
     * 而不是硬写一个 STRING。真数据口（契约里 `widget_type:'none'`，画不出控件）仍然落 `from`：把它当参数就是 * 那句「假控件」。
     */
    const hasSocket = opts.socketOf ? opts.socketOf(node, targetHandle) : true
    const wvHas = !!(wv && typeof wv === 'object' && widgetKey && Object.prototype.hasOwnProperty.call(wv, widgetKey))
    const hasWidget = opts.widgetOf
      ? opts.widgetOf((node as { type?: unknown }).type, widgetKey)
      : wvHas
    /**
     * 两个判据都没注进来（老调用方、老测试）⇒ 整条退回旧证据（"看用户填没填过"）——
     * 这不是留洞，是让"改判据"这件事在注入处一次改完，不逼所有调用方同批跟上；
     * 下钻那条口两处都注了（见 useSubgraphNavigation 的 socketOf / widgetOf），线上走的就是新路径。
     */
    const isWidget = (opts.socketOf || opts.widgetOf) ? hasWidget : wvHas
    /** 这一格显示成什么类型：有真把手就跟着把手那一段（万能接口那句），没有才用声明的 */
    const faceType = hasSocket ? (handlePortTypeOf(targetHandle) || '') : ''
    if (!hasSocket && !hasWidget && opts.socketOf) {
      return {
        changed: false,
        reason: `内部那颗「${innerNodeLabel(node)}」既没有「${widgetKey}」这根插座，也没有这个可填字段 —— 这一格没动（换一颗节点接，或先把它暴露出来）`,
      }
    }
    if (growing) {
      // HDA maxInputs 硬顶（对齐 Houdini 数字资产的最大输入数）：已有输入格已到上限就不再长新格。
      // 重绑已有格（growing=false）不闸 —— 那是改「这一格接的是谁」，不加口。断线也照旧（只减不增）。
      const maxIn = readMaxInputs(sub)
      if (maxIn !== undefined && inputs.length >= maxIn) {
        return {
          changed: false,
          reason: `这颗容器的输入口上限是 ${maxIn}（HDA maxInputs），已经占满 —— 要换一个来源，把线拖到已有那一格上（不新增）`,
        }
      }
      const name = exposedPortName(innerNodeLabel(node), widgetKey)
      if (isWidget) {
        const innerWv = wv && typeof wv === 'object' && Object.prototype.hasOwnProperty.call(wv, widgetKey) ? wv[widgetKey] : undefined
        const baseDef = sub && typeof sub === 'object' ? (sub as Record<string, unknown>) : {}
        const promoted = promoteWidgetToDefinition(
          { ...baseDef, inputs },
          { nodeId, widgetKey, label: name, name, type: faceType || undefined, defaultValue: innerWv },
        )
        if (!promoted.added) return { changed: false, reason: `「${name}」已经暴露过了 —— 要改它接的是谁，把线拖到那一格上（不新增）` }
        // 参数接口拆轴：写 paramInterface，不进 inputs 端口表
        if (sub && typeof sub === 'object' && Object.isExtensible(sub)) {
          ;(sub as Record<string, unknown>)[PARAM_INTERFACE_KEY] = (promoted.def as Record<string, unknown>)[PARAM_INTERFACE_KEY]
          delete (sub as Record<string, unknown>).promotedParams
        }
        return { inputs, outputs, changed: true, note: `参数接口多出「${name}」：这一格的值由外壳参数给（不占连线端口）` }
      }
      const id = uniquePortId(inputs, widgetKey || `in-${nodeId}-${inputs.length}`)
      inputs = [...inputs, { id, name: widgetKey, label: name, type: handlePortTypeOf(targetHandle), from: { nodeId, handle: targetHandle } }]
      return { inputs, outputs, changed: true, note: `多出一格「${name}」：把它连到内部那根同名把手上` }
    }
    const idx = inputs.findIndex((p) => String(p?.id ?? '') === portId)
    if (idx < 0) return { changed: false, reason: `连入块上没有「${params.sourceHandle}」这一格（它可能刚被删掉）` }
    const port = inputs[idx]
    if (isWidget) {
      // 重绑到可填控件 = 把它变成参数接口条目并移出端口表（拆轴：参数不占端口）
      const baseDef = sub && typeof sub === 'object' ? (sub as Record<string, unknown>) : {}
      const name = String((port as { label?: unknown }).label ?? (port as { name?: unknown }).name ?? widgetKey)
      const promoted = promoteWidgetToDefinition(
        { ...baseDef, inputs },
        { nodeId, widgetKey, label: name, name, type: faceType || String(port.type || 'STRING') },
      )
      const nextInputs = inputs.filter((p) => String((p as { id?: unknown })?.id ?? '') !== portId)
      if (sub && typeof sub === 'object' && Object.isExtensible(sub)) {
        ;(sub as Record<string, unknown>)[PARAM_INTERFACE_KEY] = (promoted.def as Record<string, unknown>)[PARAM_INTERFACE_KEY]
        delete (sub as Record<string, unknown>).promotedParams
        ;(sub as Record<string, unknown>).inputs = nextInputs
      }
      return { inputs: nextInputs, outputs, changed: true, note: `已把「${name}」提升为参数接口（不再占连线端口）` }
    }
    inputs[idx] = { ...port, from: { nodeId, handle: targetHandle }, promotedFrom: undefined }
    return { inputs, outputs, changed: true, note: `已把「${targetHandle}」记为这一格的内部落点` }
  }

  if (interfaceNodeDirOf(params.target) === 'out') {
    const srcNodeId = String(params.source ?? '')
    const srcNode = findInner(srcNodeId)
    if (!srcNode) {
      return { changed: false, reason: isInterfaceNodeId(srcNodeId) ? '连出块两边都要由内部节点接进来' : '内部那颗节点不在了 —— 这一格没动' }
    }
    const handle = String(params.targetHandle ?? '')
    const srcHandle = String(params.sourceHandle ?? '')
    const portName = portNameOfHandle(srcHandle)
    if (isNewSlotHandle(handle)) {
      const name = exposedPortName(innerNodeLabel(srcNode), portName)
      const id = uniquePortId(outputs, portName || `out-${srcNodeId}-${outputs.length}`)
      outputs = [...outputs, { id, name: portName, label: name, type: handlePortTypeOf(srcHandle), from: { nodeId: srcNodeId, handle: srcHandle } }]
      return { inputs, outputs, changed: true, note: `多出一格「${name}」：退出这一层后，外面接上它的线就是把内部那个出口交出去` }
    }
    const portId = handle.replace(SG_IN_HANDLE, '')
    const idx = outputs.findIndex((p) => String(p?.id ?? '') === portId)
    if (idx < 0) return { changed: false, reason: `连出块上没有「${handle}」这一格` }
    outputs[idx] = { ...(outputs[idx] as Record<string, unknown>), from: { nodeId: srcNodeId, handle: srcHandle } }
    return { inputs, outputs, changed: true, note: '已把内部出口记进这一格' }
  }
  return { changed: false, reason: '这条线两端都不在接口块上，按内部连线处理' }
}

/**
 * 拆掉一条接口线 = 撤销这一格的落点。提升出去的格子必须走 `revokePromotedInput`（同一个撤销口），并让调用方去断
 * **外部**那条线 —— 断线这件事只有一份实现（`edgesCutForRevoked`），菜单与这里共读。
 * （用户：「增加后我把它断掉，它不会退掉，那个接口应该会减少」）：断完这一头之后**另一头也没线**的那一格，整格
 * 从接口段里去掉。判据与块上「要不要摆这一行」是同一条（`portShowsOnBlock`）—— 一行都不该出现的格还留在接口段里，
 * 表现就是壳上挂着一根屏上看不见的把手：摸得着、看不见，比多摆一行坏得多。
 * 只断了一头（另一头还有线）的格**留着**：他在外面拔线往往只是想换个来源，删了就没有可接回去的落点，那会变成
 * 「我把它断了，现在接不回去了」。
 */
export function applyInterfaceDisconnect(
  sub: ContainerSubgraph | null | undefined,
  edge: EdgeLike | null | undefined,
  opts: { drivenIn?: Set<string>; drivenOut?: Set<string> } = {},
): { inputs: AnyShellPort[]; outputs: AnyShellPort[]; revoked?: AnyShellPort; cleared?: string; removed?: string; note: string } {
  const inputs: AnyShellPort[] = Array.isArray(sub?.inputs) ? [...sub!.inputs!] : []
  const outputs: AnyShellPort[] = Array.isArray(sub?.outputs) ? [...sub!.outputs!] : []
  if (!edge) return { inputs, outputs, note: '没有这条线' }
  /** 断完这头之后这一格还有没有别的线 —— 与块上「要不要摆这一行」共用同一条判据 */
  const stillWired = (port: AnyShellPort | undefined, driven: Set<string> | undefined): boolean =>
    !!port && portShowsOnBlock(portSourceOf(port), !!driven?.has(String(port.id ?? '')))
  /** 两头都没线 ⇒ 撤掉整格（返回过滤后的新数组与撤掉的 id） */
  const dropIfDead = (list: AnyShellPort[], portId: string, driven: Set<string> | undefined)
    : { list: AnyShellPort[]; removed: boolean } => {
    const after = list.find((p) => String(p?.id ?? '') === portId)
    if (!after || stillWired(after, driven)) return { list, removed: false }
    return { list: list.filter((p) => p !== after), removed: true }
  }
  if (interfaceNodeDirOf(edge.source) === 'in') {
    const portId = String(edge.sourceHandle || '').replace(SG_OUT_HANDLE, '')
    const port = inputs.find((p) => String(p?.id ?? '') === portId)
    const allParams = readPromotedParams(sub)
    const promotedHit = allParams.find((p) => p.id === portId)
      || (port && (port as { promotedFrom?: unknown }).promotedFrom ? allParams.find((p) => p.id === portId) : undefined)
    if (promotedHit) {
      // 参数接口拆轴：撤销从 paramInterface 移除（并把旧形态挂在 inputs 上的 promotedFrom 迁出）
      const left = allParams.filter((p) => p.id !== portId)
      const nextDef = writePromotedParams({ ...(sub as Record<string, unknown> || {}), inputs }, left)
      if (sub && typeof sub === 'object' && Object.isExtensible(sub)) {
        ;(sub as Record<string, unknown>)[PARAM_INTERFACE_KEY] = nextDef[PARAM_INTERFACE_KEY]
        delete (sub as Record<string, unknown>).promotedParams
        ;(sub as Record<string, unknown>).inputs = nextDef.inputs
      }
      const revokedPort = port || ({ id: portId, label: promotedHit.name, type: promotedHit.type, promotedFrom: { ...promotedHit.promotedFrom } } as AnyShellPort)
      return { inputs: (Array.isArray(nextDef.inputs) ? nextDef.inputs : []) as AnyShellPort[], outputs, revoked: revokedPort, note: `已取消「${portId}」的参数提升` }
    }
    const cleared = inputs.map((p) => (String(p?.id ?? '') === portId ? { ...(p as Record<string, unknown>), from: undefined } : p))
    const dropped = dropIfDead(cleared, portId, opts.drivenIn)
    if (dropped.removed) return { inputs: dropped.list, outputs, removed: portId, note: `内部那根线断了，外面也没接 —— 撤掉这一格「${portId}」` }
    return { inputs: dropped.list, outputs, cleared: portId, note: `已断开「${portId}」的内部落点` }
  }
  if (interfaceNodeDirOf(edge.target) === 'out') {
    const portId = String(edge.targetHandle || '').replace(SG_IN_HANDLE, '')
    const cleared = outputs.map((p) => (String(p?.id ?? '') === portId ? { ...(p as Record<string, unknown>), from: undefined } : p))
    const dropped = dropIfDead(cleared, portId, opts.drivenOut)
    if (dropped.removed) return { inputs, outputs: dropped.list, removed: portId, note: `内部那个出口断了，外面也没人接 —— 撤掉这一格「${portId}」` }
    return { inputs, outputs: dropped.list, cleared: portId, note: `已断开连出「${portId}」的来源` }
  }
  return { inputs, outputs, note: '这条线不是接口线' }
}

/**
 * 改一格的显示名（④，用户：「每个接口其实是可以改名的…双击接口的名字就可以进行重命名」）。三条判据各有理由：
 *  ① **只写 `alias`，绝不动 `id`**：`id` 是边数据里的把手名（`sg-out:<id>` / 壳上的把手 id）。拿显示名当身份就是
 *     「我把外面已经连好的线当场弄断」—— 本仓在端口/把手上为这件事付过好几次学费（的「端点穿节点中心」、
 *     的进出口同名撞车）。
 *  ② **空串 = 取消自定义名**，不是"改成空"：清空那一格的用户意图是"我还是想知道它接的是谁"，留着 alias 为空串会让
 *     `portDisplayName` 一路退到属性名 —— 那正是他要的默认行为。
 *  ③ **超长拒并点名上限**，不静默截断：截断会把用户写的名字变成另一个名字，而他下一次看界面会以为是自己打错了
 *     （§1.6：拿部分成功冒充全部）。
 */
export function renameInterfacePort(
  sub: ContainerSubgraph | null | undefined,
  dir: 'in' | 'out',
  portId: unknown,
  name: unknown,
): RenameResult {
  const inputs: AnyShellPort[] = Array.isArray(sub?.inputs) ? [...sub!.inputs!] : []
  const outputs: AnyShellPort[] = Array.isArray(sub?.outputs) ? [...sub!.outputs!] : []
  const list = dir === 'out' ? outputs : inputs
  const id = String(portId ?? '')
  const idx = list.findIndex((p) => String(p?.id ?? '') === id)
  if (!id || idx < 0) {
    return { ok: false, inputs, outputs, note: '', reason: '这一格已经不在了（可能刚被断掉撤掉），名字没处写' }
  }
  const port = list[idx] as Record<string, unknown>
  const raw = String(name ?? '')
  const next = raw.trim()
  if (raw.length > 0 && !next) {
    return { ok: false, inputs, outputs, note: '', reason: '名字不能只有空格 —— 要恢复成属性名请把这一格清空（删掉字再回车）' }
  }
  const written = [...list]
  if (!next) {
    if (!portNameIsCustom(port)) return { ok: false, inputs, outputs, note: '', reason: '这一格本来就是跟着属性名走的，没有可取消的自定义名' }
    const { alias: _drop, ...rest } = port
    written[idx] = rest as AnyShellPort
    const back = portDisplayName(written[idx], portSourceOf(written[idx]))
    return { ok: true, inputs: dir === 'out' ? inputs : written, outputs: dir === 'out' ? written : outputs, cleared: true, note: `已改回跟随属性名「${back}」` }
  }
  if (next.length > PORT_NAME_MAX) {
    return { ok: false, inputs, outputs, note: '', reason: `名字太长了（${next.length} 字，上限 ${PORT_NAME_MAX}）—— 这一格在边界上只有一行的位置` }
  }
  written[idx] = { ...port, alias: next }
  const still = portSourceOf(written[idx])
  const attr = innerPortName(still, written[idx])
  return {
    ok: true,
    inputs: dir === 'out' ? inputs : written,
    outputs: dir === 'out' ? written : outputs,
    renamed: next,
    // 名字改了而它接的东西没改 —— 这句话要说出来，否则用户会以为改名等于换了一根线
    note: `这一格现在叫「${next}」` + (attr && attr !== next ? `（它接的还是「${attr}」，连线一字未动）` : ''),
  }
}

/** 换序结果：`ok:false` 时 `reason` 必非空（不许静默什么都不做） */
export interface ReorderResult {
  ok: boolean
  inputs: AnyShellPort[]
  outputs: AnyShellPort[]
  moved?: string
  note: string
  reason?: string
}

/** 换序口（边界块只调它，不自己 splice 一份顺序 —— 与 `renameInterfacePort` 同一条理由） */
export type ReorderPort = (dir: 'in' | 'out', portId: string, beforeId: string) => ReorderResult

/**
 * 把一格在接口序列里挪个位置。用户指着应用顶部那排工作流标签说：
 * 「参考一下工作流顶部的那个工作流，同样是可以重命名、可以拖动位置的，
 *  这样子才可以形成一套完整的、可用的蓝图内部的输入和输出」
 *
 * 语义与标签换序同一条：**只改数组顺序**。`id` / `from` / `promotedFrom` / `alias` 一字不动 ——
 * 边数据认的是 id，而顺序只决定"排在第几格"（块上的名字与它下面那颗圆点、
 * 蓝图壳顶边那一排点，全都按这个顺序摆 ⇒ 换完序这三处一起跟着走，不需要谁去同步谁）。
 *
 * @param beforeId 非空 = 插到这一格**前面**；空 = 放到末尾（拖过最后一格右边那种）
 */
export function moveInterfacePort(
  sub: ContainerSubgraph | null | undefined,
  dir: 'in' | 'out',
  portId: string,
  beforeId = '',
): ReorderResult {
  const inputs: AnyShellPort[] = Array.isArray(sub?.inputs) ? [...sub!.inputs!] : []
  const outputs: AnyShellPort[] = Array.isArray(sub?.outputs) ? [...sub!.outputs!] : []
  const list = dir === 'out' ? outputs : inputs
  const who = dir === 'out' ? '连出' : '连入'
  const idx = list.findIndex((p) => String(p?.id ?? '') === String(portId ?? ''))
  if (idx < 0) return { ok: false, inputs, outputs, note: '', reason: `${who}块上没有「${portId}」这一格（它可能刚被删掉）` }
  if (beforeId && beforeId === portId) return { ok: false, inputs, outputs, note: '', reason: '不能拖到自己那一格上' }
  const rest = list.filter((_, i) => i !== idx)
  let at = rest.length
  if (beforeId) {
    const j = rest.findIndex((p) => String(p?.id ?? '') === beforeId)
    if (j < 0) return { ok: false, inputs, outputs, note: '', reason: `${who}块上没有「${beforeId}」这一格（拖到的那一头刚没了）` }
    at = j
  }
  const written = [...rest.slice(0, at), list[idx], ...rest.slice(at)]
  const label = portLabelOf(list[idx]) || String(portId)
  return {
    ok: true,
    inputs: dir === 'out' ? inputs : written,
    outputs: dir === 'out' ? written : outputs,
    moved: String(portId),
    // 落在原位也是一件要说的话（不是失败，但也不能报"挪好了"）；换了位要说清第几格，
    // 并明说连线与名字没动 —— 他会以为拖一下把接的东西换了（改名那条也说过同一句）。
    note: at === idx
      ? `「${label}」还在第 ${at + 1} 格（没挪动）`
      : `「${label}」挪到第 ${at + 1} 格（${who}；它接的东西与名字一字未动）`,
  }
}

/**
 * 起手阈值（第四轮）：按住没挪动过这几个像素就还是一次**单击**。
 * 换序改成 pointer 事件之后，这条阈值是"单击选中 / 双击改名 / 按住拖动"三件事不打架的唯一边界：
 * 没越过它就不吞掉 click 与 dblclick（也不 setPointerCapture，那条会改变 click 的派发目标）。
 */
export const DRAG_START_PX = 4

/**
 * 拖了多少像素 = 挪了几格。
 *
 * ⚠ `stepPx` 要由调用方给**屏上实测**的那一格宽度（`getBoundingClientRect().width`），
 *   不能吃 `SGIO_SLOT_W` 那个布局值：画布带缩放（vue-flow 的 transform: scale），
 *   而 clientX 是屏幕像素 —— 0.5 倍缩放时按布局值算，拖两格才走一格（⑱-4 钉的就是这一条）。
 *   量不到宽（0 / NaN，jsdom 就是这么骗人的）时交回 0 而不是"按 1 格算"：
 *   拿一个假定的步长去解释真实位移，比不动更坏。
 */
export function slotShiftFromDelta(dx: number, stepPx: number): number {
  const step = Number(stepPx) || 0
  if (step <= 0) return 0
  return Math.round((Number(dx) || 0) / step)
}

/**
 * 「从第 from 格挪 shift 格之后，该把**谁**写在它前面」—— `moveInterfacePort` 那个落点参数在这里算。
 *
 * 为什么需要这一处：`moveInterfacePort` 吃的是"插到某一格前面"（与顶部标签那条口一致），
 * 而拖拽量出来的是"落在第几格"。两者之间差一次"把被拖那格从数组里摘掉"的下标平移 ——
 * 往前挪 t=to，往后挪 t=to+1；越过末尾就是追加（`beforeId` 空串那一条语义）。
 * 写在这儿而不是组件里：这段下标算术在 DOM 里错半格是看不出来的，而它是能单测的纯函数。
 *
 * @returns 落点那格的 id；`''` = 落到最后一格；`null` = 没挪动（调用方据此**不写、也不出声**）
 */
export function dropBeforeId(ids: string[], from: number, shift: number): string | null {
  const n = Array.isArray(ids) ? ids.length : 0
  if (!n || from < 0 || from >= n) return null
  const to = Math.max(0, Math.min(n - 1, from + (Number(shift) || 0)))
  if (to === from) return null
  const t = to < from ? to : to + 1
  if (t >= n) return ''
  return t === from ? null : ids[t]
}

/**
 * 撤销提升后要把挂在**外部**壳端口上的线一起断掉（不然线还在、端口没了 = 端点穿节点中心）。
 * 判据一处：浮窗右键「取消暴露」与下钻里拆线都走这里，各自 filter 一份迟早一边断一边不断。
 */
function edgesCutForRevoked(edges: EdgeLike[] | null | undefined, containerId: string, portId: string): { edges: EdgeLike[]; cut: number } {
  if (!Array.isArray(edges)) return { edges: [], cut: 0 }
  const keep: EdgeLike[] = []
  let cut = 0
  for (const e of edges) {
    const hits = (String(e?.source ?? '') === String(containerId) && String(e?.sourceHandle ?? '') === String(portId))
      || (String(e?.target ?? '') === String(containerId) && String(e?.targetHandle ?? '') === String(portId))
    if (hits) cut++
    else keep.push(e)
  }
  return { edges: keep, cut }
}

/**
 * 「这一格被壳参数接管了吗」—— 界面与（将来的）执行读的同一条判据。
 * 提升关系走 `findPromotionForWidget`（唯一实现，本文件不再判第二遍 promotedFrom），
 * 「外部有没有真在供值」走 drivenInputIds（唯一实现）。
 */
export function widgetTakeover(
  shellInputs: AnyShellPort[] | null | undefined,
  driven: Set<string> | null | undefined,
  nodeId: unknown,
  widgetKey: string,
): { portId: string; label: string; driven: boolean } | null {
  const port = findPromotionForWidget(shellInputs, String(nodeId ?? ''), widgetKey)
  if (!port) return null
  const id = String(port.id ?? '')
  return { portId: id, label: String((port as { label?: unknown }).label || id), driven: !!(driven && driven.has(id)) }
}

/** 端口状态的一句话（代理块与接管提示共读同一份措辞，不留两份文案） */
const PORT_STATE_TEXT: Record<'in' | 'out', Record<PortState, string>> = {
  in: {
    driven: '外部在供值 · 内部那一格已不可填',
    idle: '已暴露为壳输入 · 还没接线（跑的时候用内部的值）',
    unwired: '已接内部端口',
    // 「记着落点但那头已经没了」与「还没接」的下一步动作相反：前者要回去查是什么被删了，
    // 后者只要拖一根线。合成一句就是两件事都说不清（§1.6）。
    missing: '内部那一格已经不在了 —— 这一格现在什么都接不到',
    unknown: '还没接内部落点 —— 从这一格往下拉一条线',
  },
  out: {
    driven: '已接内部出口',
    idle: '已接内部出口',
    unwired: '已接内部出口',
    missing: '内部那个出口已经不在了 —— 这一格交不回东西',
    unknown: '还没接内部来源 —— 把内部那格往上连到这里',
  },
}

/** 取某一块上某个端口的说法（一处出口，界面不许自己拼句子） */
export function portStateText(dir: 'in' | 'out', state: PortState): string {
  return PORT_STATE_TEXT[dir][state] || ''
}

/**
 * 这一格现在接在内部的谁身上（`批量mask.遮罩` 那种路径名）。
 * 「落点记着但那颗节点已经不在了」必须与「还没接内部落点」分开说：前者的下一步是去查
 * 是什么被删了，后者的下一步才是进子图拖一根线 —— 合成一句就是两件事都说不清（§1.6）。
 */
export function sourcePathText(source: PortSource, innerNodes: unknown[] | null | undefined): string {
  if (!source) return ''
  const list = Array.isArray(innerNodes) ? innerNodes : []
  const node = list.find((x) => String((x as { id?: unknown })?.id ?? '') === String(source.nodeId))
  if (!node) return `内部那颗节点（${source.nodeId}）已经不在了`
  return portNameFromSource(source, node)
}

/** 外壳上一行要说的东西（渲染形状，不是第二份数据真相：全部字段都从接口段现算） */
export interface ShellRow {
  dir: 'in' | 'out'
  portId: string
  /** 显示名（portDisplayName 那一份优先序：自定义名 > 属性名 > 接口段名字） */
  label: string
  /** 用户自己改过的名字（外壳那一行要能看出「这是改过的」） */
  custom?: boolean
  /** 接在内部的谁身上；没落点就是空串 */
  src: string
  state: PortState
  /** 提升出来的参数格：有它才渲染控件（数据端口没有控件，硬画就是「标了不生效」） */
  widget: { nodeId: string; key: string; spec: WidgetSpec | null } | null
  /** 参数接口元信息（定义 paramInterface 里的对外名/类型/默认值/顺序，控件按它渲染） */
  name?: string
  type?: string
  defaultValue?: unknown
  order?: number
  /** 参数接口条目 key（拆轴后与连线端口 id 不共享一套语义） */
  paramKey?: string
  group?: string
  hiddenWhen?: string
  disabledWhen?: string
  help?: string
  importedFrom?: { nodeId: string; widgetKey: string }
}

/**
 * 外壳上该出现哪几行 —— 与 /几条用户口径合在这一处实现。**输入侧一行出现的条件，且仅这一条**：`paramCellOf(...)` 认得出 「一格可填的参数」（提升格 `promotedFrom`，或 之前拖出来、当时记成 `from` 而契约里确实是可填控件的那些格：**接没接线都在**，规格
 * 读得出才可填），或 `drivenIn.has(p.id)`（数据格：外部真在这格上供值才有行），或落点已丢（`missing` 那一档要说得出，且只在它本来就看得见 时）。**出口侧（2026-10-29 用户裁定改判）**：「里面接了就在外面摆一行」—— 里面那格真接了内部来源（`portSourceOf` 有落点）**或**
 * 外面真有人取走（`drivenOut.has(p.id)`），两条满足其一就有行；两个都不成立（内部还没接过任何东西的空格）才不上屏。上一版只认 `drivenOut`：用户在里面把「在线」那颗的模型接到边界，退出看壳 —— 只多了一根裸线，正文什么都没有（实拍图3/4），读起来就是
 * 「连出来的东西丢了」。`widget` 恒为 null（出口格交回的是内部那颗的出口值，控件画上去就是假控件）。
 * 「连上了」这一格**变灰而行不消失** —— 灰说「现在不由这里定」，消失说「这儿什么都没接」，两句是相反的话（参照物同一条：`LGraphNode.ts:3945-3950`
 * 的 `computedDisabled` 只置 disabled）。「给不给行」与「给不给把手」是**两条**判据：后者归 `BlueprintContainerNode` 顶边那一段，判据是**每一格都
 * 给** —— ComfyUI 给 `subgraph.inputs` 每一格无条件建壳口（`SubgraphNode.ts:551-599`），填不填得动另由 `computedDisabled` 判，连上 ⇒ 不可填、
 * **不是消失**。做成纯函数而不是让组件自己 filter：组件在 jsdom 里拿不到 vue-flow 的边表（`useVueFlow()` 抛错退成「一条都没有」），「连上才
 * 出现」在测试里永远只能靠读源码文本断言 —— 而**文本在场不等于行为还在**；抽出来之后两个方向、四种端口形状都是可直接喂进去证伪的行为例。
 */
export function buildShellRows(
  sub: { inputs?: AnyShellPort[] | null; outputs?: AnyShellPort[] | null; nodes?: unknown[] | null; promotedParams?: unknown; paramInterface?: unknown } | null | undefined,
  opts: {
    drivenIn?: Set<string> | null
    drivenOut?: Set<string> | null
    specOf?: (type: unknown, widgetKey: string) => WidgetSpec | null
  } = {},
): ShellRow[] {
  const promotedParams = readPromotedParams(sub)
  const rawInputs = Array.isArray(sub?.inputs) ? sub!.inputs! : []
  // 拆轴：端口表只放连线口；参数接口另起一轴（下面单独长行）
  const inputs = rawInputs.filter((p) => !isParamPort(p, promotedParams))
  const outputs = Array.isArray(sub?.outputs) ? sub!.outputs! : []
  const inner = Array.isArray(sub?.nodes) ? (sub!.nodes as Array<Record<string, unknown>>) : []
  const drivenIn = opts.drivenIn || new Set<string>()
  const drivenOut = opts.drivenOut || new Set<string>()
  const specOf = opts.specOf || readWidgetSpec
  const rows: ShellRow[] = []

  // 1) 参数接口（paramInterface）：不占端口、不进连线，独立渲染成控件行；元数据并进控件规格
  for (const param of promotedParams) {
    const hasSrc = !!(param.promotedFrom.nodeId && param.promotedFrom.widgetKey)
    if (hasSrc) {
      const node = inner.find((n) => String(n?.id ?? '') === param.promotedFrom.nodeId)
      if (!node) continue
      const src: PortSource = { kind: 'widget', nodeId: param.promotedFrom.nodeId, widgetKey: param.promotedFrom.widgetKey }
      const cell = paramCellOf(src, node, specOf)
      const baseSpec = cell?.spec || (Array.isArray(param.widget) ? (param.widget as unknown as WidgetSpec) : null)
      if (!baseSpec) continue
      rows.push({
        dir: 'in',
        portId: param.id,
        label: param.name,
        custom: false,
        src: sourcePathText(src, inner),
        // 参数不再靠接线供值：只有显式 host 驱动才算 driven（拆轴后常态是 idle）
        state: drivenIn.has(param.id) ? 'driven' : 'idle',
        widget: {
          nodeId: cell?.nodeId ?? param.promotedFrom.nodeId,
          key: cell?.widgetKey ?? param.promotedFrom.widgetKey,
          spec: withParamMeta(baseSpec, param),
        },
        name: param.name,
        type: param.type,
        defaultValue: param.defaultValue,
        order: param.order,
        paramKey: param.id,
        ...(param.group ? { group: param.group } : {}),
        ...(param.hiddenWhen ? { hiddenWhen: param.hiddenWhen } : {}),
        ...(param.disabledWhen ? { disabledWhen: param.disabledWhen } : {}),
        ...(param.help ? { help: param.help } : {}),
        importedFrom: { ...param.promotedFrom },
      })
    } else {
      // 新建参数（不绑定内部节点）：控件规格取显式 widget 或按 type 合成
      const baseSpec = Array.isArray(param.widget)
        ? (param.widget as unknown as WidgetSpec)
        : ([param.defaultValue ?? '', { widget_type: param.type || 'text', label: param.name }] as unknown as WidgetSpec)
      rows.push({
        dir: 'in',
        portId: param.id,
        label: param.name,
        custom: false,
        src: '',
        state: drivenIn.has(param.id) ? 'driven' : 'idle',
        widget: { nodeId: '', key: param.id, spec: withParamMeta(baseSpec, param) },
        name: param.name,
        type: param.type,
        defaultValue: param.defaultValue,
        order: param.order,
        paramKey: param.id,
        ...(param.group ? { group: param.group } : {}),
        ...(param.hiddenWhen ? { hiddenWhen: param.hiddenWhen } : {}),
        ...(param.disabledWhen ? { disabledWhen: param.disabledWhen } : {}),
        ...(param.help ? { help: param.help } : {}),
      })
    }
  }

  // 2) 连线输入端口（普通数据口 + 契约里可填但记成 from 的旧格）
  for (const p of inputs) {
    const id = String((p as { id?: unknown } | null | undefined)?.id ?? '')
    if (!id) continue
    const src = portSourceOf(p)
    const node = src ? inner.find((n) => String(n?.id ?? '') === src.nodeId) : undefined
    const driven = drivenIn.has(id)
    const cell = paramCellOf(src, node, specOf)
    if (!driven && !cell?.spec) continue
    rows.push({
      dir: 'in',
      portId: id,
      label: portNameIsCustom(p) ? (portDisplayName(p, src) || id) : (portDisplayName(p, src) || id),
      custom: portNameIsCustom(p),
      src: sourcePathText(src, inner),
      state: !src ? 'unknown' : !node ? 'missing' : driven ? 'driven' : 'idle',
      widget: cell ? { nodeId: cell.nodeId, key: cell.widgetKey, spec: cell.spec } : null,
    })
  }

  // 3) 输出端口
  for (const p of outputs) {
    const id = String((p as { id?: unknown } | null | undefined)?.id ?? '')
    if (!id) continue
    const src = portSourceOf(p)
    const node = src ? inner.find((n) => String(n?.id ?? '') === src.nodeId) : undefined
    if (!src && !drivenOut.has(id)) continue
    rows.push({
      dir: 'out',
      portId: id,
      label: portDisplayName(p, src) || id,
      custom: portNameIsCustom(p),
      src: sourcePathText(src, inner),
      state: !src ? 'unknown' : !node ? 'missing' : drivenOut.has(id) ? 'driven' : 'unwired',
      widget: null,
    })
  }
  return rows
}

/**
 * 外壳那一行的值袋从哪读、往哪写。两种容器两个去处，规则只这一处：
 *  · **本页实例**（`isRef=false`）⇒ 直接交回内部那一格的 `widgetValues` —— 现成通路，已被 `workflow-storage.ts` 的白名单一起收走，刷新不丢，结构上也不可能残留。
 *  · **蓝图引用** ⇒ 水合出来的那份 `subgraph` 落盘前会被整块剥掉（`stripBlueprintHydration`），往内部写等于没写
 *    —— 用户看到的就是「填完刷新，值反弹回定义」。所以引用壳上填的值住**这颗壳自己的** `hostWv`，键是**壳端口 id**
 *    而不是 widget 名（同一份蓝图里两颗内部节点可能有同名格子，按名记会互相盖）。交回的是带读写的视图：读 = 宿主袋
 *    优先、否则内部默认；写 = 只写宿主袋（不碰共享定义那份）。
 * 覆盖序 `线 > 宿主袋 > 内部默认` 与执行侧同一条（`subgraph-run.ts` 那句「未供值的提升格读 hostWv[portId]」）——
 * 两边各写一遍就又是"界面上填了而跑的时候不算"。为什么是纯函数而不是组件里的闭包：组件必须渲染 <Handle>，而 Handle
 * 要 vue-flow 注入的 store ⇒ 测试里挂不起来（`SubgraphShellRows` 当初被抽出去就是这个原因）。
 */
export function shellValueBag(opts: {
  isRef: boolean
  portId: string
  widgetKey: string
  innerNode: unknown
  hostWv?: Record<string, unknown> | null
}): Record<string, unknown> {
  const innerWv = ((opts.innerNode as { data?: { widgetValues?: Record<string, unknown> } } | undefined)
    ?.data?.widgetValues || {}) as Record<string, unknown>
  if (!opts.isRef) return innerWv
  const host = opts.hostWv || {}
  const view = Object.create(null) as Record<string, unknown>
  const key = opts.widgetKey
  const pid = opts.portId
  Object.defineProperty(view, key, {
    enumerable: true,
    configurable: true,
    get: () => (pid in host ? host[pid] : innerWv[key]),
    set: (v: unknown) => { host[pid] = v },
  })
  return view
}

/**
 * 锁定的蓝图引用上，**结构编辑**（连边界块 / 断它的线 / 改接口名 / 暴露参数 / 解散）那一句拒因。
 *
 * 为什么这句话要有一处出口：定的语义是「锁定 = 这一页的这颗引用不悄悄回写共享定义」，
 * 而退出那一步（`writeBackToBlueprint`）早就按这条把改动丢掉并出声了 —— 问题是**动手那一步没拦**：
 * 他在里面连了十分钟，退出时才在状态条扫过一句 warn，再刷新就全没了（用户 2026-10-06 实拍：
 * 「一旦连出去后保存，我刷新一下页面，或者切换到其他页面，那些线又断掉了…外面的接口又全部
 * 集中在一个里面，只有一个接口」）。"能改而存不住"比"改不了并告诉他为什么"坏得多（§1.6）。
 * 这一句同时给两条出口（解锁 / 解包），否则拒了就只是堵。
 */
export const LOCKED_REF_EDIT_HINT =
  '这份蓝图是锁定的 —— 在这里改接口或连线，退出时没地方落（改动只在这块屏上，刷新就没了）。'
  + '要改共享定义：先在画布上右键这颗壳选「解锁这份蓝图」再进来改；只想改本页：选「解包成本页实例」'

/** 这一颗是不是「锁定的蓝图引用」（结构编辑该当场拒的那一种）。形状与 isBlueprintRef 对齐：吃**节点**，不是 data */
export function isLockedBlueprintRef(
  node: unknown,
  refJudge: (n: unknown) => boolean,
): boolean {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  return !!data?.locked && refJudge(node)
}

