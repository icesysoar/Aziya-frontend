<!--；RightPanel.vue — 统一右侧属性面板 (ui-15 三套合一)；三套右面板合并为一套容器/样式:；节点模式(CanvasPanel) / 编辑态板块(PageLayoutEditor) / 应用态面板节点(AppShellView)；共用同一 .right-side-panel + rsp-* token 容器、同一 header(标题+关闭)、；同一 tabs、同一 CapabilityPanel 字段渲染器(消除 RightSidePanel 重复实现)；数据契约 (prop):；- nodes: 节点数组 (含 selected 标记), 节点模式/编辑态通用；- nodeDefs: 节点定义表 { [type]: def } (object_info 结构)；- blocks: 板块/面板节点 block 数组 (编辑态/应用态可传入)；- panelMode: 'node' | 'board' | 'app' —— 决定 content 来源 (默认 'node')；- selectedBlockId: 外部选中 block id (board/app 模式, 供 RightPanel 定位 selectedBlock)；emits: update-node-title / update-widget / update-node-style / update-node-color；toggle-node-bypass / close；2026-10-01 (用户「属性栏外观跟节点内容显示一样」): 节点模式下, **界面类板块节点**在；「参数」页顶部嵌一块与画布节点**同一个** NodeContent (同组件/同数据/同标题口径) ——；节点显示什么界面, 属性栏就显示什么界面 (此前只有 标题/空状态提示 两三个字段, 与节点脱节)；不嵌的两族: ① 参数板节点 (isParamBoardNode: 节点自己就渲染「参数 + 结果板」, 再嵌一份=双表单；例 LLM 调用 —— 用户裁定它本来的样子是对的); ② 编排形态节点 (form:'compose' 画布渲染图元而非界面)；─── 2026-10-16 ComfyUI 化（用户拿两幅实拍图对比：「把我们的属性栏弄到跟 ComfyUI 一样的功能」；范围裁定 = 外壳级对齐**）───────────────────────────────────────────────────；参照物不是截图而是源码：本机 ComfyUI 0.36.0 前端包（comfyui_frontend_package）source map 里；的 rightSidePanel/* 原始 Vue 源。逐条对齐后落地的是**面板外壳**这一层:；① 标题旁 ✏ 铅笔钮（点击即改，保留双击改名与右键「重命名」点名同一条入口）；② tab 三档: 参数 / 信息 / 设置（设置从抬头动作位升级成真 tab，内容是真功能）；③ 参数页顶部**搜索框**（大小写不敏感子串，命中 label/key/当前值——判据与 CapabilityPanel；的 filter prop 同一处）；④ **可折叠分组**: 「节点内容」与「输入」各带一枚折叠钮，多分组时出「全部折叠/展开」；⑤ 「输入」分组头一枚 **↻ 重置全部参数**，每行一枚 **↺ 重置为默认值**（ComfyUI 的；resetAllParameters / resetToDefault 同款语义；默认值取自 cap.data.defaults 与；widget meta.default，不知道默认值的格不摆钮 = 不造假控件）；⑥ 设置页 = **节点颜色**（12 色板，与节点浮窗/拾色器/右键菜单共读 lib/node-groups.ts 的；DEFAULT_COLORS）+ **忽略此节点**（data.bypass，与画布浮窗同一写口）；⑦ 信息页补 **节点说明**（Markdown 子集，走 md-lite 的共享映射）与 **输入/输出**两张简表；⑧ 拆两处假话/假控件: 抬头「设置」动作位那张**画布设置**（一个不干活的网格对齐 checkbox；真设置在 SettingsModal）整块退役; 「该节点无可配置参数」在**有节点内容预览时**绝不再出现；（预览就在它上面显示着，那句话是界面说反话）——真空态改说 ComfyUI 的措辞「无输入」；刻意不做的**（外壳级范围，如实记账）: board 类节点（加载图像/各复刻节点）的参数仍住在；「节点内容」预览里，搜索框够不进那块（故这类节点不摆搜索框——没有可搜的行就不摆）；ComfyUI 控件行 ⋮ 菜单里的「重命名/收藏」需要 widget label 与收藏夹两份我们还没有的基础设施；未做; 多选时 ComfyUI 按节点分节编辑，我们先诚实列出选中节点并说「暂支持单节点编辑」；-->
<script setup lang="ts">
import { nextTick, onMounted, ref, computed, watch, defineComponent, h, type PropType } from 'vue'
import { useUiStore } from './ui-store.ts'
// 右键「重命名」点的那一颗（改名那一格只住在本面板，见下面那个 watch）
import { renameTarget, renameTick } from './dev-rename-request.ts'
import { getNodeCapability } from './node-capability.ts'
import { shouldShowNodePreview } from './chat-tristate-rule.ts'
// 参数行不再各写一份控件 —— 分派与控件本体都从注册表取（与画布同一张表）
import { controlOf } from './core-registry.ts'
// 参数行规划（顺序 / label / help / 条件隐藏）唯一出处，票 05
import { planParamRows } from './node-param-plan.ts'
// 票 07：蓝图引用自带面板定义与值，换机器不再依赖原图里那颗节点的类型定义。
import { blueprintParamDefOf, blueprintParamValuesOf, blueprintParamPortIdOf } from './node-blueprint-ref.ts'
import { assetVariantsOfNode } from './blueprint-asset-unify.ts'
// 统一接管：属性栏里已连线的输入口也照画布口径禁用（同一份判据 useWiredInputs）
import { useWiredInputs } from '../node-packages/ui-composables/core/composable-use-wired-inputs.ts'
// ⑤ 二级扇形（用户 2026-11-03 拍定的形状）。三件都取现成的唯一判据，面板一律不自己算：分组 = port-family-slots / handleId 拼法 = portHandleId / 每口几条线 = countPortEdges
import PortBusPanel from './ui-PortBusPanel.vue'
import type { PortConnection } from './composable-use-port-link.ts'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { houdiniParmHit, type HoudiniParm } from './houdini-parameter-layout.ts'
import type { PanelField } from './ui-panel-field.ts'
const AnSearch = controlOf('search')
// vue-flow 对 node.data 无深响应: 面板写回 widgetValues 后自身也要重算显示值；故订阅外部写入信号 (必须直取这个叶子模块, 经 node-content 会拼出 ESM 环)
import { nodeDataRev } from './node-data-rev.ts'
// 界面类板块节点的「节点内容」预览: 与画布节点同一个 NodeContent (依赖方向单向, 无环 ——；node-content 只 import node-capability / board-renderers / widgets, 不认识本面板)
import { NodeContent, NodeErrorView, NodePagePanel, resolveNodeTitle, resolveNodeIcon, nodeDisplayNames, nodeAbsoluteName } from './node-content.ts'
import { nodeErrorDataOfNode, type NodeErrorData } from './node-error-view.ts'
import { NodeChip } from './node-chip.ts'
// 合并节点的入线清单住在参数面板（用户 2026-12-21：牌下不该画接口列表）
import { mergeInputList } from './merge-input-list.ts'
import { renderMergeInputPanel } from './merge-input-panel.ts'
import { nodeHelpOf } from './node-help.ts'
import { parseMd, type MdBlock } from './ui-md-lite.ts'
import { mdToVNodes } from './ui-md-blocks.ts'
import { DEFAULT_COLORS } from './node-groups.ts'
import { NODE_SHAPE_NAMES, NODE_SHAPES } from './node-shapes.generated.ts'
import { shapeForNodeType } from './node-shape-registry.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import {
  hdaShellAppearanceAttrsOf, hdaShellAppearanceBindingOf, hdaShellAppearanceLabelOf,
  mountHdaShellAppearance,
} from './ui-hda-appearance-shell.ts'
import { hdaParmDefaultsOf, hdaParmRowsOf, hdaParamSpecsOf } from './h6-hda-parms.ts'
import { defaultAssetVariantRegistry, variantOfNode } from './shell-asset-variants.ts'
import { subgraphEnterDetail } from './node-subgraph-container.ts'
// 下钻里的接口伪节点（Sub-Network Input / Output #N）不吃「节点未注册」报错卡（它们本来就没有节点包定义）
import { isInterfaceNodeId } from './node-subgraph-interface.ts'
// Houdini 21 Parameter Editor 工具栏三件（R4）：齿轮菜单 / Info 小窗 / 表达式语言
import { nodeInfoDataOfNode, openNodeInfo } from './node-info.ts'
// TDM 字段字典（信息页只读区）：字段只读 getSchema，血缘只读节点最近一次输出载体的 __lineage__
import { outputsOf } from './core-execution-status.ts'
import { fieldDictionariesOfNode } from './core-field-dictionary.ts'
import { blueprintDefsSnapshot } from './node-blueprint-manager.ts'
import {
  DELETE_SCRIPT_HINT,
  PARM_GEAR_ITEMS,
  addSpareParam,
  deleteParmPreset,
  exprLanguageHint,
  exprLanguageLabel,
  exprLanguageShort,
  exprPlaceholderOf,
  findParmPreset,
  loadExprLanguage,
  loadParmPresets,
  normalizeDeleteScript,
  normalizeSpareParams,
  presetTypeKeyOf,
  presetWriteEntries,
  removeSpareParam,
  saveExprLanguage,
  saveParmPreset,
  snapshotPresetValues,
  spareParmRowOf,
  type ExprLanguage,
  type ParmPreset,
  type SpareParamType,
} from './houdini-parm-toolbar.ts'
// 两枚复用件（与节点模式左栏、应用态板块同一副面板）：宽度框架 + 外壳
import SidePanel from './ui-SidePanel.vue'
import { useOverlayDismiss } from './ui-overlay-manager.ts'
import {
  applyParmInterface,
  instanceParmInterfaceViolations,
  mergeParmInterfaces,
  mergeParmInterfacesByScope,
  moveParmInInterface,
  normalizeParmInterface,
  setParmOverride,
  sortParmsByInterface,
  type ParmInterface,
  type ParmLayoutOverride,
} from './houdini-parm-interface.ts'
import { formatParmInterfaceField, hdaParmError, hdaTypeParmInterface } from './hda-parm-interface-store.ts'
import { saveHdaTypeParmInterface } from './hda-parm-interface-sync.ts'
import BoardShell from '../node-packages/common/BoardShell.vue'
import BlockAppearanceEditor from './ui-BlockAppearanceEditor.vue'
import AppearanceStudio from './ui-AppearanceStudio.vue'
import { applyAppearanceTemplate, listAppearanceTemplates } from './core-appearance-template-store.ts'
import ControlStage from './core-control-stage.vue'
import ControlInspector from './ui-ControlInspector.vue'
import { bootstrapControlPanels } from './core-control-bootstrap.ts'
import { getControlType, parseLayout, serializeLayout } from './core-control-registry.ts'
import type { ControlSlot, ControlTypeDef, PlacedControl } from './core-control-registry.ts'
import { reorder as reorderControls, moveAcross as moveControlAcross, resizeSpan as resizeControlSpan } from './core-control-layout.ts'
import { dshComposerDefaultLayout } from './dsh-composer-declaration.ts'
// C4：面板壳共享件（标题 / 动作钮 / 搜索行 / 空态 / 行 / 间距 / 圆角）
import { PanelFrameActionButton, PanelFrameEmpty, PanelFrameRow, PanelFrameSearchRow, PanelFrameTitle, panelFrameStyle } from './ui-panel-frame.ts'
interface RightNode { id: string; type?: string; selected?: boolean; data?: any; position?: any; [k: string]: any }
interface RightBlock { id: string; blockType?: string; capability?: any; widgetValues?: Record<string, unknown>; nodeType?: string; [k: string]: any }

const props = withDefaults(defineProps<{
  nodes?: RightNode[]
  nodeDefs?: Record<string, any>
  blocks?: RightBlock[]
  panelMode?: 'node' | 'board' | 'app'
  selectedBlockId?: string | null
  /* ⑤ 二级扇形选完一个口，那根线**怎么起** / **能不能起**；两条都必须由宿主把画布现成的那一对接过来（CanvasPanel 的 onConnect 与；alphaIsValidConnection）：面板自己拼一条边就是第二条建边的口 —— 而两条口迟早；有一条忘了子图接口段那个特例、忘了"整体换新数组"那条渲染短路（见 onConnect 头注）；缺省不摆扇形：没有写口的场合（预览、别的宿主）宁可不画这排点 */
  connectPort?: (params: PortConnection) => void
  canConnectPort?: (params: PortConnection) => boolean
  /** 同一把闸的无声版：逐格高亮用它判"这一格此刻能不能落"（不出声、不刷 toast） */
  canConnectPortSilent?: (params: PortConnection) => boolean
  /** 右键那一格 = 拆这个口上的线，落点同样是宿主的（与画布右键菜单同一条，见 CanvasPanel.disconnectPortAt） */
  disconnectPort?: (nodeId: string, handleId: string, opts?: { bundle?: boolean }) => void
  /** HDA 蓝图内无选中节点时显示这一个 HDA 的应用外观（取代「工作流概览」），走与应用模式同一条 Board 链路 */
  appPreview?: {
    ok: boolean
    issues?: string[]
    presetId?: string
    blocks: Array<{ type: string; label: string; presetId: string; widgetValues?: Record<string, unknown>; blockAppearance?: unknown | null }>
  } | null
  /** 蓝图自有属性：外层选中该 HDA 节点、或双击进入后未选内部节点时，右栏显示这一份（外观预览 + 参数/信息/设置） */
  blueprintSelf?: {
    node: RightNode
    appPreview: {
      ok: boolean
      issues?: string[]
      presetId?: string
      blocks: Array<{ type: string; label: string; presetId: string; widgetValues?: Record<string, unknown>; blockAppearance?: unknown | null }>
    } | null
  } | null
  renderAppBlock?: (block: any, p: Record<string, unknown>) => unknown
}>(), { nodes: () => [], nodeDefs: () => ({}), blocks: () => [], panelMode: 'node', selectedBlockId: null, appPreview: null, blueprintSelf: null, renderAppBlock: undefined })

function appBlockProps(block: { type: string; label: string; presetId: string; widgetValues?: Record<string, unknown>; blockAppearance?: unknown | null }): Record<string, unknown> {
  const id = `hda-app-preview:${block.type}`
  const widgetValues = block.widgetValues || {}
  const data: Record<string, unknown> = { h6PresetId: block.presetId, widgetValues }
  // T4：板块外观描述符进合成节点 data → Board 按描述符渲染，随 data 变化即时重算
  if (block.blockAppearance !== undefined && block.blockAppearance !== null) {
    data.blockAppearance = block.blockAppearance
  }
  return {
    block: { id, nodeId: id, blockType: `shell:hda-app-preview:${block.type}`, nodeType: block.type, title: block.label, widgetValues },
    node: { id, type: block.type, data },
    widgetValues,
    inputs: {}, outputs: {}, value: null, isRunning: false, controls: {},
  }
}

const AppPreviewBlockHost = defineComponent({
  name: 'RspAppPreviewBlockHost',
  props: { block: { type: Object, required: true } },
  setup(p) {
    return () => props.renderAppBlock
      ? props.renderAppBlock(p.block, appBlockProps(p.block as any))
      : h('div', { class: 'rsp-app-preview__pending' }, '应用形态加载中…')
  },
})

const emit = defineEmits<{
  (e: 'update-node-title', id: string, title: string): void
  (e: 'update-widget', id: string, key: string, val: unknown): void
  (e: 'apply-variant', id: string, variantId: string): void
  (e: 'update-node-style', id: string, style: Record<string, unknown>): void
  // Houdini 齿轮菜单：参数界面备用参数 / 删除脚本（节点实例 data 的整块补丁，经宿主 patchNodeData 落盘）
  (e: 'update-node-meta', id: string, patch: Record<string, unknown>): void
  // 设置页两枚真写口: 颜色落 data.color（画布那颗读的就是它，node-registry:849）；忽略落 data.bypass（引擎 applyBypass 读的那一格）—— 都走宿主既有实现，不新开写路径
  (e: 'update-node-color', id: string, color: string): void
  // 与画布浮窗那颗「节点」排同一写口（useNodeOperations.onSetNodeBgColor），不新开写路径。
  (e: 'update-node-bg', id: string, color: string | null): void
  // 手动选形状（Houdini 图3）：落 data.shape，与设色同一条写口；null = 清覆写回类型默认
  (e: 'update-node-shape', id: string, shape: string | null): void
  (e: 'toggle-node-bypass', id: string, next: boolean): void
  (e: 'close'): void
}>()

const ui = useUiStore()
const activeTab = ref('parameters')

// ─── 面板宽度 ───────────────────────────────────────────────────────────；拖拽 / 记忆 / 夹取整套交给 SidePanel（左栏吃的是同一枚件）。这里只留三个数与那个存储键：上限 640 —— 再宽就把画布挤没了。方向由 side="right" 告诉它（把手在左缘，往左拖变宽）
const PANEL_WIDTH_KEY = 'openaziya.right.panel.width.v1'

// ─── 选中状态 ───────────────────────────────────────────────────────────
const selectedNodes = computed<RightNode[]>(() => props.nodes.filter((n) => n.selected))
const appearancePreview = computed(() => props.blueprintSelf?.appPreview ?? props.appPreview)
// H9：真壳 HDA 外观档接线（无外观档老实例 = 空属性 / 空标题 / 零注入）
const hdaAppearanceHost = ref<Element | null>(null)
const hdaAppearanceBinding = computed(() => hdaShellAppearanceBindingOf(props.blueprintSelf?.node))
const hdaAppearanceAttrs = computed(() => hdaShellAppearanceAttrsOf(props.blueprintSelf?.node))
const hdaAppearanceLabel = computed(() => hdaShellAppearanceLabelOf(props.blueprintSelf?.node))
function injectHdaPreviewAppearance() {
  const node = props.blueprintSelf?.node
  const host = hdaAppearanceHost.value
  if (!node || !hdaAppearanceBinding.value || !host) return
  void mountHdaShellAppearance({ node, host, document: host.ownerDocument })
}
onMounted(injectHdaPreviewAppearance)
watch([activeTab, hdaAppearanceBinding, () => props.blueprintSelf?.node],
  () => { void nextTick(injectHdaPreviewAppearance) }, { immediate: true })
