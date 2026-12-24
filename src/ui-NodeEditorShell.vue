<!--
  NodeEditorShell.vue — 节点编辑器外壳
  ============================================================================
  职责:
    1. 加载节点定义 (loadAndRegisterAll)
    2. 渲染 CanvasPanel (vue-flow 画布)
    3. 通过 useVueFlow(FLOW_ID) 读取画布节点/边, 同步到 ui store (供执行引擎读取)
    4. 顶部模式切换按钮 (编辑 ↔ 页面)
  ============================================================================
-->
<script setup lang="ts">
import { onMounted, onBeforeUnmount, watch, ref, nextTick, computed } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { loadAndRegisterAll } from './node-registry.ts'
// consumer 节点 (Terminal / MultiAgent) 已迁 nodes/<slug>/ 自装载
// (定义走 node.json 装配, 前端执行器由 nodes/terminal、nodes/multi-agent 的 apply 注册),
// consumer-nodes.ts 退役 —— 此处不再需要显式注册调用。
import { registerAutomationExecutors } from '../node-packages/automation/core/automation-executors.ts'
import { logger } from './core-logger.ts'
// 复验 2026-11-08：断线判据与文案的唯一源（冷启动/运行态共用，见该文件头注）
import { backendAddress, backendOfflineTail, describeBackendError } from './sys-backend-offline.ts'
// 与节点报错共用的统一错误视图（连画布都进不去时的报错也走同一份样式与一键复制诊断）
import { NodeErrorView } from './node-content.ts'
import type { NodeErrorData } from './node-error-view.ts'
// 蓝图模板市场
import { builtinTemplates, instantiateTemplate } from './core-builtin-templates.ts'
import { useUiStore } from './ui-store.ts'
import CanvasPanel from './node-canvas-panel.ts'
// F03: 载图回放时还原画布视口（缩放/平移）
import { sanitizeCanvasViewport } from './layout-keep-f03.ts'
// 放弃 VueFlow override 路线（内部 store 残留瓦片坐标, 八次裁决封死）。
// 画布 v-show 隐藏**不卸载**: VueFlow 内部 store 全程只见编排几何, 切回零残留。
import AppDockLayout from './AppDockLayout.vue'
// 加固 (PM 九次驳回「整页白屏」): 应用态工作区自带独立错误边界 ——
// dockview 内部异常只降级该区域, 绝不拖垮整页主视图 (编排画布保持可用)。
import ErrorBoundary from './ui-ErrorBoundary.vue'
// 自定义标题栏窗口控制（最小化/最大化/关闭）
// WindowControls 已上移 App.vue 总顶栏, 本组件不再导入
// 结构化执行日志面板
// 下架重复 ContextPanel 与空自动化日志面板 —— 画布节点图统计已收敛到
// AppRightDrawer (ⓘ 右侧导航「画布」分节)，上下文/自动日志按钮一并移除

// 与 CanvasPanel 内部使用的 FLOW_ID 一致
const FLOW_ID = 'alpha-main-flow'

const ui = useUiStore()

// 复验 (PM 驳回修复): 应用形态 (使用中 / 编辑·应用) 下画布必须**同尺寸** ——
// 编辑·应用若被日志面板挤压 (173px), 铺满会按小视口写回几何, 污染使用态布局。
// 日志面板是编排工具, 应用形态 (含编辑·应用) 一律不渲染。
const appCanvasActive = computed(() => ui.mode === 'use' || (ui.mode === 'edit' && ui.subState === 'app'))

// 接入 vue-flow store (CanvasPanel 的 <VueFlow :id="FLOW_ID"> 共享此 store)
// 注意: 必须在 setup 顶层调用, nodes/edges 是响应式 ref
const flow = useVueFlow(FLOW_ID)

