<!--；DockNodePanel.vue — dockview 面板通用壳（nodes-66 方案 B）；PM 十次迭代 Part 1 后本组件退化为**薄壳**：面板内容统一交给 `workflow-engine/node-content.ts` 的 NodeContent —— 与节点态画布节点；渲染的是同一个组件、同一份数据、同一套标题/载荷口径。本组件只负责:；① 从共享 VueFlow store 按 params.nodeId 找到节点（面板标题由 AppDockLayout 统一设置）；② 把节点对象交给 NodePagePanel（保留响应式：节点 data 变更两态同时反映）；③ 2026-10-26（用户令）：应用模式下「保存图像」这类**产出端**板块没有运行入口 ——；画布上那颗 ▶（选区浮窗）在应用态不存在。补：**右键产出端板块**弹「输出这颗节点」；菜单，走 useBoardRun（与画布 Ctrl+Enter 同一引擎管线，目标 ∪ 全部上游）；判据 = terminal-node.isTerminalNodeType（能力包声明优先），与画布那颗 ▶ 同源；非产出端不拦，原生右键照旧；-->
<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { useUiStore } from './ui-store.ts'
import { upsertDiyAppearanceScope } from './core-diy-appearance-runtime.ts'
import { NODE_INDEX_KEY } from './node-index.ts'
// 栏归属走能力包声明（只有 zone==='bottom' 的钉底栏才贴底排列）
import { layoutOf } from './node-capability.ts'
// 应用态就地运行唯一入口（与画布 onRun 同一引擎管线，零新增真相源）
import { useBoardRun } from '../node-packages/common/board-run.ts'
// 产出端判据：与画布选区浮窗那颗 ▶ 同一条（能力包 canvas.terminal 声明优先）
import { isTerminalNodeType } from './node-terminal-node.ts'
import { useOverlayDismiss } from './ui-overlay-manager.ts'
// 页壳（2026-11-29 用户令「一个东西不许做三遍」）：与感叹号浮窗引用**同一个；NodePagePanel（标题头 + 总线排 + NodeContent 正文）。应用态不给总线三条写口；⇒ 壳里那排自动不摆（PortBusPanel 没写口整块不摆），与 2026-11-03 用户令一致
import { NodePagePanel } from './node-content.ts'
// dockview-vue 挂载契约（以 dist 源码 mountVueProps 为准）: 面板组件收到**单个 prop；`params`**, 其值为包装对象 { params: <addPanel 传入的 params>, api, containerApi, tabLocation }；故真实自定义参数在 props.params.params.xxx —— 与直觉(props.params.nodeId)不符, 勿改
const props = defineProps<{
  params?: {
    params?: Record<string, unknown>
    api?: unknown
    containerApi?: unknown
    tabLocation?: unknown
  }
}>()

const FLOW_ID = 'alpha-main-flow'
const flow = useVueFlow(FLOW_ID)
const ui = useUiStore()
/** 工作区共享的节点索引（AppDockLayout provide）；独立挂载时退回线性查找 */
const nodeIndex = inject(NODE_INDEX_KEY, null)

/** 面板对应节点 id（读包装层 params.params.nodeId） */
const panelNodeId = computed(() => {
  const inner = (props.params?.params || {}) as Record<string, unknown>
  return String(inner.nodeId ?? '')
})

/** 目标节点（共享 store —— 编排几何真源, 应用态只读其 data，不写几何） */
/** 本面板承载板块的栏归属（能力包 usage.layout.zone）—— 只有钉底栏才贴底排列 */
const hostZone = computed(() => {
  const t = String(node.value?.type || '')
  return t ? String(layoutOf(t).zone || '') : ''
})
const node = computed(() => {
  const id = panelNodeId.value
  if (!id) return null
  if (nodeIndex) return (nodeIndex.value.get(id) as never) || null
  return ((flow.nodes.value || []) as any[]).find((n) => n && n.id === id) || null
})

/** 通用 DIY 外观：应用模式面板与参数页真舞台共用同一 data-diy-scope 与同一张运行时样式表 */
watch(
  () => [panelNodeId.value, JSON.stringify((node.value as any)?.data?.diyAppearance ?? null)] as const,
  ([id, raw]) => {
    if (!id || typeof document === 'undefined') return
    upsertDiyAppearanceScope(id, raw ? JSON.parse(raw) : null)
  },
  { immediate: true },
)

/** 这颗板块是不是产出端（与画布那颗 ▶ 同一条判据；save-image 声明 terminal:true） */
const isTerminal = computed(() => {
  const n = node.value as { type?: unknown; data?: { nodeType?: unknown } } | null
  return isTerminalNodeType(String(n?.type || n?.data?.nodeType || ''))
})
const boardRun = useBoardRun(() => panelNodeId.value || undefined)
/** 忙判据：本板自己的 + 全局的（与 useBoardRun 内部同一对） */
const boardBusy = computed(() => boardRun.busy.value || ui.isRunning)
const nodeTitle = computed(() => {
  const n = node.value as { data?: { title?: unknown } } | null
  return String(n?.data?.title || '') || '这颗产出端'
})

/** 右键菜单（复用画布那套 alpha-context-menu 皮肤；关闭语义统一走壳浮层管理器） */
const ctx = ref({ visible: false, x: 0, y: 0 })
function closeCtx(): void {
  ctx.value = { ...ctx.value, visible: false }
}
useOverlayDismiss({
  id: 'dock-node-panel-ctx',
  kind: 'menu',
  active: () => ctx.value.visible && isTerminal.value,
  root: () => document.querySelector('.dock-node-panel__ctx'),
  onDismiss: () => closeCtx(),
})
function onBoardCtx(e: MouseEvent): void {
  if (!isTerminal.value) return // 非产出端：不拦，原生右键照旧
  e.preventDefault()
  ctx.value = { visible: true, x: e.clientX, y: e.clientY }
}
async function runFromCtx(): Promise<void> {
  if (boardBusy.value) return
  closeCtx()
  await boardRun.runSelf()
}