const isBlueprintSelfNode = computed(() =>
  !!props.blueprintSelf
  && selectedNodes.value.length === 1
  && selectedNodes.value[0].id === props.blueprintSelf.node.id)
const hasAppPreview = computed(() =>
  props.panelMode === 'node'
  && (selectedNodes.value.length === 0 || isBlueprintSelfNode.value)
  && !!appearancePreview.value?.ok
  && (appearancePreview.value?.blocks?.length || 0) > 0)
/** 预览空块 / 回落默认预设 / 校验失败时给出可读原因，不许静默消失 */
const appearanceNotice = computed(() => {
  const p = appearancePreview.value
  if (!p?.ok) return p?.issues?.length ? `外观预览失败：${p.issues.join('；')}` : '外观预览失败：未匹配到可用外观'
  const wanted = String((props.blueprintSelf?.node?.data as Record<string, unknown> | undefined)?.h6PresetId || '')
  if ((p.blocks?.length || 0) === 0) return `当前未匹配到所选外观，显示默认 ${p.presetId || 'fifth'}`
  if (wanted && p.presetId && wanted !== p.presetId) return `当前未匹配到所选外观 ${wanted}，显示默认 ${p.presetId}`
  return ''
})
/** 空块 / 失败时「外观预览」页签按既有判定退场，内容区仍给出可读原因，不静默消失 */
const appearanceStatusNotice = computed(() => {
  if (!props.blueprintSelf || props.panelMode !== 'node') return ''
  if (selectedNodes.value.length !== 0 && !isBlueprintSelfNode.value) return ''
  return appearanceNotice.value
})
/** T4：板块外观编辑器的写回目标节点（优先蓝图节点，其次唯一选中节点）；无目标则不渲染编辑器 */
const appearanceEditTargetId = computed(() => {
  const blueprintId = props.blueprintSelf?.node?.id
  if (blueprintId) return String(blueprintId)
  if (selectedNodes.value.length === 1) return String(selectedNodes.value[0]?.id ?? '')
  return ''
})
/** 4 个规范板块（canonical::*）才允许编辑板块外观 */
const isCanonicalAppearanceBlock = (type: unknown): boolean =>
  typeof type === 'string' && type.startsWith('canonical::')
/** 外观编辑模式：四层（兼容既有入口）与全量工作台（区域/元素/全局 token 逐项可调） */
const appearanceEditorMode = ref<'four-layer' | 'studio'>('four-layer')

/* ─── T6：右栏顶部 HDA 预览舞台（通用控件编排，写回 node.data.controlLayout） ─── */
bootstrapControlPanels()
const CONTROL_STAGE_TEMPLATE = Object.freeze({ top: 4, stage: true, bottom: 4 })
const controlNodeId = computed(() => String(props.blueprintSelf?.node?.id ?? appearanceEditTargetId.value ?? ''))
const rawControlLayout = computed(() => (props.blueprintSelf?.node?.data as Record<string, unknown> | undefined)?.controlLayout)
const rawControlStage = computed(() => (props.blueprintSelf?.node?.data as Record<string, any> | undefined)?.controlStage || {})
const placedControls = ref<PlacedControl[]>([])
const selectedControlId = ref<string | null>(null)
const stageScale = ref(1)
const stageGuide = ref(false)

function syncControlsFromNode(): void {
  const parsed = parseLayout(rawControlLayout.value)
  placedControls.value = parsed && parsed.length
    ? parsed
    : (hasAppPreview.value ? dshComposerDefaultLayout() : [])
  if (selectedControlId.value && !placedControls.value.some((c) => c.id === selectedControlId.value)) {
    selectedControlId.value = null
  }
  const pref = rawControlStage.value || {}
  stageScale.value = typeof pref.scale === 'number' && Number.isFinite(pref.scale) ? Math.min(1.6, Math.max(0.6, pref.scale)) : 1
  stageGuide.value = pref.guide === true
}
watch([rawControlLayout, rawControlStage, () => props.blueprintSelf?.node?.id], syncControlsFromNode, { immediate: true })

const selectedControl = computed<PlacedControl | null>(() =>
  placedControls.value.find((c) => c.id === selectedControlId.value) ?? null)
const selectedControlType = computed<ControlTypeDef | null>(() =>
  selectedControl.value ? getControlType(selectedControl.value.typeId) : null)
/** T7：新参数页默认态（未选中控件）与节点"!"/应用模块走同一 NodePagePanel，不再走右栏自带的特判树 */
const showUnifiedDefaultParam = computed(() =>
  activeTab.value === 'parameters'
  && hasAppPreview.value
  && !selectedControl.value
  && !!props.blueprintSelf?.node)

function emitControlLayout(next: PlacedControl[]): void {
  const cleaned = serializeLayout(next)
  placedControls.value = cleaned
  const id = controlNodeId.value
  if (id) emit('update-node-meta', id, { controlLayout: cleaned })
}
let controlSeq = 0
function nextControlId(typeId: string): string {
  controlSeq += 1
  return `${typeId}-${Date.now().toString(36)}-${controlSeq}`
}
function onControlSelect(id: string | null): void {
  selectedControlId.value = id
  if (id) activeTab.value = 'parameters'
}
function onControlAdd(typeId: string, slot: ControlSlot): void {
  const def = getControlType(typeId)
  if (!def) return
  const propsInit: Record<string, unknown> = {}
  for (const d of def.propDescriptors ?? []) {
    if (d.defaultValue !== undefined) propsInit[d.key] = d.defaultValue
  }
  const slotItems = placedControls.value.filter((c) => c.slot === slot)
  const order = slotItems.length ? Math.max(...slotItems.map((c) => c.order)) + 1 : 0
  const id = nextControlId(typeId)
  emitControlLayout([...placedControls.value, { id, typeId, slot, order, span: def.defaultSpan, props: propsInit }])
  selectedControlId.value = id
  activeTab.value = 'parameters'
}
function onControlReorder(movedId: string, targetId: string): void {
  emitControlLayout(reorderControls(placedControls.value, movedId, targetId))
}
function onControlMove(id: string, slot: ControlSlot): void {
  emitControlLayout(moveControlAcross(placedControls.value, id, slot))
}
function onControlResize(id: string, span: 1 | 2 | 4): void {
  emitControlLayout(resizeControlSpan(placedControls.value, id, span))
}
function onControlPropsPatch(patch: Record<string, unknown>): void {
  const id = selectedControlId.value
  if (!id) return
  emitControlLayout(placedControls.value.map((c) => (c.id === id ? { ...c, props: { ...c.props, ...patch } } : c)))
}
function onStageScaleInput(event: Event): void {
  const raw = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(raw)) return
  stageScale.value = Math.min(1.6, Math.max(0.6, raw))
  const id = controlNodeId.value
  if (id) emit('update-node-meta', id, { controlStage: { scale: stageScale.value, guide: stageGuide.value } })
}
function onToggleGuide(event: Event): void {
  stageGuide.value = (event.target as HTMLInputElement).checked
  const id = controlNodeId.value
  if (id) emit('update-node-meta', id, { controlStage: { scale: stageScale.value, guide: stageGuide.value } })
}
/** 外观页选中的样式块：默认取第一个规范板块 */
const styleTargetType = ref('')
const styleTargetBlock = computed(() => {
  const blocks = appearancePreview.value?.blocks || []
  const canonical = blocks.filter((b) => isCanonicalAppearanceBlock(b.type))
  return canonical.find((b) => b.type === styleTargetType.value) || canonical[0] || null
})
watch(() => appearancePreview.value?.blocks, () => {
  if (styleTargetBlock.value && styleTargetType.value !== styleTargetBlock.value.type) styleTargetType.value = styleTargetBlock.value.type
}, { immediate: true })
/* 外观页样式拖拽源：外观预设（亮/暗）与已存模板可拖到顶部舞台套用（也可点击直接套用） */
const styleTemplates = ref(listAppearanceTemplates())
const stageStyleLabel = ref('')
const styleDropStatus = ref('')
function refreshStyleTemplates(): void {
  styleTemplates.value = listAppearanceTemplates()
}
watch(activeTab, (tab) => {
  if (tab === 'style') refreshStyleTemplates()
})
function onStyleChipDrag(event: DragEvent, kind: 'preset' | 'template', value: string): void {
  if (!event.dataTransfer) return
  event.dataTransfer.setData(kind === 'preset' ? 'application/x-style-preset' : 'application/x-style-template', value)
  event.dataTransfer.effectAllowed = 'copy'
}
const appearanceStudioRef = ref<{ applyDshTheme?: (theme: 'light' | 'dark') => void } | null>(null)
function applyStyleTheme(theme: 'light' | 'dark'): void {
  const block = styleTargetBlock.value
  const targetId = appearanceEditTargetId.value
  if (!block || !targetId) return
  // 预设描述符由工作台内部产出并走 @update → onBlockAppearanceUpdate 写回，右栏不直接依赖业务包
  const studio = appearanceStudioRef.value
  if (!studio || typeof studio.applyDshTheme !== 'function') return
  studio.applyDshTheme(theme)
  stageStyleLabel.value = theme === 'dark' ? 'DeepSeek 暗' : 'DeepSeek 亮'
  styleDropStatus.value = `已套用 DeepSeek harness ${theme === 'dark' ? '暗色' : '亮色'}外观`
}
function applyStyleTemplate(templateId: string): void {
  const block = styleTargetBlock.value
  const targetId = appearanceEditTargetId.value
  if (!block || !targetId) return
  const result = applyAppearanceTemplate(templateId, block.type)
  if (!result.ok || !result.descriptor) {
    styleDropStatus.value = result.reason || '套用模板失败'
    return
  }
  emit('update-node-meta', targetId, { blockAppearance: result.descriptor })
  const name = styleTemplates.value.find((t) => t.id === templateId)?.name || templateId
  stageStyleLabel.value = name
  styleDropStatus.value = `已从舞台拖入模板「${name}」`
}
function onStageAddStyle(payload: { kind: 'preset' | 'template'; value: string }): void {
  if (payload.kind === 'preset') applyStyleTheme(payload.value === 'dark' ? 'dark' : 'light')
  else applyStyleTemplate(payload.value)
}
/** 编辑器上抛的描述符走既有 update-node-meta（宿主 patchNodeData）写回 node.data.blockAppearance；不碰 h6PresetId / h6Mix */
function onBlockAppearanceUpdate(next: Record<string, unknown> | null) {
  const targetId = appearanceEditTargetId.value
  if (!targetId) return
  emit('update-node-meta', targetId, { blockAppearance: next ?? null })
}
/** 右栏主体：选中内部节点时是它；蓝图自有属性激活时回落到该 HDA 容器节点本身 */
const subjectNode = computed<RightNode | null>(() =>
  selectedNodes.value.length === 1
    ? selectedNodes.value[0]
    : (selectedNodes.value.length === 0 && hasAppPreview.value ? props.blueprintSelf?.node ?? null : null))
/** HDA 容器的参数界面改由模块模式承接，独立三栏弹窗入口对其退场 */
const isHdaContainerNode = computed(() => {
  const n = subjectNode.value
  if (!n) return false
  return !!(n.data?.subgraph && typeof n.data.subgraph === 'object') || hdaParamSpecsOf(n).length > 0
})
const visibleGearItems = computed(() => PARM_GEAR_ITEMS.filter((item) =>
  !(item.id === 'edit-parameter-interface' && isHdaContainerNode.value)))
/** 标题栏那枚芯片的两格输入：类型与图标键。键走那一片叶子（与画布瓦片同一条链），不在这里推 */
const headerType = computed(() => (props.panelMode === 'node' ? String(subjectNode.value?.type || '') : ''))
// 显示名只作"类型为空时的兜底"，不参与字形判定（改名不该换身份）—— 判据在 node-icon-key.ts 一处
const headerIconKey = computed(() => (headerType.value
  ? resolveNodeIcon(headerType.value, resolveNodeTitle(subjectNode.value as any))
  : null))
// 统一接管：属性栏这颗选中节点的已连线输入口（与画布/应用态同一条判据）
const { wired, isWired } = useWiredInputs(() => String(subjectNode.value?.id ?? ''))

// 合并节点入线清单：数据仍从同一份边表派生，展示位置移到「输入」分组（不再画在牌下）
const mergeInputs = computed(() => {
  const n = subjectNode.value
  if (props.panelMode !== 'node' || !n || String(n.type || '') !== '合并') return []
  return mergeInputList(ui.edges, props.nodes, String(n.id))
})
const MergeInputPanel = defineComponent({
  name: 'MergeInputPanel',
  props: { entries: { type: Array, default: () => [] } },
  setup(p: { entries: unknown[] }) {
    return () => renderMergeInputPanel(p.entries as any)
  },
})

// 信息页「节点内容」预览的唯一判据转交 chat-tristate-rule；已收编的普通节点（含聊天类）不再另挂第二套界面
const previewNode = computed<RightNode | null>(() => {
  if (props.panelMode !== 'node') return null
  const n = subjectNode.value
  if (!n) return null
  if (hdaParamSpecsOf(n).length > 0) return n
  return shouldShowNodePreview(n, getNodeCapability(String(n.type))) ? n : null
})

/** 选中节点报错时的统一错误视图数据（缺节点 / 执行失败），与节点页、应用面板同一模型 */
const rightNodeError = computed<NodeErrorData | null>(() => {
  if (props.panelMode !== 'node') return null
  const n = subjectNode.value
  if (!n) return null
  const type = String(n.type || '')
  const data = (n.data || {}) as Record<string, any>
  const special = !!(data.blueprintId || data.blueprintName || data.subgraph || isInterfaceNodeId(n.id))
  let missingType = false
  if (type && type !== '__unknown__' && !special) {
    if (data.unknown || data.errorReason) missingType = true
    else if (!getNodeCapability(type)) {
      const defs = props.nodeDefs || {}
      if (Object.keys(defs).length > 0) missingType = !defs[type]
    }
  }
  return nodeErrorDataOfNode(n as any, resolveNodeTitle(n as any), missingType)
})

// 板块/面板节点: 外部选中 id 优先, 兜底取首块
const selectedBlock = computed<RightBlock | null>(() => {
  if (props.panelMode === 'node') return null
  const byId = props.blocks.find((b: any) => String(b.id) === String(props.selectedBlockId))
  if (byId) return byId
  const bySel = props.blocks.find((b: any) => b.selected || (b as any).nodeId === subjectNode.value?.id)
  return bySel || props.blocks[0] || null
})

// 当前选中实体对应的能力包 panel (字段非空才生效)
const activeCapPanel = computed<any>(() => {
  let cap: any = null
  if (props.panelMode === 'node') cap = getNodeCapability(subjectNode.value?.type)
  else cap = (selectedBlock.value as any)?.capability
  const p: any = cap?.app?.panel
  return p && Array.isArray(p.fields) && p.fields.length ? p : null
})

// 能力包默认值（「重置为默认值」的事实来源，与展示合并视图同一处）
const capDefaults = computed<Record<string, unknown>>(() => {
  if (props.panelMode !== 'node') {
    const b: any = selectedBlock.value
    const d = b?.capability?.data?.defaults
    return d && typeof d === 'object' ? d : {}
  }
  const d = getNodeCapability(subjectNode.value?.type)?.data?.defaults
  return d && typeof d === 'object' ? d : {}
})

// 面板显示 = {...能力包 defaults, ...节点实值} 合并视图 (与节点卡片渲染同源；消除「节点显默认值/面板空白」脱节)。回写经 set 事件 → writeWidget 落真实；widgetValues (缺席时物化)。不在展示层直接改节点数据 —— 选中即改会把；未编辑的工作流误标脏 (脏星签名含 widgetValues)
const capDisplayValues = computed<Record<string, unknown>>(() => {
  void nodeDataRev.value // 面板写回后自身必须重算: vue-flow 对 node.data 无深响应，
  // 不订阅这个信号就会停在旧值上 (表现为「改了没反应 / 与节点显示不一致」)。
  if (props.panelMode === 'node') {
    const n = subjectNode.value
    const defaults: any = getNodeCapability(n?.type)?.data?.defaults
    return { ...hdaParmDefaultsOf(n), ...(defaults && typeof defaults === 'object' ? defaults : {}), ...((n?.data?.widgetValues as any) || {}) }
  }
  const b: any = selectedBlock.value
  const defaults: any = b?.capability?.data?.defaults
  return { ...(defaults && typeof defaults === 'object' ? defaults : {}), ...((b?.widgetValues as any) || {}) }
})
function writeWidget(id: string, key: string, val: unknown) {
  // 节点态: 一律经宿主 update-widget 回写 —— 宿主走 vue-flow store 真对象；面板直改 props 数组项可能落在摄取前旧引用上造成「节点不更新」；block.widgetValues 是 page-renderer 合成的快照 (mergeWidgetDefaults)，改它只影响；当前这一帧的显示 —— 早退return会让真对象永远收不到值 (实测: 属性栏改了、store 仍是旧值)；故: 快照照写 (即时反馈) + 宿主回写照发 (落盘/执行)
  const b = props.blocks.find((x) => String(x.id) === String(id)) as any
  if (b) {
    if (!b.widgetValues) b.widgetValues = {}
    b.widgetValues[key] = val
  }
  emit('update-widget', id, key, val)
}
/** CapabilityPanel set 事件的当前落点 id (节点/板块两态) */
const capTargetId = computed(() =>
  props.panelMode === 'node' ? subjectNode.value?.id : selectedBlock.value?.id,
)

