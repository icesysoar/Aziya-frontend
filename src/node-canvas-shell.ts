// node-editor/canvas-shell.ts
// ============================================================================
// 画布侧能力登记处（app_* 工具面执行面的画布那一半，2026-10-04）
// ============================================================================
// 为什么单独一个文件：CanvasPanel 已经很臃肿，且本页的挂载编排（onMounted）不宜再堆实现。
// 与 canvas-debug-api.ts 同一形状：模块级单例 + 挂载时注册一次，供壳层（App.vue）取走。
//
// 谁注册、谁取走：
//   · CanvasPanel onMounted → registerCanvasShell({...})：把画布的手柄交出来
//     （脏标记 = useWorkspaceTabs 那份 isDirty；写通道 = onUpdateWidget）。
//   · App.vue onMounted → 取走这些手柄 + 自己的 useWorkflowTabs 句柄，装配成
//     AppShellHost 交给 registerAppShellHost。工具面（app-tools.ts）只管调用，
//     不引任何状态模块。
//
// 未注册时的行为：壳层按「无画布」处理（app_read_state 报 nodeCount=0、
// app_set_node_param 抛错并说明画布没打开）。**不静默返回成功** —— §1.6。
// ============================================================================

export interface CanvasShellHooks {
  /** 当前工作区是否有未保存改动（B 方案闸门判据；本页 deep watch 维护，覆盖 widget 值变化） */
  isWorkspaceDirty: () => boolean
  /** 写一个节点的 widget 值 —— 与属性面板同一条通道（useNodeOperations.onUpdateWidget） */
  updateWidget: (nodeId: string, key: string, value: unknown) => void
  nodeCount: () => number
  edgeCount: () => number
}

let hooks: CanvasShellHooks | null = null

/** CanvasPanel onMounted 内注册一次（重复注册覆盖，语义同 registerCanvasDebugApi） */
export function registerCanvasShell(h: CanvasShellHooks): void {
  hooks = h
}

/** App.vue 装配宿主时取走；未注册返回 null（调用方按「画布不在场」处理，不抛） */
export function takeCanvasShell(): CanvasShellHooks | null {
  return hooks
}

/** 只读判据的便捷读取（未注册时按脏处理 = fail-closed） */
export function canvasIsDirty(): boolean {
  if (!hooks) return true
  try {
    return hooks.isWorkspaceDirty() === true
  } catch {
    return true
  }
}
