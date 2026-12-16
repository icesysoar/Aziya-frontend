// 出口标记（Houdini display flag）的唯一判据 + 运行目标解析：存盘读回、右键、运行入口共读这一份，别各写一遍形状。
export interface DisplayNodeLike {
  id: string
  data?: Record<string, unknown> | null
}

/** 唯一判据：只认真布尔 true，脏值（字符串/数字）不算出口 —— 与 bypass/muted 同口径。 */
export function isDisplayFlag(node: { data?: Record<string, unknown> | null } | null | undefined): boolean {
  return node?.data?.display === true
}

/** 运行目标：显式指定（选中/工具调用）优先；否则认图上的出口；都没有 → undefined = 跑全图。 */
export function resolveRunTarget(nodes: DisplayNodeLike[], explicit?: string[] | null): string[] | undefined {
  if (Array.isArray(explicit) && explicit.length) return explicit
  const display = nodes.find(n => isDisplayFlag(n))
  return display ? [display.id] : undefined
}