// ─── tabs ───────────────────────────────────────────────────────────────
const tabs = computed(() => {
  const list: Array<{ label: string; value: string }> = []
  if (props.panelMode === 'node') {
    const hasSelection = selectedNodes.value.length > 0
    // 蓝图自有属性 = 外观预览 + 参数/信息/设置 四页；选中内部非蓝图节点时退为普通三页
    if (hasAppPreview.value) {
      // 2026-12-30 右栏三段重构：外观 → 参数 → 外观预览（信息/设置保留在后）；旧 appPreview 无蓝图节点时不加外观页
      if (props.blueprintSelf) list.push({ label: '外观', value: 'style' })
      if (subjectNode.value) list.push({ label: '参数', value: 'parameters' })
      list.push({ label: '外观预览', value: 'appearance' })
      if (subjectNode.value) {
        list.push({ label: '信息', value: 'info' })
        list.push({ label: '设置', value: 'settings' })
      }
    } else if (hasSelection) {
      list.push({ label: '参数', value: 'parameters' })
      if (subjectNode.value) {
        list.push({ label: '信息', value: 'info' })
        // 设置升级为真 tab（节点颜色 + 忽略）—— 与 ComfyUI 的 参数/信息/ 设置 三档同构
        list.push({ label: '设置', value: 'settings' })
      }
    } else {
      list.push({ label: '节点', value: 'nodes' })
    }
  } else {
    // board / app: 板块设置 + 信息
    list.push({ label: props.panelMode === 'app' ? '面板' : '设置', value: 'board' })
    if (selectedBlock.value) list.push({ label: '信息', value: 'info' })
  }
  return list
})

// 首挂也要矫正：空画布时 activeTab 停在 'parameters' 而页签只有「节点」，屏上就是一枚；没点亮的页签配一片空白。当前页不在集合里 ⇒ 落第一页。只碰 activeTab 与 tabs 两样；（immediate 会在 setup 期间跑，碰后面才声明的 ref 就是 TDZ）
watch(tabs, (list) => {
  if (!list.some((t) => t.value === activeTab.value)) activeTab.value = list[0]?.value || 'parameters'
  // 首次进入蓝图自有属性时默认落在「外观预览」页（既有行为），不抢掉用户已点开的页签
  else if (list.some((t) => t.value === 'appearance') && activeTab.value === 'parameters') activeTab.value = 'appearance'
}, { immediate: true })

// 键必须含「选中身份」而不只是数量: 从节点 A 直接点选节点 B 时 length 恒为 1；只看数量的话 activeTab 会停在 A 的位置上 —— 用户看到的正是「属性栏和选中的节点不对应」
watch(() => selectedNodes.value.map((n) => n.id).join('|'), (sig) => {
  if (props.panelMode !== 'node') return
  if (!sig) {
    if (hasAppPreview.value) activeTab.value = 'appearance'
    else if (['parameters', 'info', 'settings', 'style', 'appearance'].includes(activeTab.value)) activeTab.value = 'nodes'
  } else if (activeTab.value === 'nodes' || activeTab.value === 'appearance' || activeTab.value === 'style') {
    activeTab.value = 'parameters'
  } else if (activeTab.value === 'settings' && !subjectNode.value) {
    // 单选变多选: 设置 tab 不在 tabs 里了，落回参数（ ComfyUI 同款 watchEffect 矫正）
    activeTab.value = 'parameters'
  }
  // 换一颗节点 = 另一份参数: 搜索词与折叠态归位（拿着 A 的搜索词看 B 的行 = 凭空少几行）
  searchQuery.value = ''
  collapsed.value = { nodeview: false, params: false }
  // 齿轮菜单/弹窗也跟着收（别让 A 节点的预设/删除脚本弹窗留在 B 上）
  openMenu.value = ''
  gearDialog.value = ''
})

// 状态条读数（与左栏同一节结构：头 / 正文 / 状态条）：选中说身份，没选中说颗数。
const panelFooter = computed(() => {
  if (props.panelMode === 'node') {
    const n = subjectNode.value
    if (n) return `${n.type || '节点'} · ${n.id}`
    return `选中 ${selectedNodes.value.length} / 共 ${props.nodes.length} 颗`
  }
  const b = selectedBlock.value as any
  return b ? String(b.blockType || b.id || '') : ''
})

const headerAbsName = computed(() => {
  if (props.panelMode !== 'node') return ''
  const n = subjectNode.value
  return n ? nodeAbsoluteName(n as any) : ''
})

const panelTitle = computed(() => {
  void nodeDataRev.value
  if (props.panelMode === 'node') {
    const n = selectedNodes.value.length
    if (n === 0) return hasAppPreview.value ? '蓝图属性' : '工作流概览'
    if (n === 1) {
      // 与节点卡片标题**同一个出口**（node-content 的 resolveNodeTitle）；从前这里手抄了一遍链条（data.title → 能力包默认 → canvas.title → 类型）——；抄的那一份没有 `widgetValues.title` 那一档，也没有"标题等于类型串就当没填"那道 guard；于是画布念一个名字、属性栏念另一个（同一件事两处各写一遍的下场）
      return nodeDisplayNames(selectedNodes.value[0] as any).title || '节点'
    }
    return '已选中 ' + n + ' 项'
  }
  const b = selectedBlock.value
  if (b) return (b as any).title || (b as any).blockType || '板块设置'
  return props.panelMode === 'app' ? '能力面板' : '板块设置'
})

// ─── 标题编辑 ───────────────────────────────────────────────────────────
const editingTitle = ref(false)
const titleDraft = ref('')
function startEditTitle() {
  if (!subjectNode.value) return
  titleDraft.value = panelTitle.value
  editingTitle.value = true
}
function commitTitle() {
  editingTitle.value = false
  if (subjectNode.value && titleDraft.value.trim()) {
    emit('update-node-title', subjectNode.value.id, titleDraft.value.trim())
  }
}
function cancelTitle() { editingTitle.value = false }

// 右键「重命名」点的是哪一颗 —— 输入框只有这一处（上面那格），所以那颗钮只负责"点名"：
watch(renameTick, async () => {
  const id = renameTarget.value
  if (!id || !subjectNode.value || String(subjectNode.value.id) !== id) return
  startEditTitle()
  await nextTick()
  const el = document.querySelector('.rsp-title-input') as HTMLInputElement | null
  el?.focus()
  el?.select()
})

// M4-b：当前节点所属资产的变体下拉项（复用注册表控件皮肤，不自造样式）
const assetVariants = computed<Array<{ id: string; name: string }>>(() => {
  const n = subjectNode.value
  if (!n || props.panelMode !== 'node') return []
  const bpVariants = assetVariantsOfNode(n)
  if (bpVariants.length) return bpVariants.map((v) => ({ id: v.id, name: v.name }))
  return defaultAssetVariantRegistry().list(String(n.type || n.data?.nodeType || ''), n.data?.assetVersion)
})
const variantOptions = computed(() => [
  { label: '自定义', value: '' },
  ...assetVariants.value.map((v) => ({ label: v.name, value: v.id })),
])
const variantCurrent = computed(() => variantOfNode(subjectNode.value))
function onVariantPick(variantId: string) {
  const n = subjectNode.value
  if (n && variantId && variantId !== variantCurrent.value) emit('apply-variant', String(n.id), variantId)
}

// ─── 节点 object_info 参数 (节点模式, 非能力包节点回落) ─────────────────
// 行顺序 / 控件 / label / help / 条件隐藏都由 node-param-plan 一处规划（票 05）
type ParamEntry = { name: string; widget: any; required: boolean; label: string; help: string; visible: boolean; controlKind: string | null; tempComponent?: unknown; props: Record<string, unknown>; group?: string; parmActions?: Record<string, unknown> }
const nodeInputs = computed<ParamEntry[]>(() => {
  const node = subjectNode.value
  if (!node || activeCapPanel.value || props.panelMode !== 'node') return []
  const owned = blueprintParamDefOf(node)
  const def = owned || props.nodeDefs?.[node?.type as string]
  if (!def) return []
  const values = owned ? blueprintParamValuesOf(node) : (node.data?.widgetValues || {})
  return planParamRows(def, values, { wiredKeys: [...wired.value] })
    .map((r) => ({ name: r.key, widget: r.widget, required: r.required, label: r.label, help: r.help, visible: r.visible, controlKind: r.controlKind, tempComponent: r.tempComponent, props: r.props, ...(r.group ? { group: r.group } : {}), ...(r.parmActions ? { parmActions: r.parmActions } : {}) }))
})

/* ⑤ 二级扇形：把这一颗节点的口**按族分组**，一族一颗点，点开选具体口；类型一律取 nodeDef 上已经派生好的那两格（`input_port_types` / `output_port_types`；唯一算处在 node-capability.ts:279 起）；面板这里只读，不再算第二遍 —— 端口类型；算两遍是本仓「同一接口能连无数条线」那一族的根因形状 */
// PortConnection / 起线那一只手都在 usePortLink 里（画布那一半共用同一只手）；「此刻拖到哪一行」那一亮，由那一只手直接把类打在那一行上（样式在；alpha-node-layout-fix.css 的 .azb-link-hover 一处）—— 本面板不再自己留一份读数

const panelDefOf = computed(() => props.nodeDefs?.[String(subjectNode.value?.type ?? '')])
function widgetVal(name: string) {
  const n = subjectNode.value
  if (!n) return ''
  if (blueprintParamDefOf(n)) return blueprintParamValuesOf(n)[name] ?? ''
  return n.data?.widgetValues?.[name] ?? ''
}

function setWidgetVal(name: string, v: unknown) {
  const n = subjectNode.value
  if (!n) return
  const portId = blueprintParamDefOf(n) ? blueprintParamPortIdOf(n, name) : ''
  emit('update-widget', n.id, portId || name, v)
}
/** 设置页那枚「忽略此节点」也吃注册表里同一枚开关（原来手写的那颗滑块在本组件里没有样式） */
const ToggleControl = controlOf('toggle')

const searchQuery = ref('')
const collapsed = ref({ nodeview: false, params: false })

// ─── Houdini 21 Parameter Editor 工具栏（parms.txt:252-287 / Gear menu）：齿轮 · Info · 表达式语言 ───
type GearDialogKind = '' | 'spare' | 'presets' | 'delete-script'
const openMenu = ref<'' | 'gear' | 'lang'>('')
const gearDialog = ref<GearDialogKind>('')
const exprLanguage = ref<ExprLanguage>(loadExprLanguage(panelStorage()))
const spareName = ref('')
const spareLabel = ref('')
const spareType = ref<SpareParamType>('number')
const spareDefault = ref('')
const spareError = ref('')
const presetName = ref('')
const presetList = ref<ParmPreset[]>([])
const presetError = ref('')
const deleteScriptDraft = ref('')

function panelStorage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}
function closeMenus(): void { openMenu.value = '' }
// 统一浮层管理器：外点/Esc/打开别的菜单时收起（backdrop 保留兼容既有交互与测试）
useOverlayDismiss({
  id: 'parm-menu',
  kind: 'menu',
  active: () => !!openMenu.value,
  root: () => document.querySelector('.rsp-parm-menu__pop'),
  ignore: (target) => target instanceof Element && !!target.closest('.rsp-parm-menu'),
  onDismiss: () => closeMenus(),
})
function toggleMenu(which: 'gear' | 'lang'): void {
  openMenu.value = openMenu.value === which ? '' : which
}
function pickExprLanguage(lang: ExprLanguage): void {
  exprLanguage.value = saveExprLanguage(panelStorage(), lang)
  openMenu.value = ''
}
function openGearDialog(kind: string): void {
  if (kind === 'edit-parameter-interface' && isHdaContainerNode.value) return
  openMenu.value = ''
  spareError.value = ''
  presetError.value = ''
  if (kind === 'presets') {
    presetList.value = loadParmPresets(panelStorage(), presetTypeKey.value)
    presetName.value = ''
  } else if (kind === 'delete-script') {
    deleteScriptDraft.value = normalizeDeleteScript(subjectNode.value?.data?.deleteScript)
  } else if (kind === 'spare' || kind === 'edit-parameter-interface') {
    spareName.value = ''
    spareLabel.value = ''
    spareType.value = 'number'
    spareDefault.value = ''
  }
  gearDialog.value = (kind === 'edit-parameter-interface' ? 'spare' : kind) as GearDialogKind
}
/** 参数界面备用参数（只住本节点实例 data.spareParams；退出节点/保存随工作流走） */
const spareParams = computed(() => {
  void nodeDataRev.value
  return normalizeSpareParams(subjectNode.value?.data?.spareParams)
})
const presetTypeKey = computed(() => presetTypeKeyOf(subjectNode.value))
/** 备用参数不许与节点自带参数重名（能力包字段 / object_info 回落行） */
const reservedParamKeys = computed<string[]>(() => {
  const keys = new Set<string>()
  for (const f of capFields.value) keys.add(String((f as { key?: unknown }).key || ''))
  for (const r of nodeInputs.value) keys.add(String(r.name || ''))
  keys.delete('')
  return [...keys]
})
function spareDefaultParsed(): unknown {
  if (spareType.value === 'number') {
    const n = Number(spareDefault.value)
    return Number.isFinite(n) ? n : 0
  }
  if (spareType.value === 'toggle') return spareDefault.value === 'true' || spareDefault.value === '1'
  return spareDefault.value
}
function onAddSpare(): void {
  const node = subjectNode.value
  if (!node) return
  const res = addSpareParam(spareParams.value, {
    key: spareName.value, label: spareLabel.value, type: spareType.value, defaultValue: spareDefaultParsed(),
  }, reservedParamKeys.value)
  if (!res.ok) { spareError.value = res.reason || '加不了这个备用参数'; return }
  emit('update-node-meta', String(node.id), { spareParams: res.defs })
  spareName.value = ''
  spareLabel.value = ''
  spareError.value = ''
}
function onRemoveSpare(key: string): void {
  const node = subjectNode.value
  if (!node) return
  emit('update-node-meta', String(node.id), { spareParams: removeSpareParam(spareParams.value, key) })
  // 值也清掉：重名的备用参数再加回来时不沿用旧值
  writeWidget(String(node.id), key, undefined)
}
/** 预设快照取当前选中节点的参数值（蓝图引用走它的参数值表） */
function currentPresetValues(): Record<string, unknown> {
  const n = subjectNode.value
  if (!n) return {}
  const raw = blueprintParamDefOf(n) ? blueprintParamValuesOf(n) : (n.data?.widgetValues || {})
  return snapshotPresetValues(raw as Record<string, unknown>, hpeParms.value.map((p) => p.key).filter((k) => k !== '__variant__'))
}
function onSavePreset(): void {
  const n = subjectNode.value
  if (!n) return
  const res = saveParmPreset(panelStorage(), presetTypeKey.value, presetName.value, currentPresetValues())
  presetList.value = res.presets
  if (!res.ok) { presetError.value = res.reason || '保存预设失败'; return }
  presetError.value = ''
  presetName.value = ''
}
function onApplyPreset(name: string): void {
  const n = subjectNode.value
  if (!n) return
  const preset = findParmPreset(panelStorage(), presetTypeKey.value, name)
  const entries = presetWriteEntries(preset)
  if (!entries.length) { presetError.value = '这个预设不存在或没有参数值'; return }
  const bpOwned = !!blueprintParamDefOf(n)
  for (const [key, value] of entries) {
    if (bpOwned) {
      const portId = blueprintParamPortIdOf(n, key)
      emit('update-widget', String(n.id), portId || key, value)
    } else {
      writeWidget(String(n.id), key, value)
    }
  }
  gearDialog.value = ''
}
function onDeletePreset(name: string): void {
  const res = deleteParmPreset(panelStorage(), presetTypeKey.value, name)
  presetList.value = res.presets
  if (!res.ok) presetError.value = res.reason || '删除预设失败'
}
function onSaveDeleteScript(): void {
  const n = subjectNode.value
  if (!n) return
  emit('update-node-meta', String(n.id), { deleteScript: normalizeDeleteScript(deleteScriptDraft.value) })
  gearDialog.value = ''
}
/** 工具栏 Info：与网络里中键同一份节点信息窗（固定打开）；报错节点按 2026-12-24 裁定进应用面板 */
function onParmInfoClick(ev: MouseEvent): void {
  const n = subjectNode.value
  if (!n) return
  if (rightNodeError.value) {
    window.dispatchEvent(new CustomEvent('alpha-node-page-open', { detail: { nodeId: String(n.id), info: rightNodeError.value } }))
    return
  }
  const anchor = (ev.currentTarget || ev.target) as Element | null
  const data = nodeInfoDataOfNode(n as any, blueprintDefsSnapshot())
  if (anchor && data) openNodeInfo(anchor, data, { pinned: true })
}

/** 面板自己渲染的参数行有哪些来源（ CapabilityPanel 字段 / object_info 回落行，二者互斥） */
/* 面板字段 = 包自己声明的那几格，**不自动补齐**；为什么不补（当场量过再收回来的）：把"包没列进 panel.fields 的输入口"一律补成行；实测会一次给 165 型的属性栏长出 370 行（绝大多数是 `dry_run` / `on_error` 这类通用开关）——；那不是"接口少了"，那是把包作者刻意不展示的档位摊到每一颗节点上；而这些口**照样连得上**：换算表（`targetHandleOf` / `portTargets`）是从 `ports.input` 全量推的；与面板画不画那一格无关；画布上那块卡自己画的每一行又都带着 `data-port`（见；`port-landing-coverage.test.ts`）⇒ 屏上永远有一处能落 */
const capFields = computed<PanelField[]>(() => (activeCapPanel.value?.fields || []) as PanelField[])
/* 有**渲染得出来的**行才摆搜索框 —— 与参数树同一份事实，不另算（§1.6 无落点不摆控件） */
const showParamSearch = computed(() => hpeParms.value.length > 0)
/** 「参数」页有没有东西可显示（搜索后可能归零 → 走空态） */
const hpeVisibleCount = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return q ? hpeParms.value.filter((p) => houdiniParmHit(p, q)).length : hpeParms.value.length
})
const hasParamSection = computed(() => hpeVisibleCount.value > 0 || mergeInputs.value.length > 0)

/** object_info 行的默认值: meta.default 优先；选项数组（无 widget_type 的原装 object_info
 *  形状）取首个选项（ComfyUI 语义）；能力包推导形状的首元是控件档（'STRING'/'INT'…）不是默认值 */
