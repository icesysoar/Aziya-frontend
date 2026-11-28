/**
 * node-shape-registry.ts — 节点类型 → 牌形状 的查表层（Houdini *.nodeshapes 对齐）。
 * ============================================================================
 * 数据来自 node-shapes.generated.ts（由 gen-node-shapes.ts 从本机 Houdini NodeShapes/*.json
 * 生成，36 形状，按真边界归一到 0..1）。本文件只做两件事：
 *   1. shapeForNodeType(type) —— 节点类型查形状名，缺省 rect（Houdini 的内建默认）。
 *   2. plateGeometry(name) —— 取该形状喂渲染层的几何（四块旗标 poly + 四条斜切线 edge）。
 *
 * 增量落地：本笔只把 rect 接进渲染层（与 lib/node-tile.ts 现有常量逐位一致，零视觉变化），
 * 机制先通；其余 35 形状（tilted/tabbed_left/... ）逐颗接 + 每颗截图验收（后轮专门做）。
 * 完整 type->shape 映射表（default.nodeshapes 221 条）待节点类型对齐后再接入，先一律 rect。
 * ============================================================================
 */
import { NODE_SHAPES, NODE_SHAPE_NAMES, type NodeShapeDef } from './node-shapes.generated.ts'
export { NODE_SHAPES, NODE_SHAPE_NAMES }
export type { NodeShapeDef }

/** 渲染层要的一格牌几何：四块旗标多边形 + 四条斜切分隔线（都是归一 0..1、y=0 在顶）。 */
export interface PlateGeometry {
  name: string
  polygons: ReadonlyArray<ReadonlyArray<readonly [number, number]>>
  edges: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]>
}

/**
 * 节点形状解析：**每节点覆写优先**（data.shape 写合法形状名就用它），否则按类型查表，
 * 都没有回落 rect（Houdini 内建默认形状）。
 *
 * 为什么留 data.shape 这条覆写：本仓节点类型 id（ASCII 自动化 id）与 Houdini 族名
 * （'Sop/attribfade'）不同源，default.nodeshapes 的 221 条映射对本仓当前节点零消费者
 * （接进来也是全回落 rect 的空表）。等某颗节点要换形状时，给它 data.shape='tilted'
 * 即出图，不用再改渲染层；将来真有类型->形状的对应关系再在此按 type 查表。
 *
 * @param type   节点类型名（当前无映射，保留形参给将来查表用）
 * @param shape  节点自带的形状覆写（props.data.shape），非法值一律忽略回落
 */
export function shapeForNodeType(type: unknown, shape?: unknown): string {
  if (typeof shape === 'string' && NODE_SHAPES[shape]) return shape
  void type
  return 'rect'
}

/** 取一个形状喂渲染层；未知形状名回落 rect（绝不抛 —— 形状缺失不能炸画布）。 */
export function plateGeometry(name: unknown): PlateGeometry {
  const key = typeof name === 'string' && NODE_SHAPES[name] ? name : 'rect'
  const def: NodeShapeDef = NODE_SHAPES[key]
  return {
    name: def.name,
    polygons: def.flags.map((f) => f.poly),
    edges: def.flags.map((f) => f.edge).filter((e): e is [readonly [number, number], readonly [number, number]] => !!e),
  }
}

/** 形状的外轮廓（归一 0..1）。CSS 卡片自己画圆角轮廓，这里供将来要真轮廓的形状用。 */
export function shapeOutline(name: unknown): ReadonlyArray<readonly [number, number]> {
  const key = typeof name === 'string' && NODE_SHAPES[name] ? name : 'rect'
  return NODE_SHAPES[key].outline
}
