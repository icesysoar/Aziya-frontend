// node-editor/app-shell-host.ts
// ============================================================================
// 渲染层「应用壳宿主」实现（app_* 工具面的另一半）
// ============================================================================
// app-tools.ts 只定义工具与形状，摸画布的活全在这里（注册式注入，与
// page_command 的 registerPageCommandHost 同一形状：工具表不引状态模块，
// 状态模块在挂载时把实现注册进去）。
//
// 为什么要有这一层：`createAgentTools()` 的同一份表在**两个进程各跑一份**
//（渲染层 agent-loop.ts:225 本地直调 / 后端 routes-llm.ts:124 一份），
// 工具定义可以共一份，但「读 store / 改 nodes」这种事只有渲染层那份能做。
//
// 在场闸（B 方案，用户 2026-10-04 拍板，见 docs/decision-node-param-boundary-20261004.md）：
//   `setNodeParam` 在**当前工作区有未保存改动**时拒绝写入。
//   判据用 `isDirty(activeWfType)` —— 该函数已在 use-workflow-tabs 导出，
//   且经 CanvasPanel 的 deep watch 覆盖 widget 值变化，工具层不另造一份判据。
//
// 挂载点：canvas-panel.ts 的 onMounted（它已持有 nodes/edges 与 wfTabs 的全部句柄）。
// ============================================================================

import type { AppShellHost, AppStateSnapshot } from '../node-packages/agent/core/core-app-tools.ts'
import { canvasIsDirty, takeCanvasShell } from './node-canvas-shell.ts'
/** 挂载编排层交给本宿主的句柄（全部是 CanvasPanel 已有的活对象，不新增状态） */
export interface AppShellDeps {
  /** 当前页签（= workflow-storage 桶名） */
  page: () => string
  /** 当前页签内激活的工作流类型名 */
  activeWorkflow: () => string
  /** 开了哪些页签 */
  tabs: () => string[]
  /**
   * 该工作流类型是否有未保存改动（B 方案闸门判据）。
   * 判据**必须**是工作流树（use-workflow-tabs）那份 `isDirty(type)` ——
   * 它才是「这张图有没有人在改」的真相源。画布树（useWorkspaceTabs）那份是
   * 画布内工作区的星，与工作流页签不是同一维度，两处混用会闸错对象。
   * 两者都取不到时按脏处理（fail-closed，见 canvasIsDirty）。
   */
  isDirty: (workflowType: string) => boolean
  /** 切工作流（内部已含「保存当前 → 载入目标」） */
  selectWorkflow: (workflowType: string) => Promise<void>
  /**
   * 画布节点（只读引用）。
   * 默认从画布侧登记处（canvas-shell.ts）取 —— 那是唯一一份活引用。
   * 可覆盖：单测注入假画布。
   */
  nodes?: () => Array<{ id: string; type: string; position?: { x: number; y: number }; data?: Record<string, unknown> }>
  /** 当前画布连线数（可覆盖） */
  edgeCount?: () => number
  /**
   * 写一个节点的 widget 值（可覆盖）。
   * 默认走画布侧登记的 updateWidget（= 属性面板那条 useNodeOperations.onUpdateWidget）。
   */
  updateWidget?: (nodeId: string, widgetName: string, value: unknown) => void
}

