/* node-content.ts — 节点内容统一组件（PM 十次迭代 Part 1）：节点态与应用态渲染同一个 NodeContent，不再是「各渲染各的」；内容形态由节点自身决定：有 usage.block → 该板块的 Board；无 → 配置表单（画布同款 widget 渲染器，配置不丢失）；依赖单向无环（环内 TDZ 在本项目两次白屏）：node-registry / app-dock → node-content → node-capability / board-renderers / widgets；反向需要的节点定义查询与 widget 渲染器经 setNodeContentHost 注入（依赖倒置，不 import node-registry） */
import { computed, defineComponent, h, onMounted, reactive, ref, watch, type PropType, type VNode } from 'vue'
import { shellControls } from './shell-package-runtime.ts'
import { getNodeCapability, capabilityToNodeDef, type BoardCapability } from './node-capability.ts'
import { getBoardRendererForNode, resolveBoardRenderers } from './node-board-renderers.ts'
import { logger } from './core-logger.ts'
import { nodeDataRev, nodeDataRevMap, bumpNodeDataRev } from './node-data-rev.ts'
// 节点最近一次输出（2026-12-06 壳补 #7）：板读真 outputs，sidecar 环回数据面退役
import { outputsOf } from './core-execution-status.ts'
import { setWidgetSpecReader } from './node-widget-spec.ts'
// 图标 key 的解析本体在 node-icon-key.ts（一片叶子：界面层与引擎层共读；不 import node-registry，无环 —— 环内 TDZ 在本项目两次造成白屏）；这里只补两份宿主才知道的输入（def.icon 与「是不是蓝图壳」），判据不在本文件重算一遍
import { nodeIconKey } from './node-icon-key.ts'
// 第③笔：与画布标题栏同一个问号件、同一个取法（两态同源，不各写一份）
import HelpTip from './core-help-tip.ts'
// 三处同一棵参数树：定义 → HoudiniParm → 界面覆盖层（右栏 / 感叹号节点页 / 应用模式面板共用）
import { applyParmInterface, mergeParmInterfacesByScope } from './houdini-parm-interface.ts'
import { hdaTypeParmInterface } from './hda-parm-interface-store.ts'
import { isConvergedOrdinaryNode } from './chat-tristate-rule.ts'
import { houdiniParmsOfNodeDef } from './houdini-parm-from-def.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import { getLocale } from './ui-i18n.ts'
// 页壳的总线排（2026-11-29 并档）：与属性栏共用同一个组件，壳只负责挂载
// 后端（npm run mock）经 engine→registry 链会加载本文件，静态 import .vue 会直接炸 ERR_UNKNOWN_FILE_EXTENSION —— 组件由前端入口经 setPortBusPanelComponent 注册
let PortBusPanel: any = null
export function setPortBusPanelComponent(comp: any): void { PortBusPanel = comp }
// Houdini 参数编辑器唯一渲染器（ui-HoudiniParamEditor.vue）：与 PortBusPanel 同一条注入理由 ——
// 本文件被后端 mock 可达，禁静态 import .vue；由 sys-main 注册，未注册时退回旧配置表单
let HoudiniParamEditor: any = null
export function setHoudiniParamEditorComponent(comp: any): void { HoudiniParamEditor = comp }
// 页眉图标：与画布瓦片/节点库/暂存区同一枚（node-icon-catalog 目录 + 同一条解析链）
import { createTypeIcon } from './node-icon-catalog.ts'
import { buildNodeErrorElement, nodeErrorDataOfNode, type NodeErrorData } from './node-error-view.ts'
import { nodeHelpOf } from './node-help.ts'
import { linkKey } from './node-port-slots.ts'
// 「名字住在参数里」那一半的值判据与离线脚本共用一处（同一条链不许两侧各写一份）
import { nameFromParamValue } from './node-identity.ts'
import { portHandleId } from './node-port-types.ts'
import { variantOfNode, type AssetVariant } from './shell-asset-variants.ts'
// 按键粒度的修订号与它同批导出：node-registry.ts 从本模块 import 两者；（只导出 nodeDataRev 会让 node-registry 加载即 SyntaxError，整条执行链起不来）
export { nodeDataRev, nodeDataRevMap }

/** 内容组件消费的最小节点形状（vue-flow 节点 / store 内节点同构） */
export interface NodeContentNode {
  id?: string
  type?: string
  data?: Record<string, any> | null
  [k: string]: any
}

/* Board 载荷 (能力包 Board.vue 的 `block` prop)；两态唯一口径 —— 原来节点态用 `data.title`、应用态用解析标题, 同名不同值 */
export interface NodeBlockPayload {
  id: string
  nodeId: string
  blockType: string
  /** 节点类型（如 `geo/viewport`）。Board 里“按 node 分支”的族用它；
   *  blockType 是 usage.block（同族七型相同），不能拿来区分节点。 */
  nodeType: string
  title: string
  widgetValues: Record<string, any>
}

// ─── 共享管道: 节点 → 内容形态 / 标题 / 载荷 ────────────────────────────────；isComposeNode 已随「恒瓦片」裁定删除：data.form 不再有渲染路径消费

/** 节点 → 能力包 usage.block（无界面能力返回 ''） */
export function nodeBlockType(node: NodeContentNode | null | undefined): string {
  const type = String(node?.type || '')
  if (!type) return ''
  try {
    const cap = getNodeCapability(type)
    return cap && cap.usage ? String(cap.usage.block || '') : ''
  } catch (e) {
    return ''
  }
}

/** 节点是否有可用界面（Board 渲染器已注册） */
export function nodeHasBoard(node: NodeContentNode | null | undefined): boolean {
  return !!nodeBlockType(node)
}

/* 「参数板」节点：参数声明在 canvas.widgets、结果渲染委托只读 Board.vue 的族；背景：旧 compose 形态能改参数，切新 app 形态后参数区蒸发；此处按 category 判「参数板节点」；在 NodeContent 里于只读 Board 之上补回可编辑参数区（画布同款 widget 渲染器，值与 canvas 同源）；纳入：自动化 / 炒股 / 知识 / 验证 / Agent 五族 + 3D 族（geo3d：widgets 在 canvas、Board 是只读视口；不纳入则属性栏只嵌「节点内容」= 一个未执行的空视口，7 个节点的参数一格都不出现）；小说 nv.* 不纳入（用户 2026-10-01「没用的参数优化掉」，其 Board 自带完整编辑控件）；页面外壳族不纳入；SKIP：Board 自带可编辑控件会成双表单的节点 —— st.trade / sandbox.code / kb.search */
const PARAM_BOARD_CATEGORIES = new Set<string>(['自动化', '炒股', '知识', '验证', 'Agent', '3D'])
const PARAM_BOARD_SKIP_TYPES = new Set<string>(['st.trade', 'sandbox.code', 'kb.search'])

