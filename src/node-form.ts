/**
 * node-form.ts — 节点运行锁 + 画布连线呈现开关（数据层纯函数）
 * ============================================================================
 * 「恒瓦片」裁定（用户令「彻底淘汰展开态/形态切换」）：本文件原来的节点双形态体系
 * （NODE_FORMS / data.form compose⇄app / setNodeForm 家族）与 Board 就地渲染薄桥
 * （toNodeCapBlock / NodeLockDerived）随形态切换一起退役 —— 画布节点恒为瓦片，
 * Board 只活在独立页（alpha-node-page）里。
 * 运行锁与连线呈现两段与形态无关，保留。
 * ============================================================================
 */

// ─── 运行锁 (nodes-13 V4) ───────────────────────────────────────────────────
/**
 * 批量加减锁 (运行/演示启动对全部节点加锁, 停止/退出解锁)。@returns 实际写计数。
 * 真源 = node.data.locked; 锁定=端口与几何把手隐藏 / 拖动与 resize 禁用 / widget 只读。
 */
export function setNodesAllLocked(nodes: unknown[], locked: boolean): number {
  if (!Array.isArray(nodes)) return 0
  let count = 0
  for (const n of nodes) {
    const node = n as { data?: Record<string, unknown> } | null
    if (!node) continue
    if (!node.data) node.data = {}
    node.data.locked = !!locked
    count++
  }
  return count
}

// ─── 画布连线呈现三档 (nodes-13 V3) ─────────────────────────────────────────
/** 两档: fade 淡化(默认) / clear 清晰。仅渲染样式, 不增删连线数据（L3 红线）。 */
const EDGE_DISPLAY_MODES = ['fade', 'clear'] as const
export type EdgeDisplayMode = (typeof EDGE_DISPLAY_MODES)[number]

export function normalizeEdgeDisplay(v: unknown): EdgeDisplayMode {
  return v === 'clear' ? 'clear' : 'fade'
}

// ─── Board 输入契约（供各能力包 Board.vue 的 prop 类型用；桥接函数本体已退役）───
/** CapBlock 输入的稳定字段 (2.3/2.4 内部契约; 不再产出 widgetValues 外的展示字段)。 */
export interface NodeCapBlockInput {
  id: string
  nodeId: string
  blockType: string
  title: string
  widgetValues: Record<string, unknown>
  [k: string]: unknown
}