const loading = ref(true)
const loadError = ref('')
const loadErrorRaw = ref('')
const loadErrorOffline = ref(false)
const loadErrorData = ref<NodeErrorData | null>(null)
// 模板市场显隐
const showTemplateMarket = ref(false)
// 退改: 画布侧 (CanvasPanel 空态卡「套用模板」) 通过 window 事件桥请求打开模板市场 —
// 模板市场浮层 (.tpl-market) 由本组件持有, 画布侧不能直接切其显隐 (与 alpha-workflow-action 桥同款)
function onOpenTemplateMarket() {
  showTemplateMarket.value = true
}
function applyTemplate(templateId: string) {
  const graph = instantiateTemplate(templateId)
  if (!graph) return
  // 改走 flow.setNodes/setEdges (vue-flow store) — 原 ui.setGraph 只写 ui-store
  // 不进 vue-flow, 导致点击模板后仅缩放画布不落节点图
  try {
    if (typeof (flow as any).setNodes === 'function') (flow as any).setNodes(graph.nodes)
    if (typeof (flow as any).setEdges === 'function') (flow as any).setEdges(graph.edges)
  } catch (e) { /* setNodes/setEdges 不存在时兜底 */
    ui.setGraph(graph.nodes, graph.edges)
  }
  // 保持 ui-store 同步 (watch flow.nodes 会自动回写, 这里显式同步避免时序窗口)
  ui.setGraph(graph.nodes, graph.edges)
  showTemplateMarket.value = false
  nextTick(() => { try { (flow as any).fitView({ padding: 60 }) } catch (e) { /* ignore */ } })
}

onMounted(async () => {
  // 退改: 监听画布侧「打开模板市场」请求 (跨组件事件桥, 卸载时移除)
  window.addEventListener('alpha-open-template-market', onOpenTemplateMarket)
  window.addEventListener('alpha-load-graph', onLoadGraph)
  try {
    await loadAndRegisterAll()
    registerAutomationExecutors() // nodes-04-1: 注册自动化动作执行器（默认 dry_run）
    loading.value = false
  } catch (e) {
    console.error('[NodeEditorShell] 加载节点定义失败:', e)
    // 复验 2026-11-08：冷启动与运行态同一套断线文案（backend-offline.ts 是唯一源），
    // 正文只说人话，Failed to fetch 这类技术原文只进 title / 控制台
    const copy = describeBackendError(e)
    loadError.value = copy.text
    loadErrorRaw.value = copy.raw
    loadErrorOffline.value = copy.offline
    const addr = backendAddress()
    loadErrorData.value = {
      kind: 'failed',
      kindLabel: copy.offline ? '后端未连接' : '节点定义加载失败',
      nodeTitle: addr,
      origin: copy.offline
        ? '节点定义加载（连不上本地后端 /object_info）'
        : '节点定义加载（loadAndRegisterAll / /object_info）',
      nodeId: addr,
      message: (copy.raw || copy.text || '未知错误') + (copy.offline ? `\n${backendOfflineTail('node-defs')}` : ''),
      hint: '请启动模拟后端 (npm run mock)，确认 /object_info 端点可访问后重载；点「复制给 Agent」贴出完整诊断。',
    }
    loading.value = false
  }
})

/** 多工作流: 整体替换画布图 (对齐 applyTemplate 的 flow.setNodes/setEdges 机制) */
function onLoadGraph(e: Event) {
  const g = (e as CustomEvent).detail as { nodes?: unknown[]; edges?: unknown[]; ui?: { viewport?: unknown } } | undefined
  if (!g) return
  const nodes = (g.nodes || []) as never[]
  const edges = (g.edges || []) as never[]
  const vp = sanitizeCanvasViewport(g.ui?.viewport)
  try {
    if (typeof (flow as any).setNodes === 'function') (flow as any).setNodes(nodes)
    if (typeof (flow as any).setEdges === 'function') (flow as any).setEdges(edges)
  } catch (e) { logger.warn('[NodeEditorShell] onLoadGraph: flow.setNodes/setEdges 抛错, 回落 ui-store', e) }
  ui.setGraph(nodes as any[], edges as any[])
  // stream-01 P2: 换图即换 nodeId 域 —— 执行结果/节点状态/日志全按 nodeId 键，不清会让
  // 上一张图的结果被新图同 id 节点读到（「数据串了」）。
  ui.clearRunState()
  nextTick(() => {
    try {
      // F03: 盘上存过视口就还原它（缩放/平移一致）；没有才 fitView 兜底
      if (vp) (flow as any).setViewport?.(vp)
      else (flow as any).fitView?.({ padding: 60 })
    } catch { /* ignore */ }
  })
}