/** 视口钳位（照 NodeLibraryPanel 同款算式：贴边不裁）；层级吃 .alpha-context-menu 的统一令牌 */
const ctxStyle = computed(() => ({
  position: 'fixed' as const,
  left: Math.min(ctx.value.x, (typeof window !== 'undefined' ? window.innerWidth : 1920) - 230) + 'px',
  top: Math.min(ctx.value.y, (typeof window !== 'undefined' ? window.innerHeight : 1080) - 140) + 'px',
}))
</script>

<template>
  <div class="dock-node-panel" :data-zone="hostZone" :data-diy-scope="panelNodeId" @contextmenu="onBoardCtx">
    <!-- 与浮窗同一个页壳（embedded 档：去浮窗定位，铺满面板）；总线排在应用态自动不摆 -->
    <NodePagePanel v-if="node" :node="node" embedded />
    <div v-else class="dock-node-panel__placeholder">板块节点不存在（可能已被删除）</div>

    <!-- 产出端右键菜单：画布上的那颗 ▶ 在应用态不存在，这里补同一个动作（同一条引擎管线） -->
    <div v-if="ctx.visible && isTerminal" class="alpha-context-menu dock-node-panel__ctx" :style="ctxStyle" @click.stop @contextmenu.prevent.stop>
      <div class="dock-node-panel__ctx-title">{{ nodeTitle }}</div>
      <button type="button" class="dock-node-panel__ctx-item" :disabled="boardBusy" @click="runFromCtx">
        <span class="dock-node-panel__ctx-run">▶</span>
        <span class="dock-node-panel__ctx-label">输出这颗节点</span>
        <span class="dock-node-panel__ctx-sub">连同全部上游</span>
      </button>
      <div v-if="boardBusy" class="dock-node-panel__ctx-hint">正在运行…（等这一轮结束再点）</div>
    </div>
  </div>
</template>

<style scoped>
/* 面板内容铺满 dockview 内容区; 超出走内部滚动（对齐画布 app-shell overflow 语义） */
.dock-node-panel {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--an-card, #ffffff);
  /* 复验（2026-11-07）：委托簿这类在上下分栏里只有 ~296px 高的面板，参数区（67px）一占，
     277 笔就只剩几行。矮面板参数区先让位（放高/最大化后面板够高时照常显示）。
     命名容器：NodeContent 自身已是宽度容器（ncwidth），高度断点必须点名走本壳，否则高度查询落在
     inline-size 容器上恒不命中（2026-12-09 响应式规范引入时实测口径） */
  container: dockpanel / size;
}
@container dockpanel (max-height: 420px) {
  .dock-node-panel :deep(.node-content__params) { display: none; }
}
/* DIY 1:1 板（h6BoardSource=legacy）在应用态是「原版应用面板」：壳的参数折叠区不出现，
   面板内容从板顶开始（对齐原版版面）；节点参数仍在画布属性栏/节点态可改。 */
.dock-node-panel :deep(.node-content--legacy-source .node-content__params) { display: none; }
.dock-node-panel :deep(.alpha-node-page--legacy-source .alpha-node-page__body) { padding: 0; }
.dock-node-panel > :deep(*:first-child) {
  flex: 1;
  min-height: 0;
}
/* ui-61（用户「按钮要在对话框底部，不能因为调整高度就被跟着移动上来」）：面板被拉高时内容此前是**顶对齐**的 —— 输入栏会浮在中间，看起来像脱离了对话；钉底只对输入栏这一类（声明 zone=bottom）生效，其余板块保持原样铺满 */
.dock-node-panel[data-zone='bottom'] {
  justify-content: flex-end;
  /* ui-61: 再加一道兜底 —— 面板被拖到比内容自然高还矮时，此前是 overflow:hidden 直接裁掉；（实测目标条那 27px 就这么消失了，点不到也看不见）。钉底栏改成可滚：内容永远可达；配合上面的 flex-end，被卷走的是上沿的信息条，永远不是发送那一行 */
  overflow-y: auto;
}
.dock-node-panel__placeholder {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--an-muted-foreground, #8e8e93);
  font: var(--an-font-body);
}

/* ── 产出端右键菜单（复用全局 alpha-context-menu 壳；条目样式只此一处）── */
.dock-node-panel__ctx-title {
  padding: 4px 8px 6px;
  font: var(--an-font-caption);
  font-weight: 600;
  color: var(--an-card-foreground);
  border-bottom: 1px solid var(--an-border);
  margin-bottom: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dock-node-panel__ctx-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  background: transparent;
  border-radius: var(--an-radius-sm);
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
  text-align: left;
  cursor: pointer;
}
.dock-node-panel__ctx-item:hover:not(:disabled) { background: var(--an-hover); }
.dock-node-panel__ctx-item:disabled { cursor: default; opacity: 0.55; }
.dock-node-panel__ctx-run { flex: 0 0 auto; color: var(--an-primary); }
.dock-node-panel__ctx-label { flex: 0 0 auto; }
.dock-node-panel__ctx-sub {
  flex: 1 1 auto;
  min-width: 0;
  text-align: right;
  color: var(--an-muted-foreground);
  font-size: var(--an-text-xs2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dock-node-panel__ctx-hint {
  padding: 4px 8px 2px;
  font: var(--an-font-micro);
  color: var(--an-muted-foreground);
}
</style>