export function createAppShellHost(d: AppShellDeps): AppShellHost {
  // 画布句柄惰性取：CanvasPanel 可能还没 onMounted（用户没开节点编辑器页签），
  // 每次现取而不是建宿主时抓一次 —— 抓一次会把「没打开画布」永久固化成空数组。
  const canvas = () => takeCanvasShell()
  const nodesOf = (): Array<{ id: string; type: string; position?: { x: number; y: number }; data?: Record<string, unknown> }> => {
    if (d.nodes) return d.nodes()
    const c = canvas()
    if (!c) return []
    // nodeCount 已有单独句柄；这里要节点数组只能借 __NODE_GRAPH（它带 data，正是我们要的）。
    const g = typeof window !== 'undefined' ? window.__NODE_GRAPH : undefined
    return (g?.nodes ?? []) as Array<{ id: string; type: string; position?: { x: number; y: number }; data?: Record<string, unknown> }>
  }
  const countOf = (): number => {
    if (d.nodes) return d.nodes().length
    const c = canvas()
    if (c) { try { return c.nodeCount() } catch { return 0 } }
    return 0
  }
  const edgeCountOf = (): number => {
    if (d.edgeCount) { try { return d.edgeCount() } catch { return 0 } }
    const c = canvas()
    if (!c) return 0
    try { return c.edgeCount() } catch { return 0 }
  }
  const writeWidget = (nodeId: string, key: string, value: unknown): void => {
    if (d.updateWidget) { d.updateWidget(nodeId, key, value); return }
    const c = canvas()
    if (!c) {
      throw new Error('画布未挂载（节点编辑器没打开，或还在加载）—— 打开节点编辑器页签后再改参数')
    }
    c.updateWidget(nodeId, key, value)
  }

  function readState(): AppStateSnapshot {
    const wf = d.activeWorkflow()
    let nodes: Array<{ id: string; type: string; position?: { x: number; y: number } }> = []
    try {
      nodes = nodesOf().map((n) => ({ id: n.id, type: n.type, position: n.position }))
    } catch {
      // 画布未载入时读不到节点是正常态（节点编辑器没打开），报 0 而不是抛错 ——
      // 「还没打开」与「打开着但是空的」对调用方是两种信息，用 nodeCount=0 + 不抛区分。
      nodes = []
    }
    let dirty = false
    try {
      dirty = d.isDirty(wf) === true
    } catch {
      // 判据取不到就**按脏处理**（fail-closed）：宁可拦住一次写入，
      // 也不能在「不知道人是不是在改」的情况下盖掉他在画的图。
      dirty = canvasIsDirty()
    }
    return {
      page: d.page(),
      activeWorkflow: wf,
      tabs: d.tabs(),
      nodeCount: countOf(),
      edgeCount: edgeCountOf(),
      dirty,
      graphAt: typeof window !== 'undefined' ? Number(window.__NODE_GRAPH_AT || 0) : 0,
      nodes,
    }
  }

  async function switchWorkflow(workflowType: string): Promise<void> {
    // 切之前把当前页的未保存增量落到它自己的 tab 星上（既有 onSelectWorkflow 自带，
    // 这里不再重复实现一遍切页语义 —— 复用是唯一实现处，见 use-workflow-tabs.ts:367）。
    await d.selectWorkflow(workflowType)
  }

  function setNodeParam(nodeId: string, widgetKey: string, value: unknown): { changed: boolean } {
    const wf = d.activeWorkflow()
    let dirty = true
    try {
      dirty = d.isDirty(wf) === true
    } catch {
      dirty = canvasIsDirty() // fail-closed，同上
    }
    if (dirty) {
      // 拒绝文案是**给用户看的那一句**（工具层会原样带给调用方）——
      // 必须说清是哪一条、怎么解，否则模型只能反复重试。
      throw new Error(
        `工作流「${wf}」有未保存改动（人正在这张图上编辑），机器不能改 —— ` +
        '这正是「机器盲写会毁掉人正在画的画布」那条铁律要防的事。' +
        '请让用户先保存或撤销，等 dirty=false 再改；或让用户切到别的页签，改已保存好的那张图。',
      )
    }
    const all = nodesOf()
    const node = all.find((n) => n.id === nodeId)
    if (!node) {
      // 点名可用的 id（摘 5 个），别只说"找不到" —— 调用方需要它才能改对目标。
      const ids = all.slice(0, 5).map((n) => n.id).join(' / ')
      throw new Error(`画布上找不到节点 id「${nodeId}」。当前节点 id：${ids || '（画布是空的）'}（用 app_get_canvas_state 拿全量清单）`)
    }
    const cur = (node.data?.widgetValues as Record<string, unknown> | undefined) || {}
    const before = cur[widgetKey]
    // 同值判定用 JSON 形状比较：参数值可能是对象/数组，=== 只对原始值可靠。
    // 同值不写 ⇒ 返回 changed=false，让调用方知道「没写任何东西」而不是假装成功。
    const same = JSON.stringify(before === undefined ? null : before) === JSON.stringify(value === undefined ? null : value)
    if (same) return { changed: false }
    // 写通道唯一实现处 = 属性面板那条（useNodeOperations.onUpdateWidget → patchNodeData）。
    // 不在这里另写一份 nodes.value = ... ：两份写通道必然漂移，且这份绕过 patchNodeData。
    writeWidget(nodeId, widgetKey, value)
    return { changed: true }
  }

  return { readState, switchWorkflow, setNodeParam }
}