function inputDefault(inp: ParamEntry): unknown {
  const w: any = inp.widget
  const meta = w?.[1] || {}
  if (meta.default !== undefined) return meta.default
  if (Array.isArray(w?.[0]) && meta.widget_type === undefined) return w[0][0]
  return undefined
}
/** 「↻ 重置全部」按得动按不动: 至少一格有已知默认值 */
const resettableCount = computed(() => {
  if (activeCapPanel.value) {
    return capFields.value.filter((f) => capDefaults.value[f.key] !== undefined).length
  }
  return nodeInputs.value.filter((inp) => inputDefault(inp) !== undefined).length
})
function resetAllParams(): void {
  const id = capTargetId.value
  if (!id) return
  if (activeCapPanel.value) {
    for (const f of capFields.value) {
      const d = capDefaults.value[f.key]
      if (d !== undefined) writeWidget(String(id), f.key, d)
    }
  } else {
    for (const inp of nodeInputs.value) {
      const d = inputDefault(inp)
      if (d !== undefined) writeWidget(String(id), inp.name, d)
    }
  }
}

/** G6：从能力包字段 meta 收集附加行为声明（menu / options / callback / autoscope），原样交给参数编辑器求值 */
function parmActionsOfField(meta: Record<string, any>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {}
  if (meta?.menu !== undefined) out.menu = meta.menu
  if (meta?.options !== undefined) out.options = meta.options
  if (meta?.callback !== undefined) out.callback = meta.callback
  if (meta?.autoscope !== undefined) out.autoscope = meta.autoscope
  return Object.keys(out).length ? out : undefined
}

/** Houdini 21 Parameter Editor 唯一来源：能力包字段 / object_info 行 / 资产变体
 *  一律归一成同一棵参数树，版面几何全交给 HoudiniParamEditor，不再按来源分渲染分支。 */
const baseParmRows = computed<HoudiniParm[]>(() => {
  void nodeDataRev.value
  if (props.panelMode === 'node' && selectedNodes.value.length > 1) return []
  const list: HoudiniParm[] = []
  // Houdini 工具栏第 1 件旁的资产变体（若这颗节点有变体），作为根层首行
  if (props.panelMode === 'node' && assetVariants.value.length) {
    list.push({
      key: '__variant__', label: '变体模板', value: variantCurrent.value,
      control: 'select', props: { modelValue: variantCurrent.value, label: '变体模板', options: variantOptions.value },
    })
  }
  if (activeCapPanel.value) {
    for (const f of capFields.value) {
      const meta = f as Record<string, any>
      const wired = props.panelMode === 'node' ? isWired(String(f.key)) : false
      list.push({
        key: String(f.key),
        label: String(f.label || f.key),
        help: typeof meta.help === 'string' ? meta.help : undefined,
        value: capDisplayValues.value[f.key],
        defaultValue: capDefaults.value[f.key],
        control: String(f.kind || 'text'),
        folder: meta.folder ? String(meta.folder) : (meta.group ? String(meta.group) : ''),
        folderType: meta.folderType,
        folderGroup: meta.folderGroup,
        joinnext: !!meta.joinnext,
        nolabel: !!meta.nolabel,
        disablewhen: !!(meta.disablewhen || wired),
        wired,
        resettable: capDefaults.value[f.key] !== undefined,
        parmActions: parmActionsOfField(meta),
      })
    }
  } else if (props.panelMode === 'node') {
    // HDA 提升参数：包声明的 paramInterface 驱动，读写同一份 widgetValues
    for (const row of hdaParmRowsOf(subjectNode.value)) list.push(row)
    // 搜索过滤只由 HoudiniParamEditor 的布局器做一次，这里给全量可见行（双过滤会误杀命中 value 的行）
    for (const inp of nodeInputs.value.filter((r) => r.visible)) {
      const meta = (Array.isArray(inp.widget) ? inp.widget[1] : null) || {}
      const wired = isWired(inp.name)
      list.push({
        key: inp.name,
        label: inp.label + (inp.required ? ' *' : ''),
        help: inp.help || undefined,
        value: widgetVal(inp.name),
        defaultValue: inputDefault(inp),
        control: inp.controlKind || undefined,
        tempComponent: inp.tempComponent,
        props: inp.props,
        folder: inp.group ? String(inp.group) : (meta.folder ? String(meta.folder) : ''),
        folderType: meta.folderType,
        folderGroup: meta.folderGroup,
        joinnext: !!meta.joinnext,
        nolabel: !!meta.nolabel,
        disablewhen: !!(meta.disablewhen || wired),
        wired,
        resettable: inputDefault(inp) !== undefined,
        parmActions: inp.parmActions,
      })
    }
  }
  // Houdini Edit Parameter Interface 的备用参数（spare parms）：住本节点实例，排在内置参数之后
  if (props.panelMode === 'node' && subjectNode.value) {
    const wv = (subjectNode.value.data?.widgetValues || {}) as Record<string, unknown>
    for (const def of spareParams.value) list.push(spareParmRowOf(def, wv) as any)
  }
  // 表达式语言偏好：只改表达式输入框的占位提示；求值器仍只有受限 HScript 风格（见 houdini-parm-toolbar.ts）
  for (const p of list) {
    if (p.control === 'expression' || (p.props && typeof (p.props as any).placeholder === 'string' && String((p.props as any).placeholder).includes('表达式'))) {
      p.props = { ...(p.props || {}), placeholder: exprPlaceholderOf(exprLanguage.value) }
    }
  }
  return list
})

/** 包声明层（registerNode 的 parmInterface）：随节点定义表带来，最浅一层 */
const defParmInterface = computed<ParmInterface>(() => {
  void nodeDataRev.value
  const type = String(subjectNode.value?.type || '')
  if (!type) return {}
  return normalizeParmInterface(h6ShellAppearanceOf(type, subjectNode.value?.data)?.parmInterface || props.nodeDefs?.[type]?.parmInterface)
})
/** 类型级 HDA 定义（壳数据根 settings/hda-parm-interfaces.json）：同类型全部节点生效 */
const typeParmInterface = computed<ParmInterface>(() => {
  const type = String(subjectNode.value?.type || '')
  return normalizeParmInterface(type ? hdaTypeParmInterface(type) : undefined)
})
/** 节点实例覆盖：只住 data.parmInterface，按 Houdini 规则仅 hidden + spare 生效 */
const instanceParmInterface = computed<ParmInterface>(() => {
  void nodeDataRev.value
  return normalizeParmInterface(subjectNode.value?.data?.parmInterface, 'instance')
})
/** 编辑作用域：类型级 HDA 定义（默认，Houdini Edit Parameter Interface 主路径）/ 仅本节点实例 */
const ifaceScope = ref<'type' | 'instance'>('type')
const listParmInterface = computed<ParmInterface>(() => mergeParmInterfaces(defParmInterface.value, typeParmInterface.value))
const activeParmInterface = computed<ParmInterface>(() => (ifaceScope.value === 'type' ? typeParmInterface.value : instanceParmInterface.value))
const ifaceRejectError = ref('')
/** 三处共用同一棵参数树 + 同一份三层合并覆盖（包声明 → 类型级 HDA 定义 → 实例仅 hidden） */
const hpeParms = computed<HoudiniParm[]>(() => applyParmInterface(
  baseParmRows.value,
  mergeParmInterfacesByScope(defParmInterface.value, typeParmInterface.value, instanceParmInterface.value),
))
/** 「编辑参数界面」列表：按类型级有效顺序列出全部声明参数（含隐藏项，否则无法取消隐藏） */
const interfaceRows = computed(() => sortParmsByInterface(baseParmRows.value, listParmInterface.value))
const SPARE_TYPE_CHOICES: Array<{ id: SpareParamType; label: string; hint: string; glyph: string }> = [
  { id: 'number', label: '数值', hint: 'Number', glyph: '#' },
  { id: 'string', label: '字符串', hint: 'String', glyph: 'Aa' },
  { id: 'toggle', label: '开关', hint: 'Toggle', glyph: '◐' },
]
function spareTypeLabelOf(type: string): string {
  return SPARE_TYPE_CHOICES.find((t) => t.id === type)?.label || type
}
const spareDefaultPlaceholder = computed(() => {
  if (spareType.value === 'toggle') return '默认值：true / false'
  if (spareType.value === 'number') return '默认值：0'
  return '默认值：文本'
})
type IfacePreviewCell = { key: string; label: string; showLabel: boolean; control: string; text: string; on: boolean; disabled: boolean }
type IfacePreviewRow = { kind: 'folder'; key: string; label: string } | { kind: 'parm'; key: string; cells: IfacePreviewCell[] }
const ifacePreviewTitle = computed(() => panelTitle.value || '参数')
const ifacePreviewRows = computed<IfacePreviewRow[]>(() => {
  const rows: IfacePreviewRow[] = []
  const parms = hpeParms.value.filter((p) => p.key !== '__variant__')
  let curFolder = ''
  let buf: IfacePreviewCell[] = []
  const flush = () => {
    if (!buf.length) return
    rows.push({ kind: 'parm', key: buf.map((c) => c.key).join('+'), cells: buf })
    buf = []
  }
  for (const p of parms) {
    const folder = String(p.folder || '')
    if (folder !== curFolder) {
      flush()
      curFolder = folder
      if (folder) rows.push({ kind: 'folder', key: 'folder:' + folder, label: folder })
    }
    const raw = p.value !== undefined ? p.value : capDisplayValues.value[p.key]
    const text = raw === undefined || raw === null ? '' : typeof raw === 'boolean' ? (raw ? 'true' : 'false') : String(raw)
    buf.push({
      key: p.key,
      label: p.label,
      showLabel: !p.nolabel,
      control: String(p.control || 'text'),
      text,
      on: raw === true || raw === 'true' || raw === 1,
      disabled: !!(p.disablewhen || p.wired),
    })
    if (!p.joinnext) flush()
  }
  flush()
  return rows
})
function ifaceEntryOf(key: string): ParmLayoutOverride {
  return activeParmInterface.value.entries?.[key] || {}
}
function hasIface(it: ParmInterface): boolean {
  return !!(it.order || it.entries)
}
function patchParmInterface(next: ParmInterface): void {
  if (ifaceScope.value === 'type') {
    const type = String(subjectNode.value?.type || '')
    if (type) void saveHdaTypeParmInterface(type, next)
    return
  }
  const violations = instanceParmInterfaceViolations(next)
  if (violations.length) {
    ifaceRejectError.value = `实例级仅允许隐藏参数（hidden + spare），越权字段已拒绝：${violations.join('、')}`
    return
  }
  ifaceRejectError.value = ''
  const node = subjectNode.value
  if (node) emit('update-node-meta', String(node.id), { parmInterface: next })
}
const ifaceExported = ref('')
function onIfaceExport(): void {
  ifaceExported.value = formatParmInterfaceField(typeParmInterface.value)
}
function onIfaceMove(key: string, dir: -1 | 1): void {
  if (ifaceScope.value === 'instance') return
  patchParmInterface(moveParmInInterface(activeParmInterface.value, interfaceRows.value.map((p) => p.key), key, dir, ifaceScope.value))
}
function onIfaceToggle(key: string, field: 'nolabel' | 'joinnext' | 'hidden'): void {
  patchParmInterface(setParmOverride(activeParmInterface.value, key, { [field]: !ifaceEntryOf(key)[field] }, ifaceScope.value))
}
function onIfaceField(e: Event, key: string, field: 'label' | 'folder'): void {
  const raw = String((e.target as HTMLInputElement | null)?.value || '')
  patchParmInterface(setParmOverride(activeParmInterface.value, key, { [field]: raw }, ifaceScope.value))
}
function onIfaceResetAll(): void {
  patchParmInterface({})
}
// 类型级定义变了（任一入口），上次导出的字段文本就过期了
watch(typeParmInterface, () => { ifaceExported.value = '' })
watch(ifaceScope, () => { ifaceRejectError.value = '' })

function onHpeSet(key: string, val: unknown): void {
  if (key === '__variant__') { onVariantPick(String(val || '')); return }
  // 备用参数：直接落本节点 widgetValues（蓝图引用也不映射到提升口）
  if (spareParams.value.some((d) => d.key === key)) {
    const id = subjectNode.value?.id
    if (id != null) writeWidget(String(id), key, val)
    return
  }
  if (activeCapPanel.value) {
    const id = capTargetId.value
    if (id) writeWidget(String(id), key, val)
  } else setWidgetVal(key, val)
}

/** 分组数 > 1 才出「全部折叠/展开」（ComfyUI CollapseToggleButton 的 show 判据同款） */
const sectionCount = computed(() => (hasParamSection.value ? 1 : 0))
const allCollapsed = computed(() => collapsed.value.params)
function toggleAllSections(): void {
  collapsed.value = { nodeview: false, params: !allCollapsed.value }
}

const nodeColor = computed(() => String(subjectNode.value?.data?.color || ''))
const typeColor = computed(() => {
  try { return String(getNodeCapability(subjectNode.value?.type)?.canvas?.color || '') } catch { return '' }
})
const bypassOn = computed(() => subjectNode.value?.data?.bypass === true)
function pickColor(c: string): void {
  if (subjectNode.value) emit('update-node-color', subjectNode.value.id, c)
}
function resetColor(): void {
  if (subjectNode.value) emit('update-node-color', subjectNode.value.id, typeColor.value)
}
// null = 清掉自定义色回默认皮肤；写口与画布浮窗那颗「节点」排同一处（onSetNodeBgColor）。
const nodeBgColor = computed(() => String(subjectNode.value?.data?.bgColor || ''))
function pickBgColor(c: string): void {
  if (subjectNode.value) emit('update-node-bg', subjectNode.value.id, c)
}
function resetBgColor(): void {
  if (subjectNode.value) emit('update-node-bg', subjectNode.value.id, null)
}

// ─── 节点形状面板（Houdini 图3 常见做法：36 形状平铺成网格，点选落 data.shape） ───
// 当前生效形状 = 手动覆写优先，没覆写就显示类型默认（与渲染层 shapeForNodeType 同一口径）
const nodeShape = computed(() => {
  const n = subjectNode.value
  if (!n) return ''
  return shapeForNodeType(n.type, (n.data as any)?.shape || h6ShellAppearanceOf(n.type, n.data)?.shape)
})
// 每颗形状按钮的 SVG polygon points：直接取 Houdini 真 outline（原生 uniform 坐标
// x∈0..1 / y∈0..0.3 同尺度），按同一像素比例缩放进 24×24 并垂直居中（牌高 = 24×0.3=7.2）。
// 旧版把 y 当 0..1 乘满 24 ⇒ 扁牌被拉成正方形，与画布实牌不符。
const SHAPE_ICON_SIZE = 24
const SHAPE_ICON_Y0 = (SHAPE_ICON_SIZE - 0.3 * SHAPE_ICON_SIZE) / 2
const shapeIcons = NODE_SHAPE_NAMES.map((name) => {
  const pts = (NODE_SHAPES[name]?.outline || [])
    .map(([x, y]) => `${(x * SHAPE_ICON_SIZE).toFixed(2)},${(SHAPE_ICON_Y0 + y * SHAPE_ICON_SIZE).toFixed(2)}`)
    .join(' ')
  return { name, points: pts }
})
function pickShape(name: string): void {
  if (subjectNode.value) emit('update-node-shape', subjectNode.value.id, name)
}
function resetShape(): void {
  if (subjectNode.value) emit('update-node-shape', subjectNode.value.id, null)
}

// 能不能进 = subgraphEnterDetail 一处判（画布双击/右键与这颗按钮问的是同一件事）；detail 直接复用它 —— 不另拼一份（两处各拼迟早一份带 blueprintId 一份不带）
const subgraphOverview = computed(() => {
  const n = subjectNode.value
  if (!n) return null
  const detail = subgraphEnterDetail(n) as {
    subgraph?: { inputs?: unknown[]; outputs?: unknown[]; nodes?: unknown[] }
    blueprintId?: string
    blueprintName?: string
  } | null
  if (!detail) return null
  const sub = detail.subgraph || {}
  const portNames = (list: unknown[] | undefined) =>
    (list || []).map((p: any) => String(p?.label || p?.name || p?.id || '')).filter(Boolean)
  return {
    isRef: !!detail.blueprintId,
    name: detail.blueprintName || '',
    nodeCount: Array.isArray(sub.nodes) ? sub.nodes.length : 0,
    inNames: portNames(sub.inputs),
    outNames: portNames(sub.outputs),
    version: Number(n.data?.bpVersion || (sub as Record<string, unknown>).version || 1),
    upgrade: n.data?.bpUpgrade ? String(n.data.bpUpgrade.changes || '').split(',').join('；') : '',
    detail,
  }
})
function enterSubgraphFromPanel(): void {
  if (!subgraphOverview.value) return
  window.dispatchEvent(new CustomEvent('alpha-enter-subgraph', { detail: subgraphOverview.value.detail }))
}

// ─── 信息页: 说明（Markdown 子集共享映射）+ 输入/输出简表 ────────────────
const infoHelpText = computed(() => {
  const n = subjectNode.value
  if (!n) return ''
  const def = props.nodeDefs?.[n.type as string]
  let cap: any = null
  try { cap = getNodeCapability(n.type) } catch { cap = null }
  // 三处同源（C04）：节点所在类型 + def → 完整帮助（用途/参数/输入输出/例子）；def 无四段结构时由目录兜底
  return nodeHelpOf(String(n.type || ''), def) || nodeHelpOf(String(n.type || ''), cap)
})
const infoIo = computed(() => {
  const n = subjectNode.value
  const empty = { inputs: [] as Array<{ name: string; type: string }>, outputs: [] as Array<{ name: string; type: string }> }
  if (!n) return empty
  let cap: any = null
  try { cap = getNodeCapability(n.type) } catch { cap = null }
  const def: any = props.nodeDefs?.[n.type as string] || null
  const inputs: Array<{ name: string; type: string }> = []
  const seen = new Set<string>()
  const pushIn = (name: string, type: string) => { if (!name || seen.has(name)) return; seen.add(name); inputs.push({ name, type }) }
  if (cap?.canvas?.widgets) {
    for (const [name, w] of Object.entries<any>(cap.canvas.widgets)) {
      const meta = Array.isArray(w) ? w[1] : null
      pushIn(name, String(meta?.widget_type || (Array.isArray(w) && typeof w[0] === 'string' ? w[0] : '') || 'STRING'))
    }
  }
  if (cap?.canvas?.ports?.input) {
    for (const [name, p] of Object.entries<any>(cap.canvas.ports.input)) pushIn(name, String(p?.type || 'STRING'))
  }
  if (def?.input) {
    for (const [name, spec] of Object.entries<any>(def.input.required || {})) pushIn(name, String(spec?.[1]?.widget_type || 'STRING'))
    for (const [name, spec] of Object.entries<any>(def.input.optional || {})) pushIn(name, String(spec?.[1]?.widget_type || 'STRING'))
  }
  const outputs: Array<{ name: string; type: string }> = []
  const seenO = new Set<string>()
  const pushOut = (name: string, type: string) => { if (!name || seenO.has(name)) return; seenO.add(name); outputs.push({ name, type }) }
  if (cap?.canvas?.ports?.output) {
    for (const [name, p] of Object.entries<any>(cap.canvas.ports.output)) pushOut(name, String(p?.type || 'STRING'))
  }
  if (Array.isArray(def?.output) && Array.isArray(def?.output_name)) {
    def.output.forEach((t: string, i: number) => pushOut(String(def.output_name[i] ?? 'out' + i), String(t)))
  }
  return { inputs, outputs }
})
// 信息页字段字典：节点定义/能力包声明了哪个已登记 Schema 的端口（如 wq.alpha）就列哪个 Schema；
// 血缘取该节点最近一次输出载体上的不可枚举链，未运行/无记录时 lineage=null（界面如实说尚未运行）
const infoFieldDictionaries = computed(() => {
  const n = subjectNode.value
  if (!n || props.panelMode !== 'node') return []
  let cap: any = null
  try { cap = getNodeCapability(n.type) } catch { cap = null }
  const def: any = props.nodeDefs?.[n.type as string] || null
  return fieldDictionariesOfNode({
    def,
    capability: cap,
    outputs: n.id ? outputsOf(String(n.id)) : null,
  })
})

