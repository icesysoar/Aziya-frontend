/**
 * canvas-navigation.ts — Pinia store: 子图视图导航栈（PB3）
 * ============================================================================
 * 职责收敛 (S2.4)：把「子图视图栈」从 ui-store 抽出为独立单职责 store。
 * ui-store 以兼容门面暴露同名 API，调用方无需改动。
 *
 * 独立性：不依赖 ui-store，纯子图进出栈 + 当前子图计算。
 *
 * 新增「正在编辑哪一颗容器」这一格：下钻时把容器 id / 接口段 / 外部供值端口集合
 * 交给视图，节点内部那一格的「已被接管」状态与连入块上的说法都从这里读。
 * 为什么不存副本：接口段就是容器节点 data.subgraph.inputs 那份**活引用** —— 浮窗右键
 * 「暴露参数」改的是同一个数组，存副本的话下钻视图里的接管态会停在进去那一刻。
 * ============================================================================
 */

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { drivenInputIds, widgetTakeover } from './node-subgraph-interface.ts'
import type { AnyShellPort } from './node-subgraph-interface.ts'
/** 下钻编辑上下文（进子图时装上，出子图时清空） */
export interface ContainerEditCtx {
  containerId: string
  containerName: string
  /** 壳输入端口（活引用，不深拷贝） */
  inputs: AnyShellPort[]
  /** 外部指进这颗容器的边（进去那一刻的快照：在里面时外面不可能变） */
  outerEdges: Array<{ source?: string; target?: string; sourceHandle?: string | null; targetHandle?: string | null }>
}

export const useCanvasNavigationStore = defineStore('canvasNavigation', () => {
  const subgraphStack = ref<{ id: string; name: string }[]>([])
  const currentSubgraph = computed(() => (subgraphStack.value.length ? subgraphStack.value[subgraphStack.value.length - 1] : null))

  const containerEdit = ref<ContainerEditCtx | null>(null)

  function enterSubgraph(id: string, name: string) {
    subgraphStack.value = [...subgraphStack.value, { id, name }]
  }

  function exitSubgraph() {
    if (subgraphStack.value.length) subgraphStack.value = subgraphStack.value.slice(0, -1)
  }

  /** 清空子图栈（切模式/返回顶层时调用） */
  function clearStack() {
    subgraphStack.value = []
    containerEdit.value = null
  }

  function beginContainerEdit(ctx: ContainerEditCtx | null) {
    containerEdit.value = ctx || null
  }

  /** 外部在供值的壳端口集合（判据在 subgraph-interface，本处只把它接上响应式） */
  const drivenInputIdsOfEdit = computed(() => {
    const ctx = containerEdit.value
    if (!ctx) return new Set<string>()
    return drivenInputIds(ctx.inputs, ctx.outerEdges, ctx.containerId)
  })

  /**
   * 「内部这一格被壳参数接管了吗」—— 节点渲染唯一读法。
   * 不在子图编辑态时一律 null（顶层画布的线还是线本身说了算，见 isWidgetConnected）。
   */
  function widgetTakeoverOf(nodeId: unknown, widgetKey: string) {
    const ctx = containerEdit.value
    if (!ctx || !widgetKey) return null
    return widgetTakeover(ctx.inputs, drivenInputIdsOfEdit.value, nodeId, widgetKey)
  }

  return {
    subgraphStack,
    currentSubgraph,
    containerEdit,
    enterSubgraph,
    exitSubgraph,
    clearStack,
    beginContainerEdit,
    widgetTakeoverOf,
  }
})