export function isParamBoardNode(node: NodeContentNode | null | undefined): boolean {
  const type = String(node?.type || '')
  if (!type || PARAM_BOARD_SKIP_TYPES.has(type)) return false
  try {
    const cap = getNodeCapability(type)
    const cat = String((cap && cap.canvas && (cap.canvas as any).category) || '')
    return PARAM_BOARD_CATEGORIES.has(cat)
  } catch {
    return false
  }
}

/* 节点显示名（两态唯一口径）:；用户给这一颗起的名字（`data.title`，重命名那颗钮写的就是它）；→ 能力包**自己声明过**的 `widgetValues.title` → `data.label` → `data.name`；→ 能力包 canvas.title → 节点定义 display_name → type */
export function resolveNodeTitle(node: NodeContentNode | null | undefined): string {
  if (!node) return ''
  const d = (node.data || {}) as Record<string, any>
  const type = String(node.type || '')
  /* 用户给**这一颗**起的名字。右键「重命名」/ 双击标题 / 克隆粘贴让位，写的都是这一格；（`useNodeOperations.onUpdateNodeTitle`）。它必须排在能力包标题之前 —— 否则"改了名而画布上；那颗还念类型名"，正是本仓数过的假控件那一族（2026-10-10 实测：这份解析里当时**没有** `data.title`；这一档，改名写进去没人读）；只认非空、且**不等于类型串**的那一份：导入的图里 `data.title` 常被上游写成类型名本身；（converter 那份兜底），让它优先就会把能力包的中文名压成 `kb-doc-list` 这种串 */
  const userTitle = String(d.title ?? '').trim()
  if (userTitle && userTitle !== type) return userTitle
  let cap: ReturnType<typeof getNodeCapability> | undefined
  try { cap = getNodeCapability(type) } catch (e) { logger.warn('node-content', '能力包查询异常，走定义兜底:', type, e) }
  /* 标题那一格必须是**能力包自己声明过的**：板子不吃它、图上却留着旧值 = 上一版名字的残值；拿它当标题会让"改了能力包的名字而用户屏幕上还是旧的"（2026-10-08 实测：文件列表那块板；节点上留着 9 月写进去的 `widgetValues.title:"知识库文档"`，排在能力包标题之前；于是板内那一行已经叫「文件列表」而 dock 页签与画布那颗还念旧名） */
  const declaresTitle = !!(cap?.canvas?.widgets && 'title' in (cap.canvas.widgets as Record<string, unknown>))
  const own = declaresTitle ? d.widgetValues?.title : undefined
  if (own != null && String(own).trim() !== '') return String(own)
  if (d.label != null && String(d.label).trim() !== '') return String(d.label)
  if (d.name != null && String(d.name).trim() !== '') return String(d.name)
  // 规范身份的预设外壳名（包内预设 label）：未手起名时画布/右栏/应用态共读这一份
  const h6Label = h6ShellAppearanceOf(type, d)?.label
  if (h6Label && String(h6Label).trim() !== '') return String(h6Label)
  try {
    const capTitle = (cap && (cap.canvas?.title || (cap as any).title)) || ''
    if (capTitle) return String(capTitle)
  } catch (e) { logger.warn('node-content', '读能力包标题异常，走定义兜底:', type, e) }
  try {
    const def = getNodeDef(type)
    const disp = def?.display_name || def?.name
    if (disp && String(disp) !== type) return String(disp)
  } catch (e) { logger.warn('node-content', '读节点定义显示名异常:', type, e) }
  return type || String(node.id || '')
}

/* 节点命名（2026-12-28 用户按 Houdini 纠偏）：灰原名恒为英文 type ID（绝对名），主名=本地默认名或自定义名 */
export function nodeAbsoluteName(node: NodeContentNode | null | undefined): string {
  if (!node) return ''
  const d = (node.data || {}) as Record<string, any>
  const t = String(node.type ?? d.nodeType ?? d.h6Canonical ?? '').trim()
  return t || String((node as { id?: unknown }).id ?? '')
}