/** Markdown 子集块 → VNode 的小宿主（md-lite 的共享映射只产 VNode 数组，模板里要点开渲染）。
 *  与 HelpTip 同一份映射、不同类名前缀（rsp-help）—— 不为信息页再写第二份 md 渲染。 */
const MdText = defineComponent({
  name: 'MdText',
  props: { blocks: { type: Array as PropType<MdBlock[]>, default: () => [] }, cls: { type: String, default: 'rsp-help' } },
  setup(p) {
    return () => h('div', { class: p.cls }, mdToVNodes(p.blocks, p.cls))
  },
})
</script>

<template>
  <SidePanel
    class="right-side-panel"
    side="right"
    :storage-key="PANEL_WIDTH_KEY"
    :default-width="320"
    :min-width="240"
    :max-width="640"
    grip-class="rsp-resizer"
    label="调整属性栏宽度"
  >
    <BoardShell :footer="panelFooter" :footer-title="panelFooter">
      <!-- 芯片 = 与画布瓦片 / 应用态页签**同一枚**（surface="rsp"）：圆底 + 字形 + 运行进度环。
           这一排从前只有文字，是用户点的"图标跟节点模式不一样"的第三处落点。 -->
      <template #lead>
        <NodeChip
          v-if="headerType && !editingTitle"
          :type="headerType"
          :icon-key="headerIconKey"
          :node="(subjectNode as any)"
          surface="rsp"
        />
      </template>
      <template #title>
        <span v-if="headerAbsName" class="rsp-title-abs" :title="'绝对名（英文节点 ID）'">{{ headerAbsName }}</span>
        <input
          v-if="editingTitle && subjectNode"
          class="rsp-title-input"
          :style="panelFrameStyle('radius')"
          :value="titleDraft"
          @keyup.enter="commitTitle"
          @keyup.esc="cancelTitle"
          @blur="commitTitle"
          @input="titleDraft = ($event.target as HTMLInputElement).value"
        />
        <!-- ✏ 铅笔与 × 关闭 2026-11-03 用户点名撤掉：改名已经能双击，那颗笔是重复入口；
             面板的关闭不在这里做。 -->
        <PanelFrameTitle
          v-else
          class="rsp-title"
          :title="panelMode === 'node' && subjectNode ? '单击编辑标题' : ''"
          @click="startEditTitle"
        >{{ panelTitle }}</PanelFrameTitle>
      </template>
      <!-- ③ 接口圆点在标题栏：用户原话「扇形菜单会遮挡住，导致看不清……从上面拖动不会遮挡」；顶部最多四颗（四大类），哪一类有输入进来就显示哪一颗，不写「输入」二字；组件本体仍在 PortBusPanel —— 浮窗那一屏挂的是同一份，不写第二套。 -->
      <template #actions>
        <PortBusPanel
          v-if="panelMode === 'node' && subjectNode && !editingTitle"
          class="rsp-header-bus"
          :node="subjectNode"
          :def="panelDefOf"
          :nodes="props.nodes"
          :node-defs="props.nodeDefs"
          :edges="ui.edges"
          :connect-port="props.connectPort"
          :can-connect-port="props.canConnectPort"
          :can-connect-port-silent="props.canConnectPortSilent"
          :disconnect-port="props.disconnectPort"
        />
      </template>

      <!-- 页签吃规范件 .azb__tabs / .azb__tab（与各板同一副页签），rsp-* 只作认人的钩子 -->
      <template #strip>
        <!-- Houdini Parameter Editor 工具栏第 2 件（节点类型）与末件（节点帮助）：
             图标芯片在 #lead、名称框在 #title、搜索在下方搜索行，与 parms.txt:252-287 同序 -->
        <div v-if="panelMode === 'node' && subjectNode" class="rsp-houdini-toolbar" data-parm-toolbar>
          <span class="rsp-houdini-toolbar__type">{{ subjectNode.type }}</span>
          <div class="rsp-houdini-toolbar__tools">
            <!-- parms.txt:252-287 顺序：齿轮 → Info → 表达式语言 →（搜索）→ 帮助 -->
            <div class="rsp-parm-menu">
              <button
                type="button"
                class="azb__btn an-control-btn rsp-houdini-toolbar__btn rsp-parm-menu__btn"
                data-shell-control="button"
                data-parm-gear
                title="齿轮菜单（参数界面 / 预设 / 删除脚本）"
                aria-label="齿轮菜单"
                aria-haspopup="menu"
                :aria-expanded="openMenu === 'gear'"
                @click.stop="toggleMenu('gear')"
              >⚙</button>
              <div v-if="openMenu === 'gear'" Broadcast class="rsp-parm-menu__pop" role="menu" data-parm-gear-menu @click.stop>
                <button
                  v-for="item in visibleGearItems"
                  :key="item.id"
                  type="button"
                  class="azb__btn an-control-btn rsp-parm-menu__item"
                  data-shell-control="button"
                  role="menuitem"
                  :data-parm-gear-item="item.id"
                  :title="item.hint"
                  @click="openGearDialog(item.id)"
                >{{ item.label }}</button>
              </div>
            </div>
            <button
              type="button"
              class="azb__btn an-control-btn rsp-houdini-toolbar__btn"
              data-shell-control="button"
              data-parm-info
              title="节点信息（与网络里中键同一扇小窗）"
              aria-label="节点信息"
              @click="onParmInfoClick"
            >ⓘ</button>
            <div class="rsp-parm-menu">
              <button
                type="button"
                class="azb__btn an-control-btn rsp-houdini-toolbar__btn rsp-parm-menu__btn"
                data-shell-control="button"
                data-expr-language
                :data-expr-language-value="exprLanguage"
                :title="exprLanguageHint(exprLanguage)"
                :aria-label="'表达式语言：' + exprLanguageLabel(exprLanguage)"
                aria-haspopup="menu"
                :aria-expanded="openMenu === 'lang'"
                @click.stop="toggleMenu('lang')"
              >{{ exprLanguageShort(exprLanguage) }}</button>
              <div v-if="openMenu === 'lang'" class="rsp-parm-menu__pop" role="menu" data-expr-language-menu @click.stop>
                <button
                  type="button"
                  class="azb__btn an-control-btn rsp-parm-menu__item"
                  data-shell-control="button"
                  role="menuitemradio"
                  data-expr-lang="hscript"
                  :aria-checked="exprLanguage === 'hscript'"
                  :title="exprLanguageHint('hscript')"
                  @click="pickExprLanguage('hscript')"
                >{{ exprLanguage === 'hscript' ? '✓ ' : '' }}HScript</button>
                <button
                  type="button"
                  class="azb__btn an-control-btn rsp-parm-menu__item"
                  data-shell-control="button"
                  role="menuitemradio"
                  data-expr-lang="python"
                  :aria-checked="exprLanguage === 'python'"
                  :title="exprLanguageHint('python')"
                  @click="pickExprLanguage('python')"
                >{{ exprLanguage === 'python' ? '✓ ' : '' }}Python（仅记录偏好）</button>
              </div>
            </div>
            <button
              type="button"
              class="azb__btn an-control-btn rsp-houdini-toolbar__btn"
              data-shell-control="button"
              title="节点说明"
              aria-label="节点说明"
              @click="activeTab = 'info'"
            >?</button>
          </div>
          <div v-if="openMenu" class="rsp-parm-menu__backdrop" data-parm-menu-backdrop @click="closeMenus"></div>
        </div>
        <!-- T6：右栏顶部 HDA 预览舞台（通用控件编排；停靠槽默认隐藏、拖动显形吸附） -->
        <div v-if="hasAppPreview" class="rsp-stage" data-rsp-hda-stage>
          <div class="rsp-stage__head">
            <span class="rsp-stage__name">HDA 预览</span>
            <label class="rsp-stage__scale">
              缩放
              <input
                type="range"
                min="0.6"
                max="1.6"
                step="0.05"
                data-rsp-stage-scale
                :value="stageScale"
                @input="onStageScaleInput"
              />
              <span>{{ Math.round(stageScale * 100) }}%</span>
            </label>
            <label class="rsp-stage__guide">
              <input type="checkbox" data-rsp-stage-guide :checked="stageGuide" @change="onToggleGuide" />
              九宫格参考
            </label>
          </div>
          <ControlStage
            :placed="placedControls"
            :template="CONTROL_STAGE_TEMPLATE"
            :selected-id="selectedControlId"
            :scale="stageScale"
            :guide="stageGuide"
            :style-label="stageStyleLabel"
            @select="onControlSelect"
            @reorder="onControlReorder"
            @move="onControlMove"
            @resize="onControlResize"
            @add="onControlAdd"
            @add-style="onStageAddStyle"
          />
        </div>
        <div v-if="tabs.length" class="azb__tabs rsp-tabs">
          <button
            v-for="tab in tabs"
            :key="tab.value"
            type="button"
            class="azb__tab an-control-btn rsp-tab"
            data-shell-control="button"
            :class="{ 'is-on': activeTab === tab.value }"
            @click="activeTab = tab.value"
          >{{ tab.label }}</button>
        </div>
        <!-- 搜索行与左栏同一枚共享行（.azb__searchrow）：内衬/间距只此一处；搜索件本体仍是注册表 AnSearch —— 旧版把私有盒子套在它的根上（盒套盒）；与左栏长两种样子。住在 strip 里不跟正文滚。 -->
        <PanelFrameSearchRow v-if="showParamSearch" class="azb__searchrow rsp-search-row">
          <AnSearch
            v-model="searchQuery"
            class="azb__search rsp-search"
            placeholder="搜索参数…"
            aria-label="搜索参数"
          />
          <PanelFrameActionButton
            v-if="sectionCount > 1"
            type="button"
            class="azb__btn an-control-btn rsp-header-action"
            data-shell-control="button"
            :title="allCollapsed ? '全部展开' : '全部折叠'"
            @click="toggleAllSections"
          >{{ allCollapsed ? '全部展开' : '全部折叠' }}</PanelFrameActionButton>
        </PanelFrameSearchRow>
      </template>

      <!-- 内容区 -->
      <div class="rsp-content">
      <!-- T6 外观页：选样式 + 选中后进参数页；顶部舞台承接从这里（或工作台控件库）拖入的控件 -->
      <div v-if="activeTab === 'style' && hasAppPreview" class="rsp-style-pane" data-rsp-style-pane>
        <div v-if="styleTargetBlock" class="rsp-style-block">
          <div class="rsp-section-head">
            <span class="rsp-section-label">外观样式</span>
            <select v-model="styleTargetType" class="azb__select rsp-style-select" data-rsp-style-block-select>
              <option v-for="b in appearancePreview!.blocks.filter((x) => isCanonicalAppearanceBlock(x.type))" :key="b.type" :value="b.type">{{ b.label }}</option>
            </select>
          </div>
          <div class="rsp-style-sources" data-rsp-style-sources>
            <span class="rsp-style-sources__name">样式拖到上方舞台套用</span>
            <button
              type="button"
              class="azb__btn"
              draggable="true"
              data-rsp-style-preset="light"
              @dragstart="onStyleChipDrag($event, 'preset', 'light')"
              @click="applyStyleTheme('light')"
            >DeepSeek 亮</button>
            <button
              type="button"
              class="azb__btn"
              draggable="true"
              data-rsp-style-preset="dark"
              @dragstart="onStyleChipDrag($event, 'preset', 'dark')"
              @click="applyStyleTheme('dark')"
            >DeepSeek 暗</button>
            <button
              v-for="tpl in styleTemplates"
              :key="tpl.id"
              type="button"
              class="azb__btn"
              draggable="true"
              :data-rsp-style-template="tpl.id"
              @dragstart="onStyleChipDrag($event, 'template', tpl.id)"
              @click="applyStyleTemplate(tpl.id)"
            >{{ tpl.name }}</button>
            <span v-if="styleDropStatus" class="rsp-style-sources__status" data-rsp-style-status>{{ styleDropStatus }}</span>
          </div>
          <AppearanceStudio
            ref="appearanceStudioRef"
            :key="styleTargetBlock.type"
            :block-type="styleTargetBlock.type"
            :block-label="styleTargetBlock.label"
            :value="styleTargetBlock.blockAppearance ?? null"
            @update="onBlockAppearanceUpdate"
            @template-saved="refreshStyleTemplates"
          />
        </div>
      </div>
        <div v-if="!hasAppPreview && appearanceStatusNotice" class="rsp-app-preview__notice rsp-app-preview__notice--standalone" data-hda-appearance-notice>{{ appearanceStatusNotice }}</div>
      <!-- 宿主自带内容 (board/app 模式经 #content 槽注入, 保 renderer / node-event 原样) -->
      <slot name="content" :tab="activeTab"></slot>
      <template v-if="!$slots.content">
      <!-- ✅ 统一能力包字段渲染 (节点能力包 / 编辑态板块共用 CapabilityPanel; 应用态为只读卡片) -->
      <template v-if="(activeTab === 'appearance' || activeTab === 'parameters' || activeTab === 'board') && panelMode !== 'app'">
        <!-- 蓝图自有属性·外观预览页：只呈现这一个 HDA 的应用外观（单块真实 Board） -->
        <div
          v-if="activeTab === 'appearance' && hasAppPreview"
          ref="hdaAppearanceHost"
          v-bind="hdaAppearanceAttrs"
          class="rsp-app-preview"
          data-hda-app-preview
        >
          <div v-if="hdaAppearanceLabel" class="rsp-app-preview__profile" data-hda-appearance-label>{{ hdaAppearanceLabel }}</div>
          <div v-if="appearanceNotice" class="rsp-app-preview__notice" data-hda-appearance-notice>{{ appearanceNotice }}</div>
          <div
            v-for="b in appearancePreview!.blocks"
            :key="b.type"
            class="rsp-app-preview__block"
            :data-app-block="b.type"
          >
            <div class="rsp-app-preview__label">{{ b.label }}</div>
            <component :is="AppPreviewBlockHost" :block="b" />
            <div v-if="appearanceEditTargetId && isCanonicalAppearanceBlock(b.type)" class="rsp-appearance-mode" data-appearance-editor-mode>
              <button
                type="button"
                class="azb__btn"
                :class="{ 'is-active': appearanceEditorMode === 'four-layer' }"
                data-appearance-mode-four-layer
                @click="appearanceEditorMode = 'four-layer'"
              >四层编辑</button>
              <button
                type="button"
                class="azb__btn"
                :class="{ 'is-active': appearanceEditorMode === 'studio' }"
                data-appearance-mode-studio
                @click="appearanceEditorMode = 'studio'"
              >全量外观</button>
            </div>
            <AppearanceStudio
              v-if="appearanceEditTargetId && isCanonicalAppearanceBlock(b.type) && appearanceEditorMode === 'studio'"
              :block-type="b.type"
              :block-label="b.label"
              :value="b.blockAppearance ?? null"
              @update="onBlockAppearanceUpdate"
            />
            <BlockAppearanceEditor
              v-if="appearanceEditTargetId && isCanonicalAppearanceBlock(b.type) && appearanceEditorMode === 'four-layer'"
              :block-type="b.type"
              :block-label="b.label"
              :preset-id="b.presetId"
              :value="b.blockAppearance ?? null"
              @update="onBlockAppearanceUpdate"
            />
          </div>
        </div>
        <!-- 多选（node 模式）: ComfyUI 此场景按节点分节编辑，我们先诚实列出 + 说清单节点编辑未做 -->
        <div v-else-if="panelMode === 'node' && selectedNodes.length > 1" class="rsp-multisel" :style="panelFrameStyle('gap')">
          <div class="rsp-section-title">选中 {{ selectedNodes.length }} 个节点</div>
          <PanelFrameRow
            v-for="n in selectedNodes"
            :key="n.id"
            class="rsp-node-item"
          >
            <span class="rsp-node-type">{{ resolveNodeTitle(n) }}</span>
            <span class="rsp-node-id">{{ n.type }}</span>
          </PanelFrameRow>
          <div class="rsp-hint">属性栏暂支持单节点编辑 —— 点选其中一颗改它的参数</div>
        </div>

        <template v-else-if="panelMode === 'node' && rightNodeError">
          <!-- 报错节点：右侧属性栏同样显示统一错误视图（不再说“无输入”） -->
          <div class="rsp-nodeerror">
            <NodeErrorView :data="rightNodeError" />
          </div>
        </template>

        <template v-else>
        <!-- T7 默认参数页：未选中控件时 = 节点"!"页/应用模块同一 NodePagePanel（统一渲染入口） -->
        <div v-if="showUnifiedDefaultParam" class="rsp-unified-param" data-rsp-unified-param>
          <NodePagePanel :node="blueprintSelf!.node" embedded />
        </div>
        <!-- T6 参数页：选中控件时显示它的属性描述符表单（C4D 属性管理器式）；未选中回落默认参数 -->
        <div v-if="activeTab === 'parameters' && selectedControl && selectedControlType" class="rsp-control-params" data-rsp-control-params>
          <div class="rsp-section-title">控件参数 · {{ selectedControlType.label }}</div>
          <ControlInspector
            :type="selectedControlType"
            :placed="selectedControl"
            @update-props="onControlPropsPatch"
          />
        </div>
        <!-- Houdini 21 Parameter Editor 唯一渲染器：能力包 / object_info / 蓝图参数全部归一到
             同一棵 Folder 树与同一份行网格；作者只声明参数，不决定排版几何。 -->
        <div v-if="panelMode === 'node' && hasParamSection && !showUnifiedDefaultParam" class="rsp-section-head" @click="collapsed.params = !collapsed.params">
          <span class="rsp-section-chevron" :class="{ 'is-collapsed': collapsed.params }">▾</span>
          <span class="rsp-section-label">参数</span>
          <button
            v-if="resettableCount > 0"
            type="button"
            class="azb__btn azb__btn--icon an-control-btn rsp-iconbtn"
            data-shell-control="button"
            title="重置全部参数"
            aria-label="重置全部参数"
            @click.stop="resetAllParams"
          >↻</button>
        </div>
        <HoudiniParamEditor
          v-if="hpeParms.length && !showUnifiedDefaultParam"
          v-show="!collapsed.params"
          :parms="hpeParms"
          :values="capDisplayValues"
          :filter="panelMode === 'node' ? searchQuery : ''"
          @set="onHpeSet"
        />
        <!-- 合并节点入线清单（用户 2026-12-21：原版不在牌下画白框，清单住参数面板） -->
        <MergeInputPanel
          v-if="panelMode === 'node' && mergeInputs.length && !showUnifiedDefaultParam"
          v-show="!collapsed.params"
          :entries="mergeInputs"
        />
        <!-- 总线那几颗圆点在**标题栏**那一处（见 rsp-header），这里不再挂第二份：
             用户 2026-11-03 实拍「扇形菜单会遮挡住，导致看不清」⇒ 从栏底搬到顶部。 -->
        <!-- 空态两句话（ComfyUI 的 inputsNone / noneSearchDesc 同款措辞）:；搜过没命中 与 这一颗真没有输入，下一步动作相反，不许混成一句；⚠ 这一支**独立成 v-if**，不进上面那条 v-else 链: CapabilityPanel 内部按；searchQuery 把字段全过滤掉时它的 v-if 仍为真（预览互斥判据管不到搜索）；挂在链上就永远走不到这句「没有符合搜索条件的参数」；⚠ 有「节点内容」预览时**绝不出现** —— 预览就在它上面显示着；那时候说「无可配置参数」是界面说反话（2026-10-16 用户实拍点名的那句）。 -->
        <PanelFrameEmpty v-if="panelMode === 'node' && subjectNode && !hasParamSection && !rightNodeError && !showUnifiedDefaultParam" class="rsp-empty" :text="searchQuery ? '没有符合搜索条件的参数' : '无输入'" />
        <PanelFrameEmpty v-else-if="panelMode !== 'node' && !selectedBlock" class="rsp-empty" text="未选中任何板块" />
        </template>
      </template>

      <!-- 信息 -->
      <div v-if="activeTab === 'info'" class="rsp-info">
        <div class="rsp-section-title">{{ panelMode === 'node' ? '节点信息' : '板块信息' }}</div>
        <template v-if="panelMode === 'node' && subjectNode">
          <!-- B4：节点内容预览从参数页移到信息页（默认折叠），参数页只留固定规则的参数树 -->
          <div v-if="previewNode" class="rsp-nodeview">
            <div class="rsp-section-head" @click="collapsed.nodeview = !collapsed.nodeview">
              <span class="rsp-section-chevron" :class="{ 'is-collapsed': collapsed.nodeview }">▾</span>
              <span class="rsp-section-label">节点内容</span>
            </div>
            <div v-show="!collapsed.nodeview" class="rsp-nodeview__box">
              <NodeContent :node="previewNode" :is-running="ui.isRunning" preview />
            </div>
          </div>
          <table class="rsp-info-table">
            <tbody>
              <tr><td class="rsp-info-key">类型</td><td class="rsp-info-val">{{ subjectNode.type }}</td></tr>
              <tr><td class="rsp-info-key">ID</td><td class="rsp-info-val">{{ subjectNode.id }}</td></tr>
              <tr><td class="rsp-info-key">分类</td><td class="rsp-info-val">{{ nodeDefs?.[subjectNode.type as string]?.category || '—' }}</td></tr>
              <tr><td class="rsp-info-key">位置</td><td class="rsp-info-val">({{ Math.round(subjectNode.position?.x ?? 0) }}, {{ Math.round(subjectNode.position?.y ?? 0) }})</td></tr>
            </tbody>
          </table>
          <!-- 子图概览（2026-10-29 用户裁定「补全右侧属性栏的信息」）：容器节点在此多一段 ——；种类（实例子图 / 蓝图引用）、内部节点数、接口清单（连入/连出各叫什么名）；以及一颗「进入子图」（与画布双击/右键同一条路：subgraphEnterDetail 一处判）。 -->
          <template v-if="subgraphOverview">
            <div class="rsp-section-title rsp-section-title--sub">子图概览</div>
            <table class="rsp-info-table">
              <tbody>
                <tr><td class="rsp-info-key">名称</td><td class="rsp-info-val">{{ subgraphOverview.name || '—' }}</td></tr>
                <tr><td class="rsp-info-key">种类</td><td class="rsp-info-val">{{ subgraphOverview.isRef ? '蓝图引用' : '实例子图' }}</td></tr>
                <tr><td class="rsp-info-key">内部节点</td><td class="rsp-info-val">{{ subgraphOverview.nodeCount }}</td></tr>
                <tr v-if="subgraphOverview.isRef"><td class="rsp-info-key">版本</td><td class="rsp-info-val">v{{ subgraphOverview.version }}</td></tr>
                <tr v-if="subgraphOverview.upgrade"><td class="rsp-info-key">可升级</td><td class="rsp-info-val">{{ subgraphOverview.upgrade }}</td></tr>
              </tbody>
            </table>
            <template v-if="subgraphOverview.inNames.length">
              <div class="rsp-io-row" v-for="(nm, i) in subgraphOverview.inNames" :key="'sgi-' + i" :style="panelFrameStyle('gap')">
                <span class="rsp-io-name">{{ nm }}</span>
                <span class="rsp-io-type">连入</span>
              </div>
            </template>
            <template v-if="subgraphOverview.outNames.length">
              <div class="rsp-io-row" v-for="(nm, i) in subgraphOverview.outNames" :key="'sgo-' + i" :style="panelFrameStyle('gap')">
                <span class="rsp-io-name">{{ nm }}</span>
                <span class="rsp-io-type">连出</span>
              </div>
            </template>
            <button
              type="button"
              class="azb__btn an-control-btn rsp-subgraph-enter"
              data-shell-control="button"
              @click="enterSubgraphFromPanel"
            >进入子图 ↘</button>
          </template>
          <!-- 说明（ComfyUI 信息页 = NodeHelpContent，我们这颗问号的同一份文案走共享映射内联展开） -->
          <template v-if="infoHelpText">
            <div class="rsp-section-title rsp-section-title--sub">说明</div>
            <MdText :blocks="parseMd(infoHelpText)" cls="rsp-help" />
          </template>
          <!-- 输入/输出简表（能力包 canvas.ports/widgets 与 object_info 两处形状都认） -->
          <template v-if="infoIo.inputs.length">
            <div class="rsp-section-title rsp-section-title--sub">输入</div>
            <div v-for="io in infoIo.inputs" :key="'i-' + io.name" class="rsp-io-row" :style="panelFrameStyle('gap')">
              <span class="rsp-io-name">{{ io.name }}</span>
              <span class="rsp-io-type">{{ io.type }}</span>
            </div>
          </template>
          <template v-if="infoIo.outputs.length">
            <div class="rsp-section-title rsp-section-title--sub">输出</div>
            <div v-for="io in infoIo.outputs" :key="'o-' + io.name" class="rsp-io-row" :style="panelFrameStyle('gap')">
              <span class="rsp-io-name">{{ io.name }}</span>
              <span class="rsp-io-type">{{ io.type }}</span>
            </div>
          </template>
          <!-- TDM 字段字典（只读）：字段名/类型/是否必填逐列来自 Schema；另挂一行血缘（有输出才有记录） -->
          <template v-if="infoFieldDictionaries.length">
            <template v-for="dict in infoFieldDictionaries" :key="'dict-' + dict.schemaRef">
              <div class="rsp-section-title rsp-section-title--sub">字段字典 · {{ dict.schemaRef }}</div>
              <div class="rsp-dict-note" data-field-dictionary-note>{{ dict.fields.length }} 个字段 · 必填 {{ dict.requiredCount }} 个</div>
              <div class="rsp-dict-lineage" data-field-dictionary-lineage>{{ dict.lineage ? '血缘：' + dict.lineage.text : '血缘：尚未运行（无血缘记录）' }}</div>
              <div class="rsp-dict-fields" data-field-dictionary :data-field-dictionary-schema="dict.schemaRef">
                <div
                  v-for="f in dict.fields"
                  :key="f.name"
                  class="rsp-io-row rsp-dict-row"
                  :style="panelFrameStyle('gap')"
                  :data-field="f.name"
                  :data-field-type="f.type"
                  :data-required="f.required ? 'true' : 'false'"
                >
                  <span class="rsp-io-name">{{ f.name }}</span>
                  <span class="rsp-io-type">{{ f.type }}</span>
                  <span class="rsp-dict-req" :class="{ 'is-required': f.required }">{{ f.required ? '必填' : '可选' }}</span>
                </div>
              </div>
            </template>
          </template>
        </template>
        <template v-else-if="panelMode !== 'node' && selectedBlock">
          <table class="rsp-info-table">
            <tbody>
              <tr><td class="rsp-info-key">类型</td><td class="rsp-info-val">{{ (selectedBlock as any).blockType || '—' }}</td></tr>
              <tr><td class="rsp-info-key">ID</td><td class="rsp-info-val">{{ (selectedBlock as any).id }}</td></tr>
              <tr><td class="rsp-info-key">标题</td><td class="rsp-info-val">{{ (selectedBlock as any).title || '—' }}</td></tr>
            </tbody>
          </table>
        </template>
      </div>

      <!-- 节点列表 -->
      <div v-if="activeTab === 'nodes'" class="rsp-nodes">
        <div class="rsp-section-title">画布节点 ({{ nodes.length }})</div>
        <PanelFrameEmpty v-if="nodes.length === 0" class="rsp-empty" text="画布为空" />
        <PanelFrameRow
          v-for="n in nodes"
          :key="n.id"
          class="rsp-node-item"
          :class="{ 'rsp-node-item--selected': n.selected }"
        >
          <span class="rsp-node-type">{{ n.type }}</span>
          <span class="rsp-node-id">#{{ String(n.id).slice(-6) }}</span>
        </PanelFrameRow>
      </div>

      <!-- 设置（2026-10-16: 从抬头动作位升级为真 tab; 旧的「画布设置」假控件整块退役——
           真设置在 SettingsModal，这里只放**这一颗节点**的真设置: 颜色 + 忽略） -->
      <div v-if="activeTab === 'settings' && panelMode === 'node' && subjectNode" class="rsp-settings" :style="panelFrameStyle('gap')">
        <div class="rsp-section-title">节点设置</div>
        <div class="rsp-setting-block">
          <div class="rsp-setting-label">节点颜色</div>
          <div class="rsp-swatches">
            <button
              v-for="c in DEFAULT_COLORS"
              :key="c"
              type="button"
              class="azb__btn an-control-btn rsp-swatch"
              data-shell-control="button"
              :class="{ 'is-on': nodeColor.toLowerCase() === c }"
              :style="{ background: c }"
              :title="c"
              :aria-label="`节点颜色 ${c}`"
              @click="pickColor(c)"
            ></button>
            <button
              type="button"
              class="azb__btn an-control-btn rsp-swatch rsp-swatch--reset"
              data-shell-control="button"
              title="恢复类型默认色"
              aria-label="恢复类型默认色"
              @click="resetColor"
            >↺</button>
          </div>
        </div>
        <div class="rsp-setting-block">
          <!-- 双层颜色菜单第二排（2026-10-29 用户裁定「另一排调整个节点的颜色」）：
               与画布浮窗那颗「节点」排同一写口（update-node-bg → data.bgColor），null = 清色 -->
          <div class="rsp-setting-label">节点整体颜色</div>
          <div class="rsp-swatches">
            <button
              v-for="c in DEFAULT_COLORS"
              :key="'bg-' + c"
              type="button"
              class="azb__btn an-control-btn rsp-swatch"
              data-shell-control="button"
              :class="{ 'is-on': nodeBgColor.toLowerCase() === c }"
              :style="{ background: c }"
              :title="c"
              :aria-label="`节点整体颜色 ${c}`"
              @click="pickBgColor(c)"
            ></button>
            <button
              type="button"
              class="azb__btn an-control-btn rsp-swatch rsp-swatch--reset"
              data-shell-control="button"
              title="恢复默认底色"
              aria-label="恢复默认底色"
              @click="resetBgColor"
            >↺</button>
          </div>
        </div>
        <div class="rsp-setting-block">
          <div class="rsp-setting-label">节点形状</div>
          <!-- Houdini 图3 常见做法：形状平铺成网格，每颗按钮用 Houdini 真 outline 画图标；点选落 data.shape，↺ 清覆写回类型默认 -->
          <div class="rsp-shapes">
            <button
              v-for="s in shapeIcons"
              :key="s.name"
              type="button"
              class="azb__btn an-control-btn rsp-shape"
              data-shell-control="button"
              :class="{ 'is-on': nodeShape === s.name }"
              :title="s.name"
              :aria-label="`节点形状 ${s.name}`"
              @click="pickShape(s.name)"
            >
              <svg :viewBox="'0 0 ' + SHAPE_ICON_SIZE + ' ' + SHAPE_ICON_SIZE" aria-hidden="true">
                <polygon :points="s.points" />
              </svg>
            </button>
            <button
              type="button"
              class="azb__btn an-control-btn rsp-shape rsp-shape--reset"
              data-shell-control="button"
              title="恢复类型默认形状"
              aria-label="恢复类型默认形状"
              @click="resetShape"
            >↺</button>
          </div>
          <div class="rsp-setting-hint">形状是节点的外观语义；↺ 回到这个类型默认的形状</div>
        </div>
        <div class="rsp-setting-block">
          <div class="rsp-setting-row">
            <label class="rsp-setting-label">忽略此节点</label>
            <ToggleControl
              :model-value="bypassOn"
              @update:model-value="(v: string) => subjectNode && emit('toggle-node-bypass', subjectNode.id, v === 'true')"
            />
          </div>
          <div class="rsp-setting-hint">忽略后运行会跳过这一颗 —— 与画布浮窗那颗同一写口</div>
        </div>
      </div>
      </template>
      </div>
    </BoardShell>
  </SidePanel>
  <!-- Houdini 齿轮菜单三窗：编辑参数界面（备用参数）/ 预设 / 删除脚本 —— 挂 body 不被面板裁切 -->
  <Teleport to="body">
    <div v-if="gearDialog" class="rsp-parm-dialog-backdrop" data-parm-dialog-backdrop @click="gearDialog = ''">
      <div
        class="rsp-parm-dialog"
        :class="{ 'rsp-parm-dialog--iface': gearDialog === 'spare' }"
        role="dialog"
        aria-modal="true"
        :aria-label="gearDialog === 'spare' ? '编辑参数界面' : gearDialog === 'presets' ? '预设' : '删除脚本'"
        :data-parm-dialog="gearDialog"
        @click.stop
      >
        <template v-if="gearDialog === 'spare'">
          <div class="rsp-pif">
            <header class="rsp-pif-head">
              <div class="rsp-pif-head__title">
                <div class="rsp-parm-dialog__title">编辑参数界面 · {{ subjectNode?.data?.title || subjectNode?.data?.label || subjectNode?.type }}</div>
                <div class="rsp-parm-dialog__hint">左侧可用类型 · 中间已使用参数 · 右侧最终外形预览</div>
              </div>
              <div class="rsp-parm-iface-scope" data-parm-iface-scope-group>
                <span class="rsp-parm-dialog__hint">作用域</span>
                <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" :class="{ 'is-on': ifaceScope === 'type' }" data-shell-control="button" data-parm-iface-scope="type" :aria-pressed="ifaceScope === 'type'" title="写类型级 HDA 定义，同类型全部节点生效" @click="ifaceScope = 'type'">此类型全部节点</button>
                <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" :class="{ 'is-on': ifaceScope === 'instance' }" data-shell-control="button" data-parm-iface-scope="instance" :aria-pressed="ifaceScope === 'instance'" title="只改这一颗节点的 data.parmInterface" @click="ifaceScope = 'instance'">仅此节点实例</button>
              </div>
            </header>
            <div class="rsp-pif-statebar">
              <span class="rsp-parm-dialog__hint" data-parm-iface-state>当前层：包声明 {{ hasIface(defParmInterface) ? '有' : '无' }} · 类型级 HDA 定义 {{ hasIface(typeParmInterface) ? '已设' : '未设' }} · 节点实例覆盖 {{ hasIface(instanceParmInterface) ? '有' : '无' }}</span>
            </div>

            <div class="rsp-pif-body">
              <section class="rsp-pif-pane rsp-pif-pane--available" data-parm-iface-pane="available" aria-label="可用类型">
                <div class="rsp-pif-pane__head">
                  <span class="rsp-pif-pane__title">可用类型</span>
                  <span class="rsp-pif-pane__sub">Create Parameters</span>
                </div>
                <div class="rsp-pif-pane__scroll">
                  <div class="rsp-pif-type-list" role="listbox" aria-label="选择要新增的备用参数类型">
                    <button
                      v-for="t in SPARE_TYPE_CHOICES"
                      :key="t.id"
                      type="button"
                      class="azb__btn an-control-btn rsp-pif-type"
                      :class="{ 'is-on': spareType === t.id }"
                      data-shell-control="button"
                      :data-spare-type-choice="t.id"
                      :aria-pressed="spareType === t.id"
                      @click="spareType = t.id"
                    >
                      <span class="rsp-pif-type__glyph" aria-hidden="true">{{ t.glyph }}</span>
                      <span class="rsp-pif-type__text">
                        <span class="rsp-pif-type__name">{{ t.label }}</span>
                        <span class="rsp-pif-type__hint">{{ t.hint }}</span>
                      </span>
                    </button>
                  </div>
                  <div class="rsp-pif-subhead">新增备用参数 <span class="rsp-pif-pane__sub">Spare Parm</span></div>
                  <div class="rsp-pif-form">
                    <label class="rsp-pif-field">
                      <span class="rsp-pif-field__label">参数名</span>
                      <input v-model="spareName" class="rsp-parm-dialog__input" data-spare-name placeholder="字母、数字、下划线" aria-label="备用参数名" @keyup.enter="onAddSpare" />
                    </label>
                    <label class="rsp-pif-field">
                      <span class="rsp-pif-field__label">显示标签</span>
                      <input v-model="spareLabel" class="rsp-parm-dialog__input" data-spare-label placeholder="可空，默认同参数名" aria-label="备用参数标签" />
                    </label>
                    <label class="rsp-pif-field">
                      <span class="rsp-pif-field__label">默认值</span>
                      <input v-model="spareDefault" class="rsp-parm-dialog__input" data-spare-default :placeholder="spareDefaultPlaceholder" aria-label="备用参数默认值" />
                    </label>
                    <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn rsp-pif-add" data-shell-control="button" data-spare-add @click="onAddSpare">添加到节点</button>
                  </div>
                  <div v-if="spareError" class="rsp-parm-dialog__error" role="alert" data-spare-error>{{ spareError }}</div>
                  <div class="rsp-pif-pane__note">备用参数只加在当前节点实例上，随工作流保存。</div>
                </div>
              </section>

              <section class="rsp-pif-pane rsp-pif-pane--used" data-parm-iface-pane="used" aria-label="已使用参数">
                <div class="rsp-pif-pane__head">
                  <span class="rsp-pif-pane__title">已使用参数</span>
                  <span class="rsp-pif-pane__sub">Existing Parameters</span>
                  <span class="rsp-pif-pane__count">{{ interfaceRows.length + spareParams.length }}</span>
                </div>
                <div class="rsp-pif-pane__scroll">
                  <div class="rsp-parm-iface" data-parm-iface>
                    <div class="rsp-parm-dialog__hint" data-parm-iface-hint>
                      <template v-if="ifaceScope === 'type'">↑ / ↓ 调整顺序；标签与分组留空 = 用声明值（分组用「/」分多级）；改一次同类型全部节点生效。</template>
                      <template v-else>实例级仅能隐藏参数与新增备用参数；顺序、标签、分组请切到「此类型全部节点」修改。</template>
                    </div>
                    <div v-if="interfaceRows.length" class="rsp-parm-iface-list">
                      <div v-for="(p, idx) in interfaceRows" :key="p.key" class="rsp-parm-iface-row" :class="{ 'is-hidden': !!ifaceEntryOf(p.key).hidden }" :data-parm-iface-row="p.key">
                        <div class="rsp-parm-iface-row__head">
                          <span class="rsp-parm-iface-row__idx">{{ idx + 1 }}</span>
                          <code class="rsp-parm-iface-row__key">{{ p.key }}</code>
                          <span class="rsp-parm-iface-row__type">{{ spareTypeLabelOf(String(p.control || 'text')) === String(p.control || 'text') ? String(p.control || 'text').toUpperCase() : spareTypeLabelOf(String(p.control || 'text')) }}</span>
                          <span class="rsp-parm-iface-row__label-preview">{{ ifaceEntryOf(p.key).label || p.label }}</span>
                          <span class="rsp-parm-iface-row__spacer"></span>
                          <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn rsp-pif-iconbtn" data-shell-control="button" :data-parm-iface-move="`up:${p.key}`" :disabled="idx === 0 || ifaceScope === 'instance'" title="上移" aria-label="上移" @click="onIfaceMove(p.key, -1)">↑</button>
                          <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn rsp-pif-iconbtn" data-shell-control="button" :data-parm-iface-move="`down:${p.key}`" :disabled="idx === interfaceRows.length - 1 || ifaceScope === 'instance'" title="下移" aria-label="下移" @click="onIfaceMove(p.key, 1)">↓</button>
                          <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn rsp-parm-iface-toggle" data-shell-control="button" :data-parm-iface-toggle="`hidden:${p.key}`" :aria-pressed="!!ifaceEntryOf(p.key).hidden" title="在界面里隐藏这个参数" @click="onIfaceToggle(p.key, 'hidden')">{{ ifaceEntryOf(p.key).hidden ? '已隐藏' : '隐藏' }}</button>
                        </div>
                        <div class="rsp-parm-iface-row__fields">
                          <label class="rsp-parm-iface-field">
                            <span>标签</span>
                            <input class="rsp-parm-dialog__input rsp-parm-iface-row__input" :data-parm-iface-field="`label:${p.key}`" :value="ifaceEntryOf(p.key).label || ''" :placeholder="p.label" :aria-label="`${p.key} 显示标签`" :disabled="ifaceScope === 'instance'" @change="onIfaceField($event, p.key, 'label')" />
                          </label>
                          <label class="rsp-parm-iface-field">
                            <span>分组</span>
                            <input class="rsp-parm-dialog__input rsp-parm-iface-row__input" :data-parm-iface-field="`folder:${p.key}`" :value="ifaceEntryOf(p.key).folder || ''" :placeholder="p.folder || '根层'" :aria-label="`${p.key} 分组`" :disabled="ifaceScope === 'instance'" @change="onIfaceField($event, p.key, 'folder')" />
                          </label>
                          <div class="rsp-parm-iface-row__toggles">
                            <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn rsp-parm-iface-toggle" data-shell-control="button" :data-parm-iface-toggle="`nolabel:${p.key}`" :aria-pressed="!!ifaceEntryOf(p.key).nolabel" :disabled="ifaceScope === 'instance'" title="不显示标签" @click="onIfaceToggle(p.key, 'nolabel')">无标签</button>
                            <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn rsp-parm-iface-toggle" data-shell-control="button" :data-parm-iface-toggle="`joinnext:${p.key}`" :aria-pressed="!!ifaceEntryOf(p.key).joinnext" :disabled="ifaceScope === 'instance'" title="与下一个参数排在同一行" @click="onIfaceToggle(p.key, 'joinnext')">同行</button>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div v-else class="rsp-parm-dialog__hint rsp-pif-empty" data-parm-iface-empty>这颗节点没有可排布的声明参数。</div>
                  </div>
                  <div class="rsp-pif-subhead">备用参数 <span class="rsp-pif-pane__sub">Spare Parms</span><span class="rsp-pif-pane__count">{{ spareParams.length }}</span></div>
                  <div v-if="spareParams.length" class="rsp-parm-spare-list">
                    <div v-for="d in spareParams" :key="d.key" class="rsp-parm-spare-row" :data-spare-row="d.key">
                      <span class="rsp-parm-spare-row__label">{{ d.label }}</span>
                      <code class="rsp-parm-spare-row__key">{{ d.key }}</code>
                      <span class="rsp-parm-spare-row__type">{{ spareTypeLabelOf(d.type) }}</span>
                      <button
                        type="button"
                        class="azb__btn an-control-btn rsp-parm-dialog__btn"
                        data-shell-control="button"
                        :data-spare-remove="d.key"
                        :title="`删除备用参数 ${d.label}`"
                        @click="onRemoveSpare(d.key)"
                      >删除</button>
                    </div>
                  </div>
                  <div v-else class="rsp-parm-dialog__hint rsp-pif-empty" data-spare-empty>还没有备用参数。在左侧选择类型并填写后添加。</div>
                  <div v-if="hdaParmError" class="rsp-parm-dialog__error" role="alert" data-parm-iface-error>{{ hdaParmError }}</div>
                  <div v-if="ifaceRejectError" class="rsp-parm-dialog__error" role="alert" data-parm-iface-reject>{{ ifaceRejectError }}</div>
                </div>
              </section>

              <section class="rsp-pif-pane rsp-pif-pane--preview" data-parm-iface-pane="preview" aria-label="外形预览">
                <div class="rsp-pif-pane__head">
                  <span class="rsp-pif-pane__title">外形预览</span>
                  <span class="rsp-pif-pane__sub">Preview</span>
                </div>
                <div class="rsp-pif-pane__scroll">
                  <div class="rsp-pif-preview-frame" data-parm-iface-preview>
                    <div class="rsp-pif-preview-card">
                      <div class="rsp-pif-preview-card__title">{{ ifacePreviewTitle }}</div>
                      <div v-if="ifacePreviewRows.length" class="rsp-pif-preview-rows">
                        <template v-for="row in ifacePreviewRows" :key="row.key">
                          <div v-if="row.kind === 'folder'" class="rsp-pif-prev-folder">{{ row.label }}</div>
                          <div v-else class="rsp-pif-prev-row">
                            <span class="rsp-pif-prev-row__label">{{ row.cells[0].showLabel ? row.cells[0].label : '' }}</span>
                            <div class="rsp-pif-prev-row__cells" :style="{ gridTemplateColumns: `repeat(${row.cells.length}, minmax(0, 1fr))` }">
                              <div v-for="c in row.cells" :key="c.key" class="rsp-pif-prev-cell" :class="{ 'is-disabled': c.disabled }" :data-parm-preview-cell="c.key">
                                <span v-if="c.showLabel && row.cells.length > 1 && c.key !== row.cells[0].key" class="rsp-pif-prev-mini">{{ c.label }}</span>
                                <span v-if="c.control === 'toggle'" class="rsp-pif-prev-toggle" :class="{ 'is-on': c.on }"><span></span></span>
                                <span v-else-if="c.control === 'select'" class="rsp-pif-prev-box rsp-pif-prev-select">{{ c.text || '—' }}<span aria-hidden="true">▾</span></span>
                                <span v-else-if="c.control === 'textarea'" class="rsp-pif-prev-box rsp-pif-prev-box--area">{{ c.text }}</span>
                                <span v-else class="rsp-pif-prev-box">{{ c.text }}</span>
                              </div>
                            </div>
                          </div>
                        </template>
                      </div>
                      <div v-else class="rsp-parm-dialog__hint rsp-pif-empty">没有可预览的参数。</div>
                    </div>
                  </div>
                  <div class="rsp-pif-pane__note">预览按最终参数树实时渲染：顺序、标签、分组、隐藏、同行都已生效；实际面板样式由壳统一决定。</div>
                </div>
              </section>
            </div>

            <footer class="rsp-pif-foot">
              <div class="rsp-pif-foot__left">
                <button v-if="activeParmInterface.order || activeParmInterface.entries" type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" data-parm-iface-reset @click="onIfaceResetAll">{{ ifaceScope === 'type' ? '清除此类型的 HDA 定义' : '恢复声明布局' }}</button>
                <button v-if="ifaceScope === 'type'" type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" data-parm-iface-export :disabled="!hasIface(typeParmInterface)" title="生成可粘贴进节点包 registerNode 的 parmInterface 字段" @click="onIfaceExport">导出为包字段（固化进包）</button>
              </div>
              <div class="rsp-pif-foot__right">
                <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" data-parm-dialog-close @click="gearDialog = ''">完成</button>
              </div>
              <pre v-if="ifaceExported" class="rsp-parm-iface-export-text" data-parm-iface-export-text>{{ ifaceExported }}</pre>
            </footer>
          </div>
        </template>

        <template v-else-if="gearDialog === 'presets'">
          <div class="rsp-parm-dialog__title">预设 · {{ presetTypeKey }}</div>
          <div class="rsp-parm-dialog__hint">保存当前参数值为预设；同类型节点都能应用（存在本机浏览器存储）。</div>
          <div v-if="presetList.length" class="rsp-parm-preset-list">
            <div v-for="p in presetList" :key="p.name" class="rsp-parm-preset-row" :data-preset-row="p.name">
              <span class="rsp-parm-preset-row__name">{{ p.name }}</span>
              <span class="rsp-parm-preset-row__count">{{ Object.keys(p.values).length }} 项</span>
              <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" :data-preset-apply="p.name" @click="onApplyPreset(p.name)">应用</button>
              <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" :data-preset-delete="p.name" @click="onDeletePreset(p.name)">删除</button>
            </div>
          </div>
          <div v-else class="rsp-parm-dialog__hint" data-preset-empty>还没有预设。</div>
          <div class="rsp-parm-preset-add">
            <input v-model="presetName" class="rsp-parm-dialog__input" data-preset-name placeholder="预设名字" aria-label="预设名字" @keyup.enter="onSavePreset" />
            <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" data-preset-save @click="onSavePreset">保存当前参数为预设</button>
          </div>
          <div v-if="presetError" class="rsp-parm-dialog__error" role="alert" data-preset-error>{{ presetError }}</div>
          <div class="rsp-parm-dialog__foot">
            <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" data-parm-dialog-close @click="gearDialog = ''">关闭</button>
          </div>
        </template>

        <template v-else>
          <div class="rsp-parm-dialog__title">删除脚本 · {{ subjectNode?.data?.title || subjectNode?.data?.label || subjectNode?.type }}</div>
          <div class="rsp-parm-dialog__hint">{{ DELETE_SCRIPT_HINT }}</div>
          <textarea v-model="deleteScriptDraft" class="rsp-parm-dialog__input rsp-parm-dialog__script" data-delete-script rows="4" aria-label="删除脚本" placeholder="例如：ch('count') * 2 或 deletedCount + 1"></textarea>
          <div class="rsp-parm-dialog__foot">
            <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" data-delete-script-clear @click="deleteScriptDraft = ''">清空</button>
            <button type="button" class="azb__btn an-control-btn rsp-parm-dialog__btn" data-shell-control="button" data-delete-script-save @click="onSaveDeleteScript">保存脚本</button>
          </div>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 规范身份外观预设切换条：只做布局，按钮皮肤与配色全归壳 token */
/* 编辑参数界面 · Houdini 三栏结构（可用类型 / 已使用 / 外形预览）：只做版面，颜色与控件皮肤全走壳 token */
.rsp-parm-dialog--iface {
  width: min(1080px, calc(100vw - 48px));
  height: min(680px, calc(100dvh - 48px));
  max-height: calc(100dvh - 48px);
  overflow: hidden;
  padding: 0;
  gap: 0;
}
.rsp-pif { display: flex; flex-direction: column; min-height: 0; height: 100%; }
.rsp-pif-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-4, 16px);
  padding: 14px 18px 10px;
  border-bottom: 1px solid var(--an-divider);
}
.rsp-pif-head__title { display: flex; flex-direction: column; gap: var(--an-control-gap, 4px); min-width: 0; }
.rsp-pif-head__title .rsp-parm-dialog__title { font-size: 14px; }
.rsp-pif-statebar {
  padding: 6px 18px;
  background: var(--an-bg-soft);
  border-bottom: 1px solid var(--an-divider);
}
.rsp-pif-body {
  display: grid;
  grid-template-columns: 224px minmax(0, 1.25fr) minmax(0, 1.05fr);
  flex: 1;
  min-height: 0;
}
.rsp-pif-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--an-card); }
.rsp-pif-pane + .rsp-pif-pane { border-left: 1px solid var(--an-divider); }
.rsp-pif-pane__head { display: flex; align-items: baseline; gap: var(--an-control-gap-md, 8px); padding: 12px 14px 8px; }
.rsp-pif-pane__title { font: var(--an-font-caption); font-weight: 600; color: var(--an-card-foreground); }
.rsp-pif-pane__sub { font: var(--an-font-caption); color: var(--an-muted-foreground); opacity: 0.72; }
.rsp-pif-pane__count {
  margin-left: auto;
  padding: 0 7px;
  border-radius: var(--an-radius-pill, 999px);
  background: var(--an-bg-soft);
  font: var(--an-font-caption);
  line-height: 1.6;
  color: var(--an-muted-foreground);
}
.rsp-pif-pane__scroll { flex: 1; min-height: 0; overflow: auto; padding: 0 14px 14px; display: flex; flex-direction: column; gap: var(--an-space-25, .625rem); }
.rsp-pif-pane__note { font: var(--an-font-caption); color: var(--an-muted-foreground); line-height: 1.5; }
.rsp-pif-empty { padding: 12px 10px; border: 1px dashed var(--an-divider); border-radius: var(--an-radius-sm, 6px); text-align: center; }
.rsp-pif-subhead { display: flex; align-items: baseline; gap: var(--an-control-gap-sm, 6px); margin-top: 4px; font: var(--an-font-caption); font-weight: 600; color: var(--an-card-foreground); }
.rsp-pif-type-list { display: flex; flex-direction: column; gap: var(--an-control-gap, 4px); }
.rsp-pif-type {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: var(--an-space-25, .625rem);
  width: 100%;
  height: auto;
  padding: 7px 9px;
  border: 1px solid transparent;
  border-radius: var(--an-radius-sm, 6px);
  background: transparent;
  color: var(--an-card-foreground);
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.rsp-pif-type:hover { background: var(--an-bg-soft); }
.rsp-pif-type.is-on {
  background: color-mix(in srgb, var(--an-primary) 12%, transparent);
  border-color: color-mix(in srgb, var(--an-primary) 45%, transparent);
}
.rsp-pif-type__glyph {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: var(--an-radius-sm, 6px);
  background: var(--an-bg-soft);
  color: var(--an-muted-foreground);
  font-size: 12px;
  font-weight: 600;
}
.rsp-pif-type.is-on .rsp-pif-type__glyph { background: var(--an-primary); color: var(--an-primary-foreground, var(--an-card)); }
.rsp-pif-type__text { display: flex; flex-direction: column; gap: var(--an-space-0, .125rem); min-width: 0; }
.rsp-pif-type__name { font: var(--an-font-caption); font-weight: 600; line-height: 1.25; }
.rsp-pif-type__hint { font: var(--an-font-caption); font-size: 10px; color: var(--an-muted-foreground); line-height: 1.2; }
.rsp-pif-form { display: flex; flex-direction: column; gap: var(--an-control-gap-md, 8px); }
.rsp-pif-field { display: flex; flex-direction: column; gap: var(--an-control-gap, 4px); min-width: 0; }
.rsp-pif-field__label { font: var(--an-font-caption); color: var(--an-muted-foreground); }
.rsp-pif-field .rsp-parm-dialog__input { width: 100%; box-sizing: border-box; }
.rsp-pif-add { width: 100%; justify-content: center; margin-top: 2px; }
.rsp-parm-iface { display: flex; flex-direction: column; gap: var(--an-control-gap-md, 8px); border-top: 0; padding-top: 0; }
.rsp-parm-iface-list { display: flex; flex-direction: column; gap: var(--an-control-gap-sm, 6px); }
.rsp-parm-iface-row {
  display: flex;
  flex-direction: column;
  gap: var(--an-control-gap-md, 8px);
  min-height: 0;
  padding: 9px 10px;
  font: var(--an-font-caption);
  background: var(--an-bg-soft);
  border: 1px solid transparent;
  border-radius: var(--an-radius-sm, 6px);
}
.rsp-parm-iface-row.is-hidden { opacity: 0.62; }
.rsp-parm-iface-row__head { display: flex; align-items: center; gap: var(--an-control-gap-sm, 6px); min-width: 0; }
.rsp-parm-iface-row__idx {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: var(--an-card);
  color: var(--an-muted-foreground);
  font-size: 10px;
}
.rsp-parm-iface-row__key {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--an-card-foreground);
}
.rsp-parm-iface-row__type {
  flex: none;
  padding: 1px 6px;
  border: 1px solid var(--an-divider);
  border-radius: 999px;
  background: var(--an-card);
  color: var(--an-muted-foreground);
  font-size: 10px;
  line-height: 1.4;
}
.rsp-parm-iface-row__label-preview {
  flex: 1 1 46px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
  color: var(--an-muted-foreground);
}
.rsp-parm-iface-row__spacer { flex: 1 1 0; }
.rsp-parm-iface-row__fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--an-control-gap-md, 8px); align-items: end; }
.rsp-parm-iface-field { display: flex; flex-direction: column; gap: var(--an-control-gap, 4px); min-width: 0; font: var(--an-font-caption); color: var(--an-muted-foreground); }
.rsp-parm-iface-field input { width: 100%; min-width: 0; box-sizing: border-box; }
.rsp-parm-iface-row__toggles { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: var(--an-control-gap-sm, 6px); }
.rsp-parm-iface-toggle[aria-pressed='true'] {
  border-color: var(--an-primary) !important;
  color: var(--an-primary) !important;
  background: color-mix(in srgb, var(--an-primary) 10%, transparent) !important;
}
.rsp-parm-iface-scope { display: flex; flex-wrap: wrap; align-items: center; gap: var(--an-control-gap, 4px); }
.rsp-pif-iconbtn { min-width: 26px; padding: 2px 6px; }
.rsp-pif-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--an-control-gap-md, 8px);
  padding: 10px 18px;
  border-top: 1px solid var(--an-divider);
  background: var(--an-card);
}
.rsp-pif-foot__left { display: flex; flex-wrap: wrap; gap: var(--an-control-gap-sm, 6px); margin-right: auto; }
.rsp-pif-foot__right { display: flex; gap: var(--an-control-gap-sm, 6px); }
.rsp-parm-iface-export { display: flex; flex-direction: column; gap: var(--an-control-gap, 4px); }
.rsp-parm-iface-export-text {
  flex: 1 0 100%;
  margin: 0;
  padding: 6px 8px;
  max-height: 92px;
  overflow: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  white-space: pre;
  color: var(--an-card-foreground);
  background: var(--an-bg-soft);
  border-radius: var(--an-radius-2xs, 3px);
  box-sizing: border-box;
}
.rsp-pif-preview-frame {
  border: 1px solid var(--an-divider);
  border-radius: var(--an-radius-md, 6px);
  background: var(--an-card);
  overflow: hidden;
}
.rsp-pif-preview-card__title {
  padding: 9px 12px;
  border-bottom: 1px solid var(--an-divider);
  background: var(--an-bg-soft);
  font: var(--an-font-caption);
  font-weight: 600;
  color: var(--an-card-foreground);
}
.rsp-pif-preview-rows { display: flex; flex-direction: column; }
.rsp-pif-prev-folder {
  padding: 6px 12px;
  border-bottom: 1px solid var(--an-divider);
  background: var(--an-bg-soft);
  font: var(--an-font-caption);
  font-weight: 600;
  color: var(--an-muted-foreground);
}
.rsp-pif-prev-row {
  display: grid;
  grid-template-columns: 42% minmax(0, 1fr);
  align-items: center;
  gap: var(--an-space-25, .625rem);
  min-height: 32px;
  padding: 5px 12px;
  border-bottom: 1px solid var(--an-divider);
}
.rsp-pif-prev-row:last-child { border-bottom: 0; }
.rsp-pif-prev-row__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: var(--an-font-caption);
  color: var(--an-muted-foreground);
}
.rsp-pif-prev-row__cells { display: grid; align-items: center; gap: 6px; min-width: 0; }
.rsp-pif-prev-cell { display: flex; align-items: center; gap: 6px; min-width: 0; }
.rsp-pif-prev-cell.is-disabled { opacity: 0.55; }
.rsp-pif-prev-mini { flex: none; font: var(--an-font-caption); color: var(--an-muted-foreground); }
.rsp-pif-prev-box {
  flex: 1;
  min-width: 0;
  min-height: 24px;
  padding: 4px 8px;
  border: 1px solid var(--an-plate-border, var(--an-border));
  border-radius: 4px;
  background: var(--an-input, var(--an-bg-soft));
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  box-sizing: border-box;
}
.rsp-pif-prev-box--area { min-height: 46px; white-space: pre-wrap; }
.rsp-pif-prev-select { display: flex; justify-content: space-between; gap: 6px; color: var(--an-muted-foreground); }
.rsp-pif-prev-toggle {
  position: relative;
  flex: none;
  display: inline-flex;
  width: 32px;
  height: 18px;
  border: 1px solid var(--an-plate-border, var(--an-border));
  border-radius: 999px;
  background: var(--an-bg-soft);
  box-sizing: border-box;
}
.rsp-pif-prev-toggle span {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--an-muted-foreground);
  transition: left 0.12s ease;
}
.rsp-pif-prev-toggle.is-on {
  border-color: var(--an-primary);
  background: color-mix(in srgb, var(--an-primary) 22%, transparent);
}
.rsp-pif-prev-toggle.is-on span { left: 16px; background: var(--an-primary); }
@media (max-width: 1023px) {
  .rsp-pif-body { grid-template-columns: 190px minmax(0, 1fr); }
  .rsp-pif-pane--preview { grid-column: 1 / -1; border-left: 0; border-top: 1px solid var(--an-divider); max-height: 36vh; }
}
/* 外壳（表面 / 头 / 页签 / 正文滚动）归 BoardShell，宽度与把手归 SidePanel ——
   这一栏不再自画容器与拖拽条。留在这里的只有本栏独有的那几格。 */
