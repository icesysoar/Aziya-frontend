// canvas-drag.ts — 画布节点拖拽状态机 (platform-02-8 / W7.4 抽取)
// ============================================================================
// 职责：把 CanvasPanel 里「从节点库拖拽创建节点」的 HTML5 DnD 生命周期封装为可单测模块。
// 状态机（三态）：
//   idle ──(dragstart: setData+effectAllowed)──▶ dragging ──(drop: getData→建节点)──▶ idle
//                                          └──(dragover: preventDefault+dropEffect)──┘
// 只搬行为（MIME 常量 / 载荷读写 / 放行判定），不改语义。
// ============================================================================

/** 节点拖拽载荷的 MIME 类型（与 localStorage/渲染无关，仅 DnD dataTransfer 内标识） */
export const NODE_DRAG_MIME = 'application/alpha-node-type'
/**
 * 蓝图拖拽载荷单独一个键（）。
 *
 * 为什么不复用上面那条、只在值里塞前缀：值里塞前缀 = 每个读的人都要再记一条"看到 X 前缀就当 Y 处理"
 * 的暗规，而这条暗规正是这次坏掉的东西 —— 蓝图条目以前把 `def.id` 当节点类型写进 NODE_DRAG_MIME，
 * 落点一律 createNodeInstance ⇒ 注册表查不到契约 ⇒ 屏上出现一颗「未知: 子图_2节点」的空壳。
 * 两类东西两种载荷，读的人各问一次，不猜。
 */
export const BLUEPRINT_DRAG_MIME = 'application/alpha-blueprint-id'

export interface DataTransferLike {
  setData: (k: string, v: string) => void
  getData: (k: string) => string
  effectAllowed: string
  dropEffect: string
}

export interface DragEventLike {
  dataTransfer: DataTransferLike
  preventDefault: () => void
}

/**
 * dragstart：把拖拽的节点类型写入 dataTransfer，并声明移动。
 * @param event dragstart 事件
 * @param nodeType 节点类型
 */
export function startNodeDrag(event: DragEventLike, nodeType: string): void {
  event.dataTransfer.setData(NODE_DRAG_MIME, nodeType)
  event.dataTransfer.effectAllowed = 'move'
}

/**
 * drop：读取拖拽的节点类型；无载荷返回 null。
 * @param event drop 事件
 */
export function readNodeDragPayload(event: DragEventLike): string | null {
  const t = event.dataTransfer.getData(NODE_DRAG_MIME)
  return t || null
}

/**
 * dragover：放行放置（preventDefault + dropEffect=move）。
 * @param event dragover 事件
 */
export function allowNodeDrop(event: DragEventLike): void {
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
}

/** 拖的是一张蓝图（库里「蓝图」那一栏的条目）：载荷写蓝图 id，不写节点类型 */
export function startBlueprintDrag(event: DragEventLike, blueprintId: string): void {
  event.dataTransfer.setData(BLUEPRINT_DRAG_MIME, blueprintId)
  event.dataTransfer.effectAllowed = 'move'
}

/** drop：这一根线上拖的是不是一张蓝图；不是就 null（与 readNodeDragPayload 各问一次，不猜） */
export function readBlueprintDragPayload(event: DragEventLike): string | null {
  const t = event.dataTransfer.getData(BLUEPRINT_DRAG_MIME)
  return t || null
}