// 退改: 移除模板市场事件桥监听 (与 onMounted 添加成对)
onBeforeUnmount(() => {
  window.removeEventListener('alpha-open-template-market', onOpenTemplateMarket)
  window.removeEventListener('alpha-load-graph', onLoadGraph)
})

// 同步 vue-flow store 的 nodes/edges 到 ui store (供执行引擎读取)
// 用 watch + flush:'post' 确保在 DOM 更新后读取最新值
// 改的是**这两颗 watch 各写一半**的那个形状（用户实拍「进入蓝图没出来去点别的工作流，
// 图直接报废」，实测盘上 .aziya/workflows/wq.json 00:41:47 那一次就是「A 图的节点 + B 图的边」）。
// 旧写法：节点那一条写 `ui.setGraph(snapshot, ui.edges)`、边那一条写 `ui.setGraph(ui.nodes, snapshot)`
// —— 另一半是从 store 里取的，而换图时 flow.setNodes 与 flow.setEdges 是两次调用，
// 中间那一拍 store 里的另一半还属于上一张图 ⇒ 一次保存/快照就能把这一对混着的东西拿走。
// 现在两条都走同一个 syncPair()：**两半永远从同一个源（flow 的当下值）一次读齐**，
// 谁先动都是同一对，不存在"一半新一半旧"的窗口。
const nodeSnap = (list: any[]) => (list || []).map((node: any) => ({
  id: node.id,
  type: node.type,
  position: node.position ? { ...node.position } : { x: 0, y: 0 },
  // 深拷贝节点数据 (避免 vue-flow 内部对象的响应式干扰)
  data: node.data ? { ...node.data, widgetValues: node.data.widgetValues || {} } : {},
}))
const edgeSnap = (list: any[]) => (list || []).map((edge: any) => ({
  id: edge.id,
  source: edge.source,
  target: edge.target,
  sourceHandle: edge.sourceHandle,
  targetHandle: edge.targetHandle,
}))
function syncPair() {
  ui.setGraph(nodeSnap(flow.nodes.value) as any[], edgeSnap(flow.edges.value) as any[])
}
watch(() => flow.nodes.value, () => { syncPair() }, { deep: false, flush: 'post' })
watch(() => flow.edges.value, () => { syncPair() }, { deep: false, flush: 'post' })

// 设置入口已统一到 App.vue 顶栏, 此处 openSettings 函数已删除

// 节点包管理已上提 App.vue 总顶栏, 本组件不再持有
</script>

<template>
  <div class="node-editor-shell">
    <!-- 加载中 -->
    <div v-if="loading" class="node-editor-shell__loading">
      <div class="node-editor-shell__spinner"></div>
      <div class="node-editor-shell__loading-text">正在加载节点定义…</div>
    </div>

    <!-- 加载失败：与节点报错、启动失败恢复面板共用同一份 .an-node-error 视图与一键复制诊断 -->
    <div v-else-if="loadError && loadErrorData" class="node-editor-shell__error">
      <NodeErrorView :data="loadErrorData" />
    </div>

    <!-- 画布 (CanvasPanel 是 defineComponent, 用 :is 渲染) + H1 日志面板 -->
    <div v-if="!loading && !loadError" class="node-editor-shell__body">
      <!-- ui-20: 自造顶栏已删除 —— 标题/模板市场按钮一并移除（业务入口暂不显示，返回到 App.vue 统一顶栏外壳）；
           模板市场面板逻辑(showTemplateMarket/applyTemplate)保留，未来经 A 顶栏 slot 或 canvas 内工具条恢复 -->
      <div v-if="showTemplateMarket" class="tpl-market">
        <div class="tpl-market__head">
          <span>内置蓝图模板</span>
          <button class="tpl-market__close" @click="showTemplateMarket = false">×</button>
        </div>
        <div class="tpl-market__grid">
          <div v-for="tpl in builtinTemplates" :key="tpl.id" class="tpl-card">
            <div class="tpl-card__cat">{{ tpl.category }}</div>
            <div class="tpl-card__name">{{ tpl.name }}</div>
            <div class="tpl-card__desc">{{ tpl.description }}</div>
            <button class="tpl-card__apply" @click="applyTemplate(tpl.id)">生成到画布</button>
          </div>
        </div>
      </div>

      <!-- nodes-66 方案 B: 画布 v-show 隐藏不卸载（编排几何零污染）; 应用态渲染 dockview 工作区 -->
      <div class="node-editor-shell__canvas-wrap">
        <component :is="CanvasPanel" v-show="!appCanvasActive" class="node-editor-shell__canvas" />
        <!-- 加固 (PM 九次驳回): 独立错误边界 —— 应用态工作区异常只降级本区域,
             编排画布 (v-show 隐藏中) 与主视图不受牵连, 不再整页白屏 -->
        <ErrorBoundary v-if="appCanvasActive" boundary="应用态工作区">
          <AppDockLayout :flow-id="FLOW_ID" />
        </ErrorBoundary>
      </div>
      <!-- 2026-11-02 用户令「旧的节点模式下的日志清掉，统一归纳到顶部那个独立窗口」：
           编排态脚底那条常驻日志面板整族退役（模板 + 那个折叠态的 ref + 两条高度规则）。
           随它一起没的是「点日志行定位画布节点」—— 接住那条 emit 的宿主只有这一处，
           顶部那扇窗汇的是几个渲染进程的流，行本身已经不指"当前画布上那颗节点"。
           要把它请回来得另做一条口（日志窗 → 主进程 → 主窗 setCenter），不是留一块常驻面板的理由。 -->
    </div>
  </div>
