/**
 * port-shape.ts — 接口外形的唯一判据（纯函数零依赖）。
 * ============================================================================
 * 2026-11-22 用户裁定（对照 Houdini 原版实拍）：**一颗端口恒为一颗点**。
 * 多条线接同一颗口 = 线在空中各自扇开、端点全部落在同一颗点上；「多」由节点
 * 本身的多个端口表达（如 Merge 的多个输入各有一颗点）。不许把一颗口克隆成
 * N 颗散点 —— 2026-11-21 那版多连散点（--multi + 装饰点 + 槽位偏移）是理解
 * 错方向做出来的，原版没有这个样式，已整体退役（R12 有反向锁不许复活）。
 * 仍在管的：已连线常显、必连缺线红环（requiredPortMissing）、悬停文案。
 * 能否多连与连线闸同源：输出恒可多连；输入只有能力包 cardinality:'multiple'
 * 才可（缺省单连，V2 立）。
 */

/**
 * 这个端口能不能多连。
 * @param dir     'target'（输入）| 'source'（输出）
 * @param declaredCardinality 能力包声明的基数（'multiple' | 'single' | undefined=未声明）
 */
export function portAllowsMultiple(dir: string, declaredCardinality?: string): boolean {
  return dir === 'source' || declaredCardinality === 'multiple'
}

/**
 * 把形状落成 DOM 上的类名与 CSS 变量（判据归这里）。
 * `missing=true` ⇒ 必连输入没接线 → 加 `alpha-node__handle--missing`（画布红环，
 * Houdini opmininputs 语义的视觉通道，判据在 node-port-types.requiredPortMissing）。
 * `capsuleLabel` 是给读屏/悬浮说明用的那半句人话 —— 形状是视觉通道，读屏的人拿不到，
 * 所以同一个事实必须有一条文字出口（§1.6：说不出 = 等于没说）。
 */
export function portShapeAttrs(
  allowsMultiple: boolean,
  count: number,
  missing?: boolean,
): { cls: string[]; style: Record<string, string>; capsuleLabel: string } {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  const cls: string[] = []
  if (n > 0) cls.push('vue-flow__handle-connected')
  if (missing) cls.push('alpha-node__handle--missing')
  const capsuleLabel = n > 0
    ? `，已接 ${n} 条${allowsMultiple ? '（可多连）' : ''}`
    : (missing ? '，必连输入未接线（运行将报错）' : '')
  return { cls, style: {}, capsuleLabel }
}
