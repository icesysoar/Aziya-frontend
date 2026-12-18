/**
 * node-shape-registry.ts — 节点类型 → 牌形状 的查表层（Houdini *.nodeshapes 对齐）。
 * ============================================================================
 * 数据来自 node-shapes.generated.ts（由 src/scripts/gen-node-shapes.ts 从本机 Houdini
 * NodeShapes/*.json 生成，36 形状，按旗标真边界归一到 0..1）。本文件只做两件事：
 *   1. shapeForNodeType(type, shape?) —— 节点类型查形状名（映射表在 node-shape-map.ts）。
 *   2. plateGeometry(name) —— 取该形状喂渲染层的几何（四块旗标 poly + 四条斜切线 edge）。
 *
 * ★ 2026-11-30（P1 落地）：类型查表**已接通**。
 *   此前本文件是 `void type; return 'rect'` —— 36 种形状的数据 0 消费者，
 *   所有节点都画成 rect（审计 D1）。现在走 node-shape-map.ts 的三级链：
 *   精确类型名 → 族前缀默认 → tilted 兜底（不再兜 rect —— rect 是「没规划过」的形状，
 *   Houdini 的默认形状是 tilted，命中 39/221 最高频）。
 *   渲染层无需改动：node-tile-view.ts 一直调 plateGeometry()，
 *   换形状后它自动跟上（旗标 poly 与斜切线都从同一颗形状取，不会错位）。
 *
 * 切线数据的补齐：Houdini 只给 15/36 个形状写了 `edge` 字段（旗标之间的分隔线），
 *   其余 21 个留空 —— 那些形状接进渲染层会**少画分隔线**，牌面不像切板。
 *   生成脚本已按旗标多边形的邻接关系推导补齐（72 条，实测 72/72 落在真实旗标边界上）。
 * ============================================================================
 */
import { NODE_SHAPES, NODE_SHAPE_NAMES, type NodeShapeDef } from './node-shapes.generated.ts'
import { shapeForType } from './node-shape-map.ts'
export { NODE_SHAPES, NODE_SHAPE_NAMES }
export type { NodeShapeDef }

/** 渲染层要的一格牌几何：四块旗标多边形 + 四条斜切分隔线（都是归一 0..1、y=0 在顶）。 */
export interface PlateGeometry {
  name: string
  polygons: ReadonlyArray<ReadonlyArray<readonly [number, number]>>
  edges: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]>
  /** 与 polygons 逐位对齐的切线；null = 该旗标无显式切线（渲染层整条闭合描边补位） */
  flagEdges: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]] | null>
}

/**
 * 节点形状解析：**每节点覆写优先**（data.shape 写合法形状名就用它），否则按 type id 查表；
 * 表里没命中时由 node-shape-map 回落 tilted，只有形状名不在注册表里才回 rect 防止画布炸。
 *
 * 为什么留 data.shape 这条覆写：本仓节点类型 id（ASCII 自动化 id）与 Houdini 族名
 * （'Sop/attribfade'）不同源，default.nodeshapes 的 221 条映射对本仓当前节点零消费者
 * （接进来也是全回落 rect 的空表）。等某颗节点要换形状时，给它 data.shape='tilted'
 * 即出图，不用再改渲染层。
 *
 * ★ 2026-11-30（P1）：类型查表**已接上** —— 走 node-shape-map.ts 的
 *   「精确类型名 → 族前缀默认 → tilted 兜底」三级链（照 Houdini 09 章 §4 的优先级）。
 *   接线前这里是 `void type; return 'rect'` ⇒ 36 种形状的数据 0 消费者，
 *   所有节点都画成 rect（审计 D1 断链）。现在这张表由 node-shape-map.ts 持有。
 *
 * @param type   节点类型名（本仓 type id，如 'comfyui-nodes/load-image'）
 * @param shape  节点自带的形状覆写（props.data.shape），非法值一律忽略回落
 */
export function shapeForNodeType(type: unknown, shape?: unknown): string {
  if (typeof shape === 'string' && NODE_SHAPES[shape]) return shape
  const mapped = shapeForType(type)
  // 表里的形状名若在形状注册表里不存在（表与数据脱节），回落 rect 而不是抛 —— 画布不能炸
  return NODE_SHAPES[mapped] ? mapped : 'rect'
}

/** 取一个形状喂渲染层；未知形状名回落 rect（绝不抛 —— 形状缺失不能炸画布）。 */
export function plateGeometry(name: unknown): PlateGeometry {
  const key = typeof name === 'string' && NODE_SHAPES[name] ? name : 'rect'
  const def: NodeShapeDef = NODE_SHAPES[key]
  return {
    name: def.name,
    polygons: def.flags.map((f) => f.poly),
    edges: def.flags.map((f) => f.edge).filter((e): e is [readonly [number, number], readonly [number, number]] => !!e),
    // 逐旗对齐的切线（null 允许）：无显式 edge 的旗标由渲染层整条闭合描边补位
    // （Houdini 官方 help 截图：circle 四象限放射线可见 —— 旗标区整圈描边即原版效果，2026-12-18）
    flagEdges: def.flags.map((f) => f.edge),
  }
}

/** 形状的外轮廓（归一 0..1）。CSS 卡片自己画圆角轮廓，这里供将来要真轮廓的形状用。 */
export function shapeOutline(name: unknown): ReadonlyArray<readonly [number, number]> {
  const key = typeof name === 'string' && NODE_SHAPES[name] ? name : 'rect'
  return NODE_SHAPES[key].outline
}

/**
 * 用户手动选形状（属性栏「设置」页形状面板，Houdini 图3）的写口：把 shape 覆写落到
 * data.shape。与 onSetNodeColor 同口径——换数组引用触发 vue-flow 重渲染、不就地改
 * 入参、不碰其它节点与原有字段；shape=null 清掉覆写回到类型默认形状。
 * 非法形状名不写入（脏值不进节点，兜底交给 shapeForNodeType）。
 */
export function setNodeShapeData<T extends { id: string; data?: Record<string, unknown> }>(
  nodes: readonly T[],
  id: string,
  shape: string | null,
): T[] {
  const valid = shape === null || (typeof shape === 'string' && !!NODE_SHAPES[shape])
  if (!valid) return nodes as T[]
  return nodes.map((n) => {
    if (n.id !== id) return n
    const data = { ...(n.data || {}) }
    if (shape) data.shape = shape
    else delete data.shape
    return { ...n, data }
  })
}