export function englishNodeNameOf(type: unknown): string {
  let t = String(type ?? '').trim()
  if (!t) return ''
  if (t.startsWith('canonical::')) t = t.slice('canonical::'.length).replace(/::\d+$/, '')
  else if (t.startsWith('core.')) t = t.slice('core.'.length)
  else if (t.includes('/')) t = t.slice(t.lastIndexOf('/') + 1)
  else if (t.includes('::')) t = t.slice(t.lastIndexOf('::') + 2)
  else if (t.includes('.')) { const seg = t.split('.'); t = seg.length >= 3 ? seg.slice(1).join(' ') : seg[seg.length - 1] }
  t = t.replace(/[.\-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  const words = t.split(' ').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ')
  return words || String(type ?? '')
}

export function zhDefaultNodeName(node: NodeContentNode | null | undefined): string {
  if (!node) return ''
  const d = (node.data || {}) as Record<string, any>
  const type = String(node.type || '')
  let cap: ReturnType<typeof getNodeCapability> | undefined
  try { cap = getNodeCapability(type) } catch { cap = undefined }
  const declaresTitle = !!(cap?.canvas?.widgets && 'title' in (cap.canvas.widgets as Record<string, unknown>))
  const own = declaresTitle ? d.widgetValues?.title : undefined
  if (own != null && String(own).trim() !== '') return String(own)
  if (d.label != null && String(d.label).trim() !== '') return String(d.label)
  if (d.name != null && String(d.name).trim() !== '') return String(d.name)
  const h6Label = h6ShellAppearanceOf(type, { ...d, title: undefined })?.label
  if (h6Label && String(h6Label).trim() !== '') return String(h6Label)
  try {
    const capTitle = (cap && (cap.canvas?.title || (cap as any).title)) || ''
    if (capTitle) return String(capTitle)
  } catch { /* ignore */ }
  try {
    const def = getNodeDef(type)
    const disp = def?.display_name || def?.name
    if (disp && String(disp) !== type) return String(disp)
  } catch { /* ignore */ }
  return type || String(node.id || '')
}

export function nodeDefaultName(node: NodeContentNode | null | undefined): string {
  if (!node) return ''
  const type = String(node.type || '')
  return getLocale().startsWith('en') ? englishNodeNameOf(type) : zhDefaultNodeName(node)
}

function isAutoVariantTitle(title: string, base: string): boolean {
  if (!title || !base) return false
  if (title === base) return true
  if (!title.startsWith(base + ' ')) return false
  return /^\d+$/.test(title.slice(base.length + 1).trim())
}

export function nodeIsManuallyRenamed(node: NodeContentNode | null | undefined): boolean {
  const d = (node?.data || {}) as Record<string, any>
  const title = String(d.title ?? '').trim()
  if (!title) return false
  if (d.renamed === true) return true
  if (d.renamed === false) return false
  const type = String(node?.type || '')
  const bases = [zhDefaultNodeName(node), englishNodeNameOf(type), nodeAbsoluteName(node)]
  return !bases.some((b) => !!b && isAutoVariantTitle(title, b))
}

export function nodeDisplayNames(node: NodeContentNode | null | undefined): { title: string; original: string } {
  if (!node) return { title: '', original: '' }
  const original = nodeAbsoluteName(node)
  const rawTitle = String((node.data as Record<string, any> | undefined)?.title ?? '').trim()
  const base = nodeDefaultName(node) || original
  if (nodeIsManuallyRenamed(node)) return { title: rawTitle || base, original }
  if (!rawTitle) return { title: base, original }
  if (isAutoVariantTitle(rawTitle, base)) return { title: rawTitle, original }
  const zhBase = zhDefaultNodeName(node)
  if (zhBase && isAutoVariantTitle(rawTitle, zhBase)) return { title: base + rawTitle.slice(zhBase.length), original }
  const absBase = nodeAbsoluteName(node)
  if (absBase && isAutoVariantTitle(rawTitle, absBase)) return { title: base + rawTitle.slice(absBase.length), original }
  const enBase = englishNodeNameOf(String(node.type || ''))
  if (enBase && isAutoVariantTitle(rawTitle, enBase)) return { title: base + rawTitle.slice(enBase.length), original }
  return { title: base, original }
}

/* 「这一颗的名字住在参数里」—— 与上面 `resolveNodeTitle` 那条链**同一组事实**：没有用户起的 `data.title`、而能力包声明了 `title` 控件、且那一格此刻有值 ⇒ 屏上念的是参数；谁在用这个判断：`graph-identity.ts` 给全图折唯一名时要跳过这些 —— 往它们身上写 `data.title`；等于把名字从参数手里抢走，从此"改了参数里那个标题而画布不跟着改"（参数是用户改的；标签也是用户改的，但两者不是同一格）。跳过的那些仍然占名，别的节点不会去撞它们 */
export function nameComesFromParam(node: NodeContentNode | null | undefined): boolean {
  if (!node) return false
  // 值那一半边（有没有真的写着东西）与离线脚本共用一条判据（lib/node-identity.ts）——；两边各写一遍"标题住在参数里"，迟早一侧认一侧不认，同一颗节点在盘上与屏上得到两种名字
  if (!nameFromParamValue(node as never)) return false
  const d = (node.data || {}) as Record<string, any>
  const type = String(node.type || '')
  const userTitle = String(d.title ?? '').trim()
  if (userTitle && userTitle !== type) return false
  let cap: ReturnType<typeof getNodeCapability> | undefined
  try { cap = getNodeCapability(type) } catch { return false }
  const declaresTitle = !!(cap?.canvas?.widgets && 'title' in (cap.canvas.widgets as Record<string, unknown>))
  return declaresTitle
}

/** HDA 外壳形状：有包外观预设读预设（非法形状回落 tilted），否则退回节点存量 shape */
export function resolveHdaShellView(cap: BoardCapability | null | undefined, data: unknown): string {
  const type = String(cap?.type || '')
  const view = type ? h6ShellAppearanceOf(type, data) : null
  if (view?.shape) return view.shape
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>).shape : undefined
  return typeof raw === 'string' && raw ? raw : ''
}

/** 应用态 HDA 外壳视图：声明了子图与外观预设的复合节点只画外壳（不画 Board / JSON 兜底 / 顶部原始参数行） */
function hdaShellOf(node: NodeContentNode): { shape: string; label: string; presetId: string } | null {
  const type = String(node?.type || '')
  if (!type) return null
  let cap: BoardCapability | null = null
  try { cap = getNodeCapability(type) } catch { return null }
  if (!cap || !cap.canvas || !(cap.canvas as { subgraph?: unknown }).subgraph) return null
  const d = (node.data || {}) as Record<string, any>
  const view = h6ShellAppearanceOf(type, d)
  if (!view) return null
  return {
    shape: resolveHdaShellView(cap, d) || view.shape,
    label: view.label || resolveNodeTitle(node),
    presetId: view.presetId,
  }
}

/* 节点图标 key（两态唯一口径, 2026-10-26 编辑 Dock 补）—— 与画布节点头 createTypeIcon；同一条链：能力包 canvas.icon（进 def.icon）优先 → 显示名显式映射 → 关键词推断；消费方拿 key 去 TYPE_ICON_GLYPHS 取字形（StashDock 底部 Dock 瓷砖） */
export function resolveNodeIcon(type: string, title: string): string {
  // 判据本体在 node-icon-key.ts（一片叶子，界面层与引擎层共读）。这里只补两份宿主才知道的；输入：注册表/能力包那一份 def.icon，以及「这一颗是不是蓝图壳」；⚠ 从前这里最后按 `title || type` 推断 —— 显示名是用户随便起的，改名就该换身份图标
  let defIcon: string | null = null
  try { defIcon = (getNodeDef(String(type || '')) as any)?.icon || null } catch (e) {
    logger.warn('node-content', '读节点定义图标异常，走名字推断:', type, e)
  }
  let blueprint = false
  try { blueprint = !!_host.isBlueprintType?.(String(type || '')) } catch { blueprint = false }
  return nodeIconKey({ type, title, defIcon, blueprint })
}

/* 节点底色（两态唯一口径）：用户给这一颗上的色 `data.color` → 节点定义 / 能力包的类型色；→ `fallback`；从前这条链只写在 `renderWidgetFields` 内部那一行（`d.color || cap.canvas.color || '#2D9089'`）；应用态页签想用就只能再抄一遍 —— 抄第二遍就是第二个真相源，用户点的；「配色跟节点模式不一样」正是两处各抄一次的后果；⚠ `fallback` 默认**空串**而不是某个色：芯片那一族要的是"查不到就别上色"；让它走 CSS 那条中性兜底（`--an-chip-bg → --np-color → --node-color → --an-muted`）；而配置表单从前是靠那一句 `|| '#2D9089'` 兜底的，改它等于改配置表单的观感 ⇒；调用点显式把同一个值传回去，**行为一字未改**，只是出处收成了一处 */
export function resolveNodeColor(node: NodeContentNode | null | undefined, fallback = ''): string {
  const d = (node?.data || {}) as Record<string, any>
  if (d.color) return String(d.color)
  const type = String(node?.type || '')
  if (type) {
    try {
      const color = (getNodeDef(type) as any)?.color
      if (color) return String(color)
    } catch { /* 查不到定义就走兜底，不拿猜的色覆盖中性档 */ }
  }
  return fallback
}

/** 节点 → Board 载荷（两态唯一口径） */
export function buildNodeBlock(node: NodeContentNode | null | undefined): NodeBlockPayload {
  const id = String(node?.id || '')
  const d = (node?.data || {}) as Record<string, any>
  // 兜底合并 capability.data.defaults (与 page-renderer.mergeWidgetDefaults；同语义) —— 历史/种子节点 widgetValues={} 时配置型板块 (如右栏开关) 永远空渲染
  let defaults: Record<string, any> = {}
  try {
    const cap = getNodeCapability(String(node?.type || ''))
    defaults = (cap && cap.data && cap.data.defaults) || {}
  } catch (e) { logger.warn('node-content', '读能力包默认值异常，保持空默认:', e) }
  return {
    id,
    nodeId: id,
    blockType: nodeBlockType(node),
    nodeType: String(node?.type || ''),
    title: resolveNodeTitle(node),
    widgetValues: { ...defaults, ...(d.widgetValues || {}) },
  }
}

// ─── 依赖倒置: 由 node-registry 注入（避免 node-content → node-registry 的环） ──
interface NodeContentHost {
  /** 节点定义查询（node-registry.getNodeDef） */
  getNodeDef?: (type: string) => any
  /** 画布同款 widget 渲染器（node-registry.createWidget）——配置表单与画布逐控件一致 */
  createWidget?: (inp: any, widgetValues: any, nodeId: string, isWidgetConnected: (n: string, w: string) => boolean, nodeColor: string, locked?: boolean, takeover?: any) => VNode | null
  /* widget 是否已连线 —— 2026-10-26 订正：应用态与画布**同一张图**，连线是同一份真相；旧口径「应用态不接线⇒恒 false」写下的那天起，配置表单里连了线的参数就一直是可编的；（改了也不算数，提交层连线优先＝ 界面在说谎）。实现由 node-registry 注入（countPortEdges）；无宿主/无活动 pinia 时退成 false（不假装接管），不报错 */
  isWidgetConnected?: (nodeId: string, widgetName: string) => boolean
  /* ：这一格是不是被子图外壳的参数接管了（外部正在往壳端口供值）；判据不在本文件算 —— 只递读法，避免属性栏与画布两处各判一遍 */
  takeoverOf?: (nodeId: string, widgetName: string) => { portId: string; label: string; driven: boolean } | null
  /* 这一颗是不是蓝图壳（判据在 node-registry 那一侧，本文件只递读法）；图标解析要它：蓝图壳的字形键只在 node-icon-key.ts 定义一处；画布瓦片靠宿主递 iconOverride、其余几处靠这一格判定 —— 两边指向同一枚立方体 */
  isBlueprintType?: (type: string) => boolean
  /** 节点各输入口当前值（由宿主按当前边表 + 上游输出推出，口径同执行引擎 collectInputs） */
  inputsOf?: (nodeId: string) => Record<string, unknown>
  /** M4-b：该资产可用的变体列表（按资产类型查默认变体表，无变体返回空数组） */
  variantsOf?: (node: NodeContentNode) => AssetVariant[]
  /** M4-b：套用某个变体到节点（一次写入 widgetValues/variantId/assetVersion 并广播 rev） */
  applyVariant?: (node: NodeContentNode, variantId: string) => void
}
const _host: NodeContentHost = {}

/** node-registry 在自己的模块初始化时注入能力（单向依赖倒置） */
export function setNodeContentHost(host: NodeContentHost): void {
  Object.assign(_host, host)
}

// 子图外壳要把「接管出来的参数」渲染成与内部**同一个控件**（下拉还是那份选项）；判据不另立一份：就是这条表单本来用的那个 def 读法（host 注入的定义表优先、能力包兜底）；经 widget-spec 这片叶子注出去 —— 外壳直接 import 本文件会接成循环（实测半夜崩在；markRaw / setNodeContentHost 上，见 widget-spec 头注）
setWidgetSpecReader((type: string, widgetKey: string) => {
  const def = getNodeDef(type)
  const w = def?.input?.required?.[widgetKey] || def?.input?.optional?.[widgetKey]
  return Array.isArray(w) ? (w as [unknown, Record<string, unknown>?]) : null
})

/** 节点定义查询（注入前返回 null, 配置表单退化为"当前取值"只读视图） */
function getNodeDef(type: string): any {
  if (!type) return null
  try {
    const fromHost = _host.getNodeDef ? _host.getNodeDef(type) : null
    if (fromHost) return fromHost
  } catch (e) { logger.warn('node-content', '宿主 getNodeDef 异常:', type, e) }
  // 能力包节点无需定义表: 直接由能力包推导 (与 node-registry.mergeNodeCapabilities 同源同果)
  try {
    const cap = getNodeCapability(type)
    if (cap) return capabilityToNodeDef(type, cap)
  } catch (e) { logger.warn('node-content', '能力包推导节点定义异常:', type, e) }
  return null
}

// ─── 配置表单: 无 Board 节点的内容（与画布同 widget 渲染器） ────────────────
/** 从节点定义构造画布同构的 widget 输入表 ([name, [widgetType, meta]]) */
function widgetInputsOf(def: any): Array<{ name: string; widget: any; required: boolean }> {
  if (!def || !def.input) return []
  const order = def.input_order || { required: [], optional: [] }
  const req = def.input?.required || {}
  const opt = def.input?.optional || {}
  const out: Array<{ name: string; widget: any; required: boolean }> = []
  for (const name of (order.required || [])) {
    if (req[name]) out.push({ name, widget: req[name], required: true })
  }
  for (const name of (order.optional || [])) {
    if (opt[name]) out.push({ name, widget: opt[name], required: false })
  }
  return out
}

/* 节点定义 → 可编辑控件行（画布同款 widget 渲染器，唯一实现）；配置表单（无 Board 节点）与「参数区」（自动化包 Board 上方）共用，保证两处逐控件一致；返回空数组 = 无可渲染控件（调用方各自兜底） */
function renderWidgetFields(node: NodeContentNode): VNode[] {
  const d = (node.data || {}) as Record<string, any>
  const widgetValues = d.widgetValues || {}
  const nodeId = String(node.id || '')
  const def = getNodeDef(String(node.type || ''))
  const nodeColor = resolveNodeColor(node, '#2D9089')
  const inputs = widgetInputsOf(def)
  // 统一接管（用户令「连上了就是已接线，所有节点统一」）：配置表单的连线判据走；宿主注入的真实现（node-registry 注入 countPortEdges 读共享边表），不再硬编码「没连」
  const connOf = (name: string): boolean => {
    try {
      return !!_host.isWidgetConnected?.(nodeId, name)
    } catch {
      return false // 无活动 pinia（单测/进程内直跑）⇒ 视作未连线，不假装接管
    }
  }
  const rows: VNode[] = []
  const seenGroups = new Set<string>()
  const variants = _host.variantsOf ? _host.variantsOf(node) : []
  if (variants.length) {
    const current = variantOfNode(node)
    rows.push(h('div', { class: 'node-content__field', key: '__asset_variant' }, [
      h('label', { class: 'node-content__label', title: '资产变体（Houdini 式参数预设）' }, '变体模板'),
      h('div', { class: 'node-content__control' }, [
        h('select', {
          class: 'node-content__variant',
          value: current,
          'data-variant': current,
          onChange: (e: Event) => {
            const id = String((e.target as HTMLSelectElement)?.value || '')
            if (id && id !== current) _host.applyVariant?.(node, id)
          },
        }, [
          h('option', { value: '' }, '自定义'),
          ...variants.map((v) => h('option', { value: v.id, key: v.id }, v.name)),
        ]),
      ]),
    ]))
  }
  for (const inp of inputs) {
    const w = inp.widget
    if (!Array.isArray(w) || w.length < 1) continue
    const meta = w[1] || {}
    if (meta.widget_type === 'none') continue // 纯端口, 不渲染控件
    if (w[0] === 'COMFY_AUTOGROW_V3') continue
    // M2-c：Houdini group 参数分组 —— 每个分组名第一次出现时插一条分组头（不重复、不改既有行结构）
    const group = typeof meta.group === 'string' && meta.group ? meta.group : ''
    if (group && !seenGroups.has(group)) {
      seenGroups.add(group)
      rows.push(h('div', { class: 'node-content__group', key: `${group}__group` }, group))
    }
    const takeover = _host.takeoverOf ? _host.takeoverOf(nodeId, inp.name) : null
    const connected = connOf(inp.name)
    const ctrl = _host.createWidget
      ? _host.createWidget(inp, widgetValues, nodeId, connOf, nodeColor, false, takeover)
      : null
    if (!ctrl) continue
    // 给人看的那一格：控件元数据可以自带 `label`（中文名）。没有才回落键名 ——；键名是给机器与代码用的（`vault_dir` / `include_root_files`），摆到人眼前既看不懂；又被容器截成「include_roo…」。`title` 里两样都留：显示名 + 键名，报障时说得清是哪个
    const shown = String((meta as { label?: unknown }).label || inp.name)
    const hint = connected ? '已接线：值由上游供给，这里填的不算' : `${shown}（${inp.name}）${inp.required ? '（必填）' : ''}`
    // data-link-target：这一行也是总线落点之一（浮窗里调参数与属性栏同一套判据、同一个键构造器）；不盖章的话浮窗就只有"起点"没有"落点"，那是半件功能
    const hid = portHandleId(inp.name, String((inp as any).type || 'STRING'))
    // 数值步进器内嵌标题（2026-12-09 用户令，样式参照 ComfyUI n_jobs 胶囊）：label 已画进控件左端，
    // 外部标签行不再渲染 —— 省一行高度；「已接线」徽标跟着挪到行尾，不丢接线状态
    const isNumberRow = ['int', 'float', 'number', 'slider'].includes(String((meta as { widget_type?: unknown }).widget_type ?? w[0]).toLowerCase())
    rows.push(h('div', {
      class: ['node-content__field', { 'node-content__field--takenover': !!takeover, 'node-content__field--wired': connected, 'node-content__field--inline-label': isNumberRow }],
      key: inp.name,
      title: isNumberRow ? `${shown}（${inp.name}）${inp.required ? '（必填）' : ''}` : undefined,
      'data-link-target': linkKey(node.id, hid),
      'data-port': inp.name,
    }, [
      isNumberRow ? null : h('label', { class: 'node-content__label', title: hint }, [
        shown,
        // 与三个复刻/媒体板同一枚徽标（同一句口径：连上了就是「已接线」）
        connected ? h('span', { class: 'node-content__wired' }, '已接线') : null,
      ]),
      h('div', { class: 'node-content__control' }, [ctrl]),
      isNumberRow && connected ? h('span', { class: 'node-content__wired' }, '已接线') : null,
      // 灰掉控件只是「不能填」，说得出为什么不能填才是真话（与画布那一行同一句话的两种落点）
      takeover ? h('span', { class: 'node-content__takeover' }, takeover.driven
        ? `被外壳参数「${takeover.label}」接管 · 这里填了不算`
        : `已暴露为外壳参数「${takeover.label}」· 还没接线，用这里的值`) : null,
    ]))
  }
  return rows
}

/** 参数编辑器 VNode：定义 → HoudiniParm[] →（包声明 → 类型级 HDA 定义 → 实例覆盖）→ 唯一渲染器。
 *  感叹号节点页 / 应用模式面板与右栏参数页吃同一棵树、同一份合并口径；未注册渲染器返回 null 走旧兜底。 */
function parmEditorOf(node: NodeContentNode): VNode | null {
  if (!HoudiniParamEditor) return null
  const id = String(node.id || '')
  const d = (node.data || {}) as Record<string, any>
  const values = (d.widgetValues || {}) as Record<string, unknown>
  const type = String(node.type || '')
  const rawDef = getNodeDef(type)
  const presetIface = h6ShellAppearanceOf(type, d)?.parmInterface
  const def = presetIface ? { ...(rawDef || {}), parmInterface: presetIface } : rawDef
  const variants = _host.variantsOf ? _host.variantsOf(node) : []
  const parms = applyParmInterface(
    houdiniParmsOfNodeDef(def, {
      values,
      isWired: (k) => { try { return !!_host.isWidgetConnected?.(id, k) } catch { return false } },
      takeoverOf: (k) => { try { return _host.takeoverOf?.(id, k) || null } catch { return null } },
      spareParams: d.spareParams,
      variants,
      variantCurrent: variantOfNode(node),
    }),
    mergeParmInterfacesByScope(def?.parmInterface, hdaTypeParmInterface(type), d.parmInterface),
  )
  if (!parms.length) return null
  return h(HoudiniParamEditor, {
    parms,
    values,
    onSet: (key: string, val: unknown) => {
      if (key === '__variant__') {
        if (val) _host.applyVariant?.(node, String(val))
        return
      }
      const data = (node.data ||= {}) as Record<string, any>
      const wv = (data.widgetValues ||= {}) as Record<string, unknown>
      wv[key] = val
      bumpNodeDataRev(id)
      nodeDataRev.value++
    },
  })
}

function renderConfigForm(node: NodeContentNode): VNode {
  const editor = parmEditorOf(node)
  let rows: VNode[]
  if (editor) {
    rows = [editor]
  } else {
    const d = (node.data || {}) as Record<string, any>
    rows = renderWidgetFields(node)
    const widgetValues = d.widgetValues || {}
    // 注入不可用时的兜底: 至少把当前取值显示出来（"配置不丢失"）
    if (!rows.length) {
      const keys = Object.keys(widgetValues)
      if (keys.length) {
        for (const k of keys) {
          rows.push(h('div', { class: 'node-content__field', key: k }, [
            h('label', { class: 'node-content__label' }, k),
            h('div', { class: 'node-content__control' }, [h('span', { class: 'node-content__value' }, String(widgetValues[k] ?? ''))]),
          ]))
        }
      } else {
        rows.push(h('div', { class: 'node-content__empty' }, '该节点暂无界面配置项'))
      }
    }
  }
  return h('div', { class: 'node-content node-content--config' }, [
    h('div', { class: 'node-content__config-head' }, [
      resolveNodeTitle(node),
      // 详细说明取契约字段（node.json help / 目录兜底），与画布标题栏同一份文案、同一个件
      h(HelpTip, { text: nodeHelpOf(String(node?.type || ''), getNodeDef(String(node?.type || ''))) }),
    ]),
    h('div', { class: 'node-content__config-body' }, rows),
  ])
}

function inputsForNode(nodeId: string): Record<string, unknown> {
  if (!nodeId) return {}
  try {
    if (_host.inputsOf) return _host.inputsOf(nodeId) || {}
  } catch (e) { logger.warn('node-content', '读输入口值异常，退回空对象:', e) }
  return {}
}

// ─── 统一内容组件 ──────────────────────────────────────────────────────────
/* 节点内容组件 —— 节点态与应用态**共用同一个组件**；渲染规则只取决于节点自身（同一份数据 → 两态结果必然一致）:；有 usage.block → Board 组件（异步解板, 就绪前渲染占位）；无 usage.block → 配置表单（picture: 画布同款 widget） */
export const NodeContent = defineComponent({
  name: 'NodeContent',
  props: {
    node: { type: Object as PropType<NodeContentNode | null>, default: null },
    isRunning: { type: Boolean, default: false },
    preview: { type: Boolean, default: false },
  },
  emits: ['node-event', 'stop'],
  setup(props, { emit }) {
    const tick = ref(0)
    let resolveStarted = false

    // ── 三面板实时同步·写回网（2026-11-29 用户令）─────────────────────────────；板块组件拿到的是 buildNodeBlock 合成的**副本**（{...defaults, ...widgetValues}）；规矩的板（common/llm-call 的 write()）双写真相源；野的板只 Object.assign 副本 ——；副本永远到不了 node.data，浮窗/属性栏/应用面板就停在旧值（用户实测「勾了这边；那边还是没勾」）。这里深监听副本，把任何就地改动**统一落回真相源并广播 rev**；三处面板同帧跟上。收敛性：写回后 bump → 本 computed 重算出含该值的新副本 →；watch 再触发但 diff 为空 → 不再 bump，无回环
    const blockPayload = computed<NodeBlockPayload | null>(() => {
      // 订阅本节点修订号：真相源被任一面板写入（bump）后这里必须重算；否则 computed 缓存在旧副本上（node.data 非深响应，光靠它自己是感知不到的）
      void nodeDataRevMap.get(String(props.node?.id || ''))
      const payload = props.node ? buildNodeBlock(props.node) : null
      // 板拿到的是合成副本；普通对象就地改属性 Vue 深监听追不到（真机代码节点 textarea 改码不落 node.data.widgetValues 的根因）。
      // 只把 widgetValues 包成响应式代理：板内任何就地写都能被下面的写回网捕获，板余字段保持轻。
      if (payload) payload.widgetValues = reactive(payload.widgetValues)
      return payload
    })
    watch(
      () => blockPayload.value?.widgetValues,
      (wv) => {
        const node = props.node
        if (!node || !wv) return
        const nodeId = String(node.id || '')
        if (!node.data) node.data = {}
        const truth = (node.data.widgetValues ||= {}) as Record<string, unknown>
        let dirty = false
        for (const [k, v] of Object.entries(wv)) {
          if (truth[k] !== v) { truth[k] = v; dirty = true }
        }
        if (dirty) { bumpNodeDataRev(nodeId); nodeDataRev.value++ }
      },
      { deep: true },
    )

    const blockType = computed(() => nodeBlockType(props.node))
    const boardComp = computed<any>(() => {
      void tick.value // 解板完成后重算
      if (!blockType.value) return null
      const c = getBoardRendererForNode(props.node, blockType.value)
      return c && !c.__isFallback ? c : null
    })

    /** 幂等触发异步解板; 完成 → bump tick 触发重渲染 */
    function ensureRenderer() {
      const bt = blockType.value
      if (!bt || boardComp.value || resolveStarted) return
      resolveStarted = true
      resolveBoardRenderers()
        .then(() => { tick.value++ })
        .catch((e: unknown) => logger.warn('NodeContent', 'Board 渲染器解析失败:', e))
    }
    watch(blockType, () => { resolveStarted = false; ensureRenderer() }, { immediate: true })

    function onNodeEvent(p: unknown) {
      // 与画布 app-form 壳一致: 经 window 事件桥上抛给 App 统一执行
      if (typeof window !== 'undefined') {
        try { window.dispatchEvent(new CustomEvent('alpha-node-event', { detail: { ...(p as object) } })) } catch (e) { logger.warn('NodeContent', 'alpha-node-event 派发失败:', e) }
      }
      emit('node-event', p)
    }

    /* ui-62: 「停止」此前是一条**断链** —— Board 里 `emit('stop')`，而本组件的 emits；没声明 stop、也没往下传 onStop，于是运行中点停止什么也不会发生（用户报；「一旦发送，点击停止无效」）。按 node-event 同一座桥补上：window 事件给 App 的；stopRun()，同时保留 emit 供宿组件自用 */
    function onBoardStop() {
      if (typeof window !== 'undefined') {
        try { window.dispatchEvent(new CustomEvent('alpha-node-stop')) } catch (e) { logger.warn('NodeContent', 'alpha-node-stop 派发失败:', e) }
      }
      emit('stop')
    }

    /* ②：这颗节点的哪几格现在由**外壳的连线**供值；为什么板块这一侧还要单独问一遍：被接管的格子在**画布那一行**与**属性栏的配置表单**里；早就灰了（createWidget 里那一条 `locked || takenOver || isWidgetConnected`），而带；usage.block 的节点走的是各包自己画的板块 —— 那一条判据从来没递到那里去（未做③；记的就是这一格）。于是「提示词被外面连上了，而提示词板块里还能打字」：填进去的值；运行时会被连线盖掉，界面一个字都没说（§1.6 的「标了不生效」的反面 —— 这里是不但没生效；还让人以为自己改了）；判据不另立：走 host.takeoverOf（内部就是 subgraph-interface 的 widgetTakeover）；问的键是契约里的 input 名 —— 提升关系本来就记在那个键上 */
    function drivenByShell(node: NodeContentNode): string[] {
      const def = getNodeDef(String(node?.type || ''))
      const out: string[] = []
      for (const inp of widgetInputsOf(def)) {
        const t = _host.takeoverOf ? _host.takeoverOf(String(node.id || ''), inp.name) : null
        if (t && t.driven) out.push(t.label || inp.name)
      }
      return out
    }

    /** 有格子被外壳供值才出现这一条（没有也摆一行说明 = 用噪音冒充信息） */
    function shellDrivenBar(node: NodeContentNode): VNode | null {
      const names = drivenByShell(node)
      if (!names.length) return null
      return h('div', { class: 'node-content__shell-driven' },
        `这一颗有 ${names.length} 格由外壳的连线供值：${names.join('、')} —— 在下面的板块里改了不算，要改回去先断开那根线`)
    }

    return () => {
      // 修订号（nodeDataRevMap，按键粒度追踪）—— 全局 ref 会让任何一颗节点的写入触发；全部 NodeContent 重渲染（节点多时卡的主放大器之一）。全局 ref 仍是面板级消费方在用
      void nodeDataRevMap.get(String(props.node?.id || ''))
      const node = props.node
      if (!node) return h('div', { class: 'node-content__placeholder' }, '节点不存在')
      const hda = hdaShellOf(node)
      const shellAttrs = hda ? { 'data-hda-shell': hda.shape, 'data-hda-preset': hda.presetId } : {}
      const bt = blockType.value
      const comp = boardComp.value
      // 结果区：Board 就绪用它，否则占位并触发解板（异步就绪后 watch 重算）
      const resultArea = comp
        ? h(comp, {
          // ⚠ 必须递 blockPayload.value（被写回网监听的那一份）；不能现场再 buildNodeBlock —— 那样板改的就是没人看的副本
          block: blockPayload.value,
          node,
          isRunning: props.isRunning,
          outputs: outputsOf(String(props.node?.id || '')),
          inputs: inputsForNode(String(props.node?.id || '')),
          onNodeEvent,
          onStop: onBoardStop,
          // R13（contract-5）：板块内的参数控件统一走壳工厂 —— 给所有板块（含 v1）递 controls
          controls: shellControls,
        })
        : h('div', { class: 'node-content__placeholder' }, '应用形态加载中…')
      if (bt && (!hda || comp)) {
        if (!comp) ensureRenderer()
        // 参数板节点（自动化族）：参数声明在 canvas.widgets、结果委托只读 Board —— 旧 compose；形态能改参数，切 app 形态后参数区蒸发（用户「可操作的都是空的」）。此处补回可编辑；参数区（画布同款渲染器、值同源 widgetValues），置于结果区之上；参数总是先出，不等解板
        if (isParamBoardNode(node) || isConvergedOrdinaryNode(node, getNodeCapability(String(node.type || '')))) {
          // 参数区走与属性栏同一个参数编辑器（同一棵 HoudiniParm 树 + 同一份 data.parmInterface 覆盖）；
          // 未注册渲染器时退回旧控件行（不假装接管）。参数总是先出，不等解板。
          const editor = parmEditorOf(node)
          const fields = editor ? [editor] : renderWidgetFields(node)
          /* DIY 1:1 板（h6BoardSource=legacy）：应用态整块交给包自带原版板，壳的参数折叠区不占版面
             （参数仍在画布节点属性栏可改）。标记给 DockNodePanel 的 CSS 收口，壳不认业务节点类型。 */
          const legacyCls = (node.data as any)?.h6BoardSource === 'legacy' ? ' node-content--legacy-source' : ''
          if (fields.length) {
            return h('div', { class: 'node-content node-content--board node-content--with-params' + legacyCls, ...shellAttrs }, [
              h('div', { class: 'node-content__params' }, [
                h('div', { class: 'node-content__params-head' }, '参数'),
                h('div', { class: 'node-content__params-body' }, fields),
              ]),
              h('div', { class: 'node-content__result' }, [resultArea]),
            ])
          }
        }
        const legacyCls = (node.data as any)?.h6BoardSource === 'legacy' ? ' node-content--legacy-source' : ''
        return h('div', { class: 'node-content node-content--board' + legacyCls, ...shellAttrs }, [
          // 板块自己没接这条判据时，至少这一屏要说得出「哪几格现在不由这里定」——；灰不灰是各板块要不要接入的事，说真话不是
          shellDrivenBar(node),
          resultArea,
        ])
      }
      if (hda) {
        if (props.preview && bt && !comp) ensureRenderer()
        return h('div', { class: 'node-content node-content--hda' }, [
          props.preview && comp ? resultArea : h('div', { class: 'an-hda-shell', 'data-hda-shell': hda.shape, 'data-hda-preset': hda.presetId }, [
            h('div', { class: 'an-hda-shell__title' }, hda.label),
          ]),
        ])
      }
      if (bt) return (ensureRenderer(), h('div', { class: 'node-content__placeholder' }, '应用形态加载中…'))
      return renderConfigForm(node)
    }
  },
})

// ─── 节点页面壳：NodePagePanel（2026-11-29 用户令「一个东西不许做三遍」）───────────
/* 节点页 = 标题头（显示名 + 总线排）+ 正文（上面的 NodeContent）；三处引用同一件：① 感叹号浮窗（CanvasPanel alpha-node-page）；② 应用模式面板（DockNodePanel，embedded 档）；③ 属性栏「参数」页（嵌 NodeContent，同一渲染器）；总线排的门：connectPort 等写口不给就整块不摆（PortBusPanel 自己的判据）——；应用态调用方不传，壳里就不长这排（2026-11-03 用户令「应用模式不要总线排」）；页眉口径与画布瓦片同源（resolveNodeTitle）：改一处，三个面板的页眉一起变 */
interface PortPageConnection { source?: string; sourceHandle?: string; target?: string; targetHandle?: string }

export interface NodePageNode extends NodeContentNode {
  id: string
  type?: string
  data?: Record<string, any> | null
  [k: string]: any
}

/** 节点报错统一视图（应用面板与节点页共用）：真正挂载 DOM，响应式刷新。 */
export const NodeErrorView = defineComponent({
  name: 'NodeErrorView',
  props: {
    data: { type: Object as PropType<NodeErrorData>, required: true },
  },
  setup(props) {
    const host = ref<HTMLElement | null>(null)
    const paint = () => {
      const el = host.value
      if (!el) return
      el.replaceChildren(buildNodeErrorElement(props.data))
    }
    onMounted(paint)
    watch(() => props.data, paint, { flush: 'post' })
    return () => h('div', { class: 'alpha-node-page__error', ref: host })
  },
})

export const NodePagePanel = defineComponent({
  name: 'NodePagePanel',
  props: {
    /** 页对应的节点（真身，不拷贝 —— 三面板同一份数据靠它） */
    node: { type: Object as PropType<NodePageNode | null>, default: null },
    /** 节点定义表（页眉类型兜底 + 总线排的 def prop） */
    nodeDefs: { type: Object as PropType<Record<string, any>>, default: () => ({}) },
    /** 总线排要的三份图数据（不给 connectPort 时 PortBusPanel 自己整块不摆） */
    nodes: { type: Array as PropType<any[]>, default: () => [] },
    edges: { type: Array as PropType<any[]>, default: () => [] },
    /** 总线排三条口子（起线/能不能起/断开）。不传 = 不摆总线排（应用态语义） */
    connectPort: { type: Function as PropType<(params: PortPageConnection) => void>, default: undefined },
    canConnectPort: { type: Function as PropType<(params: PortPageConnection) => boolean>, default: undefined },
    canConnectPortSilent: { type: Function as PropType<(params: PortPageConnection) => boolean>, default: undefined },
    disconnectPort: { type: Function as PropType<(nodeId: string, handleId: string, opts?: { bundle?: boolean }) => void>, default: undefined },
    /** 嵌入档（DockNodePanel 应用面板）：去掉浮窗专用定位/阴影/边框，铺满宿主容器 */
    embedded: { type: Boolean, default: false },
    /** 点红三角时从事件桥带过来的报错视图数据；没有则按共享运行态现算 */
    errorInfo: { type: Object as PropType<NodeErrorData | null>, default: null },
  },
  setup(props) {
    /** 页眉显示名：与画布瓦片同一条 resolveNodeTitle 口径，不另立第二份取名链 */
    const title = computed(() => resolveNodeTitle(props.node as any) || '节点')
    /** 未注册/未加载的节点类型（与画布 nodeTypes 缺组件同一判据：定义表查不到）=> 应用模式也必须有报错 */
    const missingType = computed(() => {
      const type = String(props.node?.type || '')
      if (!type || type === '__unknown__') return false
      if (_host.isBlueprintType?.(type)) return false
      if (!_host.getNodeDef) return false // 无宿主（单测/离屏）无从判定，不误伤
      try { return !getNodeDef(type) } catch { return false }
    })
    /** 报错详情进应用面板（2026-12-24 用户裁定：撤掉浮窗，不再出现白板） */
    const errorInfo = computed<NodeErrorData | null>(() =>
      props.errorInfo || nodeErrorDataOfNode(props.node as any, title.value, missingType.value))

    return () => {
      const node = props.node
      if (!node) return h('div', { class: 'node-content__placeholder' }, '节点不存在')
      const hasBus = !!(props.connectPort && props.canConnectPort)
      const info = errorInfo.value
      return h('div', {
        class: ['alpha-node-page', {
          'alpha-node-page--embedded': props.embedded,
          /* DIY 1:1 板（h6BoardSource=legacy）：面板满幅交给原版板，壳的 10px 页内衬让位（DockNodePanel / 浮窗同口径） */
          'alpha-node-page--legacy-source': (node.data as any)?.h6BoardSource === 'legacy',
        }],
        onClick: (e: MouseEvent) => e.stopPropagation(),
        // 右键断开不在这里做：那一手收在 PortBusPanel 的一只共用监听里；（凡是盖了落点章的行都归它，板块自己画的那些行也一起管到）；这里只挡浏览器自己的菜单，免得在页里点右键跳出系统菜单
        onContextmenu: (e: MouseEvent) => e.preventDefault(),
      }, [
        // 报错态整页直接是壳标准错误视图，不再叠一层页眉
        (props.embedded || info) ? null : h('div', { class: 'alpha-node-page__head' }, [
          h('span', { class: 'alpha-node-page__icon' }, [
            createTypeIcon(String(node.type || ''), resolveNodeIcon(String(node.type || ''), title.value) || null, 'alpha-node-page__icon-svg'),
          ]),
          h('span', { class: 'alpha-node-page__title' }, title.value),
          hasBus && PortBusPanel ? h(PortBusPanel, {
            class: 'alpha-node-page__bus',
            node,
            def: (props.nodeDefs || {})[String(node.type || '')] || null,
            nodes: props.nodes,
            nodeDefs: props.nodeDefs,
            edges: props.edges,
            connectPort: props.connectPort,
            canConnectPort: props.canConnectPort,
            canConnectPortSilent: props.canConnectPortSilent,
            disconnectPort: props.disconnectPort,
          }) : null,
        ]),
        h('div', { class: 'alpha-node-page__body' }, [
          info ? h(NodeErrorView, { data: info }) : h(NodeContent, { node, isRunning: false }),
        ]),
      ])
    }
  },
})