</template>

<style scoped>
.node-editor-shell {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
}
.node-editor-shell__body {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
}
/* nodes-66: 画布容器 (position:relative 供应用形态 chrome 叠加定位) */
.node-editor-shell__canvas-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
}
.node-editor-shell__canvas {
  width: 100%;
  height: 100%;
}
/* ui-20: 自造顶栏样式已删除（标题/模板市场按钮/tpl-btn 样式）。窗控与设置入口均统一到 App.vue 顶栏外壳 */
.tpl-market {
  position: absolute; top: 12px; right: 12px; z-index: 30; width: 360px;
  background: var(--an-card); border: 1px solid var(--an-border); border-radius: var(--an-avatar-radius);
  box-shadow: 0 12px 32px rgba(0,0,0,0.5); padding: 12px;
}
.tpl-market__head { display: flex; justify-content: space-between; align-items: center; color: var(--an-card-foreground); font: var(--an-font-heading); margin-bottom: 10px; }
.tpl-market__close { background: none; border: none; color: var(--an-muted); font: 16px var(--font-family-body); cursor: pointer; line-height: 1; }
.tpl-market__grid { display: flex; flex-direction: column; gap: 10px; }
.tpl-card { background: var(--an-input); border: 1px solid var(--an-border); border-radius: var(--an-radius-md); padding: 10px; }
.tpl-card__cat { font: var(--an-font-caption); color: var(--accent); margin-bottom: 2px; }
.tpl-card__name { font: var(--an-font-heading); color: var(--an-card-foreground); }
.tpl-card__desc { font: var(--an-font-caption); color: var(--an-muted-foreground); margin: 4px 0 8px; line-height: 1.4; }
.tpl-card__apply { width: 100%; background: var(--an-primary); color: var(--primary-fg); border: none; border-radius: var(--an-radius-m); padding: 6px; cursor: pointer; font: var(--an-font-body); }
.tpl-card__apply:hover { background: var(--an-primary-hover); }

.node-editor-shell__loading,
.node-editor-shell__error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 12px;
  color: var(--descrip-text, var(--text-muted));
  font-family: var(--font-family-body);
}

.node-editor-shell__spinner {
  width: 24px;
  height: 24px;
  border: 2.5px solid var(--border-subtle);
  border-top-color: var(--accent-primary, #2d9089);
  border-radius: 50%;
  animation: nes-spin 0.8s linear infinite;
}

@keyframes nes-spin {
  to { transform: rotate(360deg); }
}

.node-editor-shell__loading-text {
  font: var(--an-font-body);
}

.node-editor-shell__error-title {
  font: var(--an-font-title);
  color: var(--error-text);
}

.node-editor-shell__error-msg {
  font: var(--an-font-body);
  color: var(--text-muted);
  max-width: 400px;
  text-align: center;
  word-break: break-word;
}

.node-editor-shell__error-hint {
  font: var(--an-font-caption);
  color: var(--text-muted);
}
</style>
