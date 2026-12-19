/**
 * node-shape-menu.ts — 画布右键「形状」子菜单的纯构建函数。
 * ============================================================================
 * 与属性栏形状面板（ui-RightPanel.vue）共用同一份真相源：
 *   - 形状清单 = NODE_SHAPE_NAMES（Houdini NodeShapes/*.json 生成的 36 种）
 *   - 图标轮廓 = NODE_SHAPES[name].outline（Houdini 真 outline，归一 0..1）
 *   - 生效形状 = shapeForNodeType(type, data.shape)（覆写优先、类型兜底，与渲染同口径）
 *   - 写口 = 注入的 onSetNodeShape（→ setNodeShapeData → data.shape）
 * 纯函数不碰 DOM / setup 闭包，便于单测；菜单渲染由 ui-menu-render.ts 统一负责。
 * ============================================================================
 */
import type { MenuEntry, MenuItem } from './ui-menu-schema.ts'
import { NODE_SHAPE_NAMES, NODE_SHAPES, shapeForNodeType } from './node-shape-registry.ts'

// 菜单图标是 24×24 stroke 线性图标（renderMenuIcon），outline 留 2px padding 免得描边被裁。
// 坐标是 Houdini 原生 uniform：x∈0..1 相对板宽、y∈0..0.3 同尺度（0=顶）。
// 图标里牌宽 20px ⇒ 牌高 6px，垂直居中起点 (24-6)/2 = 9；x/y 同一像素尺度，不能把 y 当 0..1 拉满。
const ICON_SIZE = 24
const ICON_PAD = 2
const ICON_SPAN = ICON_SIZE - ICON_PAD * 2
const PLATE_H = 0.3
const ICON_Y0 = (ICON_SIZE - PLATE_H * ICON_SPAN) / 2

/** Houdini 真 outline → SVG path d（M…L…Z），与属性栏 polygon 同一份轮廓数据。 */
export function shapeIconPathD(name: string): string {
  const outline = NODE_SHAPES[name]?.outline
  if (!outline || outline.length === 0) return ''
  const pts = outline.map(([x, y], i) =>
    `${i === 0 ? 'M' : 'L'}${(ICON_PAD + x * ICON_SPAN).toFixed(2)} ${(ICON_Y0 + y * ICON_SPAN).toFixed(2)}`,
  )
  return pts.join(' ') + ' Z'
}

type ShapeNode = { id: string; type?: unknown; data?: Record<string, unknown> }

/**
 * 造右键节点菜单里的「形状」子菜单：36 形状 + 分隔线 + 恢复默认形状。
 * 单选时按生效形状打勾（覆写优先，跟渲染层同口径）；多选不勾，避免选区混杂时勾说错话。
 * 点选对整批选中节点走同一个写口（与「颜色」子菜单同一形态）。
 */
export function buildNodeShapeMenu(
  nodes: readonly ShapeNode[],
  onSetNodeShape: (id: string, shape: string | null) => void,
): MenuEntry {
  const list = nodes || []
  const effective = list.length === 1 ? shapeForNodeType(list[0].type, list[0].data?.shape) : null
  const submenu: MenuItem[] = NODE_SHAPE_NAMES.map((name) => ({
    label: name,
    icon: shapeIconPathD(name),
    checked: effective !== null && effective === name,
    action: () => { for (const n of list) onSetNodeShape(n.id, name) },
  }))
  submenu.push(null)
  submenu.push({
    label: '恢复默认形状',
    action: () => { for (const n of list) onSetNodeShape(n.id, null) },
    disabled: !list.some((n) => !!n.data?.shape),
  })
  return { label: '形状', submenu }
}