.rsp-title-abs { flex: 0 0 auto; max-width: 52%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: var(--an-font-caption); color: var(--an-muted-foreground); margin-right: 6px; }
.rsp-title-input { width: 100%; min-width: 140px; font: var(--an-font-input); padding: 2px 6px; border: 1px solid var(--an-border); border-radius: 0; background: var(--an-input); color: var(--an-card-foreground); }
/* 按钮皮肤一律归壳：模板里的按钮都已挂壳按钮基类 azb__btn + an-control-btn（页签挂
   azb__tab + an-control-btn）并带 data-shell-control="button"；下面 rsp-* 只作布局 / 选中态 /
   特殊尺寸钩子，不再复写字体·颜色·背景·边框·圆角·内衬·悬停那一整套皮肤（第二套皮肤迟早漂移）。
   · .rsp-header-action：描边/底色/字色/悬停由壳按钮基类（及全局共享规则）承担，scoped 不再重写；
   · .rsp-tab：只定页签行高与居中，内衬/字号/选中态归 .azb__tab。 */
.rsp-tab { display: inline-flex; align-items: center; height: var(--azb-tab-h); }
/* 2026-10-21 用户裁定（「右侧菜单栏也一样是满的；满了还超出才显示滑条」）：这一栏改成纵向 flex —— 下面「节点内容」才能吃掉剩余高度，而不是被一个固定上限截断；内衬与滚动归壳的正文（.azb__body），这里不再写第二份，否则是双倍缩进 + 两根滚动条 */
.rsp-content { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.rsp-section-title { font: var(--an-font-caption); font-weight: 600; color: var(--an-muted-foreground); margin-bottom: 8px; }
.rsp-section-title--sub { margin-top: 12px; }
.rsp-empty { font: var(--an-font-caption); color: var(--an-muted-foreground); padding: 12px 0; text-align: center; }
/* 节点内容预览（仅信息页折叠区）：短内容按内容收，长内容内部滚，不包框 */
.rsp-nodeview { display: flex; flex-direction: column; min-height: 0; margin-bottom: 12px; }
.rsp-nodeview__box { max-height: min(56vh, 520px); overflow-y: auto; overflow-x: hidden; }
/* ：`.rsp-control*` 那套盒子整块退役 —— 参数行改吃注册表控件（`.alpha-widget*` / `.an-*`
   皮肤一处画盒子），这栏只保留行版面。留着旧规则就是第二份可漂移的长相。 */
/* ─── 2026-10-16 ComfyUI 化新增一组 ─────────────────────────────── */
/* 搜索行已搬进壳的 strip 并吃共享 .azb__searchrow（与左栏同一行同一内衬）；这里只留行与正文的间距。旧版 .rsp-search 把私有盒子套在 AnSearch 根上（盒套盒）；与左栏长两种样子 —— 形状归 widget 皮肤唯一一份，已整段撤掉 */
.rsp-search-row { margin-bottom: 6px; }
/* 分组头（Houdini folder 条）：几何与上下细分隔线归 ui-right-side-panel.css 的 Houdini 段，
   这里只留 chevron 与标签的字色/排布，不再写第二份 padding 与边框。 */
.rsp-section-label { font: var(--an-font-caption); font-weight: 600; color: var(--an-card-foreground); flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rsp-section-chevron { color: var(--an-card-foreground); transition: transform 0.15s ease; flex: 0 0 auto; }
.rsp-section-chevron.is-collapsed { transform: rotate(-90deg); }
/* 小图标钮（↻ 组级重置 / ↺ 行级重置）：皮肤骨架挂壳 azb__btn azb__btn--icon an-control-btn
   （字形居中 / 悬停 / 圆角 4px / 字形档归壳），这里只留「不参与收缩 + 方钮边长」两格版面，
   边长消费 --an-btn-icon-size（22px）。
   ⚠ 行级那颗仍挂 rsp-iconbtn--sm 作语义钩子，但不再写私有 20px 档（无对应控件 token）：
     两枚图标钮统一回 --an-btn-icon-size 一档。 */
.rsp-iconbtn {
  flex: 0 0 auto;
  width: var(--an-btn-icon-size);
  height: var(--an-btn-icon-size);
}
/* 多选列表 + 一句实话 */
.rsp-multisel { display: flex; flex-direction: column; }
.rsp-hint { font: var(--an-font-caption); color: var(--an-muted-foreground); padding: 8px 0; }
/* 设置页: 色板 6×2 网格（ComfyUI SetNodeColor 同款预设思路，色板共读 lib/node-groups） */
.rsp-settings { display: flex; flex-direction: column; }
.rsp-setting-block { margin-bottom: 12px; }
.rsp-setting-label { font: var(--an-font-caption); color: var(--an-card-foreground); margin-bottom: 6px; }
.rsp-setting-row { display: flex; align-items: center; justify-content: space-between; }
.rsp-setting-hint { font: var(--an-font-caption); color: var(--an-muted-foreground); margin-top: 6px; }
.rsp-swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: var(--an-control-gap-sm); }
/* 色板格：壳按钮基类给透明底 / 描边 / 光标 / 悬停；这里只留「满格宽、方钮无内衬、4px 圆角档」
   与选中外环 —— 每枚的底色仍是模板 :style="{ background: c }" 绑定的节点颜色（业务必需）。
   恢复默认那颗（rsp-swatch--reset）的透明底 / 居中 / 悬停字色同样归壳，不再单写。 */
.rsp-swatch {
  width: 100%;
  padding: 0;
  border-radius: var(--an-radius-2xs);
}
.rsp-swatch.is-on { outline: calc(var(--an-control-border-width) * 2) solid var(--an-primary); outline-offset: var(--an-control-border-width); }
/* 形状面板（Houdini 图3）：6 列网格，每格画 Houdini 真 outline；选中态与色板同一档 */
.rsp-shapes { display: grid; grid-template-columns: repeat(6, 1fr); gap: var(--an-control-gap-sm); }
/* 形状格：壳按钮基类给描边 / 底色 / 悬停 / 居中；这里只留格高（瓦片 24 + 间距 6 = 30px）、
   内衬收 3px、4px 圆角与选中外环；SVG 轮廓与 currentColor 填充是业务必需样式。
   恢复默认那颗（rsp-shape--reset）的字号 / 字色 / 悬停归壳，不再单写。 */
.rsp-shape {
  width: 100%;
  height: calc(var(--an-control-tile-size) + var(--an-control-gap-sm));
  padding: var(--an-control-btn-gap);
  border-radius: var(--an-radius-2xs);
}
.rsp-shape.is-on { outline: calc(var(--an-control-border-width) * 2) solid var(--an-primary); outline-offset: var(--an-control-border-width); }
.rsp-shape svg { width: 100%; height: 100%; }
.rsp-shape svg polygon { fill: currentColor; }
/* 子图概览那颗「进入子图」：壳按钮基类（azb__btn an-control-btn）给描边 / 圆角 / 底色 / 字色 / 悬停；
   这里只留「占满一行 + 上间距」（间距走 --an-control-gap-md）。 */
.rsp-subgraph-enter {
  display: flex;
  width: 100%;
  margin-top: var(--an-control-gap-md);
}
/* 信息页: 输入/输出简表 */
.rsp-io-row { display: flex; align-items: center; justify-content: space-between; font: var(--an-font-caption); padding: 2px 0; }

.rsp-io-name { color: var(--an-card-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rsp-io-type { color: var(--an-muted-foreground); flex: 0 0 auto; }
/* 信息页字段字典：只读行（字段名 + 类型 + 必填/可选），血缘/计数用弱化字 */
.rsp-dict-note { font: var(--an-font-caption); color: var(--an-muted-foreground); padding: 2px 0; }
.rsp-dict-lineage { font: var(--an-font-caption); color: var(--an-muted-foreground); padding: 2px 0 6px; overflow-wrap: anywhere; }
.rsp-dict-fields { display: flex; flex-direction: column; }
.rsp-dict-row { justify-content: flex-start; gap: var(--an-control-gap-sm); }
.rsp-dict-row .rsp-io-name { flex: 1 1 auto; }
.rsp-dict-req { flex: 0 0 auto; color: var(--an-muted-foreground); }
.rsp-dict-req.is-required { color: var(--an-primary); font-weight: 600; }
/* 信息页说明: md-lite 共享映射的 rsp-help 皮肤（与 alpha-help 浮层同结构不同前缀） */
.rsp-help { display: flex; flex-direction: column; gap: 6px; font: var(--an-font-caption); color: var(--an-card-foreground); }
.rsp-help__h { font-weight: 600; }
.rsp-help__h--2 { margin-top: 2px; }
.rsp-help__p { margin: 0; }
.rsp-help__list { display: flex; flex-direction: column; gap: 6px; }
.rsp-help__li { display: flex; gap: 6px; }
.rsp-help__bullet { color: var(--an-muted-foreground); flex: 0 0 auto; }
.rsp-help code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--an-input); border-radius: var(--an-radius-sm); padding: 0 4px; }
.rsp-info-table { width: 100%; border-collapse: collapse; font: var(--an-font-caption); }
.rsp-info-key { color: var(--an-muted-foreground); padding: 4px 8px 4px 0; }
.rsp-info-val { color: var(--an-card-foreground); }
.rsp-node-item { font: var(--an-font-caption); padding: 4px 8px; }
.rsp-node-item--selected { background: var(--an-bg-soft); }
.rsp-node-type { color: var(--an-card-foreground); }
.rsp-node-id { color: var(--an-muted-foreground); }
.rsp-stage {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-bottom: 1px solid var(--an-border);
}
.rsp-stage__head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
}
.rsp-stage__name { font-weight: 600; font-size: 12px; }
.rsp-stage__scale { display: inline-flex; align-items: center; gap: 6px; color: var(--an-muted-foreground); }
.rsp-stage__scale input[type="range"] { width: 64px; }
.rsp-stage__guide { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; color: var(--an-muted-foreground); }
.rsp-style-pane { padding: 6px 0; }
.rsp-style-sources {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
}
.rsp-style-sources__name { color: var(--an-muted-foreground); font-size: 11px; }
.rsp-style-sources__status { color: var(--an-muted-foreground); font-size: 11px; }
.rsp-style-select { margin-left: auto; font-size: 11px; }
.rsp-control-params { padding: 8px 0; border-bottom: 1px solid var(--an-border); }
.rsp-unified-param { padding: 4px 0; }
.rsp-appearance-mode { display: flex; padding: 4px 0; }
.rsp-appearance-mode button {
  margin-inline-end: 4px;
  padding: 3px 10px;
  background: var(--an-bg-soft);
  color: var(--an-muted-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  font: var(--an-font-caption);
  cursor: pointer;
}
.rsp-appearance-mode button.is-active {
  color: var(--an-card-foreground);
  border-color: var(--an-primary);
  font-weight: 600;
}
</style>
