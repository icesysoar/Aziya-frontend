<!--
  node-editor/RightSidePanel.vue — 节点编辑右面板的适配壳（ui-15 三套合一后的 thin adapter）
  ============================================================================
  本文件由同目录 RightSidePanel.ts 于 2026-10-18 改写为 SFC（h() 渲染 → 模板）。
  **行为与对外契约一字未改**：
    props: nodes / nodeDefs
    emits: update-node-title / update-widget / update-node-style / update-node-color /
           update-node-bg / toggle-node-bypass / close
  它把画布(CanvasPanel)的节点编辑右面板路由到统一组件 RightPanel.vue（panelMode='node'）——
  接点不变、行为由 RightPanel 统一承载，与 CapabilityPanel 的重复字段渲染已在 ui-15 消除。
  （2026-10-16 属性栏 ComfyUI 化新增后两枚: 设置页的节点颜色与忽略，落点都是
    useNodeOperations 的既有写口 onSetNodeColor / onToggleBypass，不新开写路径）
  帧外导入: canvas-panel.ts:32（原指 './RightSidePanel.ts'，同批一并改指本文件）
  ============================================================================
-->
<script setup lang="ts">
import RightPanel from './ui-RightPanel.vue'
interface RightNode { id: string; type?: string; selected?: boolean; data?: any; position?: any; [k: string]: any }

/**
 * Props 与原 defineComponent 逐字对齐。两枚默认值仍是工厂函数 —— 数组/对象默认值若共用同一个
 * 引用，多开几个面板就会互相污染（原实现写 `default: () => …` 正是为此）。
 */
interface PortConnection { source?: string; sourceHandle?: string; target?: string; targetHandle?: string }
type RightPanelAppPreview = {
  ok: boolean
  issues?: string[]
  presetId?: string
  blocks: Array<{ type: string; label: string; presetId: string; widgetValues?: Record<string, unknown>; blockAppearance?: unknown | null; parms?: any[] }>
}
type RightPanelBlueprintSelf = { node: RightNode; appPreview: RightPanelAppPreview | null }

const props = withDefaults(defineProps<{
  nodes?: RightNode[]
  nodeDefs?: Record<string, any>
  /** ⑤ 三条口子：起线 / 能不能起 / 断开，都是 CanvasPanel 现成的那两个函数本体 */
  connectPort?: (params: PortConnection) => void
  canConnectPort?: (params: PortConnection) => boolean
  /** 同一把闸的无声版（逐格高亮用；不给就只按角色+族判，会亮得比实际能落的多） */
  canConnectPortSilent?: (params: PortConnection) => boolean
  disconnectPort?: (nodeId: string, handleId: string, opts?: { bundle?: boolean }) => void
  /** 蓝图自有属性（外层选中 HDA / 下钻 HDA 未选内部节点）——必须原样转发给 RightPanel，否则真机右栏进不了舞台分支 */
  blueprintSelf?: RightPanelBlueprintSelf | null
  appPreview?: RightPanelAppPreview | null
  renderAppBlock?: (block: any, p: Record<string, unknown>) => unknown
}>(), { nodes: () => [], nodeDefs: () => ({}), blueprintSelf: null, appPreview: null, renderAppBlock: undefined })

/** emits 与 RightPanel 的事件逐一同名同签名（转发壳不发明新事件名、不改签名） */
const emit = defineEmits<{
  (e: 'update-node-title', id: string, title: string): void
  (e: 'update-widget', id: string, key: string, val: unknown): void
  (e: 'apply-variant', id: string, variantId: string): void
  (e: 'update-node-style', id: string, style: Record<string, unknown>): void
  /** 齿轮菜单：参数界面备用参数 / 删除脚本（节点 data 补丁） */
  (e: 'update-node-meta', id: string, patch: Record<string, unknown>): void
  (e: 'update-node-color', id: string, color: string): void
  // 那个函数落不进 emits，成了一个 fallthrough attr ⇒ 属性栏「节点整体颜色」那一格点了没反应
  // （发射面静态可查这条锁把它点数出来了：right-side-panel-adapter ②）。
  (e: 'update-node-bg', id: string, color: string | null): void
  (e: 'update-node-shape', id: string, shape: string | null): void
  (e: 'toggle-node-bypass', id: string, next: boolean): void
  (e: 'close'): void
}>()

/**
 * 六个转发壳。原实现是 h(RightPanel, { onUpdateNodeTitle: (...a) => emit('update-node-title', ...a) })，
 * 这里逐字搬成具名函数而非动态代理：emit 的事件名是**静态字符串**，写开才能被 vue-tsc 查到
 * （本仓一贯的「发射面静态可查」）。签名与 RightPanel.vue:81-90 逐个对齐，转发不丢参数。
 */
const onUpdateNodeTitle = (id: string, title: string) => emit('update-node-title', id, title)
const onUpdateWidget = (id: string, key: string, val: unknown) => emit('update-widget', id, key, val)
const onApplyVariant = (id: string, variantId: string) => emit('apply-variant', id, variantId)
const onUpdateNodeStyle = (id: string, style: Record<string, unknown>) => emit('update-node-style', id, style)
const onUpdateNodeMeta = (id: string, patch: Record<string, unknown>) => emit('update-node-meta', id, patch)
const onUpdateNodeColor = (id: string, color: string) => emit('update-node-color', id, color)
const onUpdateNodeBg = (id: string, color: string | null) => emit('update-node-bg', id, color)
const onUpdateNodeShape = (id: string, shape: string | null) => emit('update-node-shape', id, shape)
const onToggleNodeBypass = (id: string, next: boolean) => emit('toggle-node-bypass', id, next)
const onClose = () => emit('close')
</script>

<template>
  <RightPanel
    :nodes="props.nodes"
    :node-defs="props.nodeDefs"
    :connect-port="props.connectPort"
    :can-connect-port="props.canConnectPort"
    :can-connect-port-silent="props.canConnectPortSilent"
    :disconnect-port="props.disconnectPort"
    :blueprint-self="props.blueprintSelf"
    :app-preview="props.appPreview"
    :render-app-block="props.renderAppBlock"
    panel-mode="node"
    @update-node-title="onUpdateNodeTitle"
    @update-widget="onUpdateWidget"
    @apply-variant="onApplyVariant"
    @update-node-style="onUpdateNodeStyle"
    @update-node-meta="onUpdateNodeMeta"
    @update-node-color="onUpdateNodeColor"
    @update-node-bg="onUpdateNodeBg"
    @update-node-shape="onUpdateNodeShape"
    @toggle-node-bypass="onToggleNodeBypass"
    @close="onClose"
  />
</template>
