/**
 * node-wire-angle.ts — 端口角度进连线（末梢通电）的纯逻辑层。
 * ============================================================================
 * angle 的真相源是 node-shapes.generated.ts 的 [x, y, angle] 锚点，由
 * node-port-anchors.ts 的 anchorForPort() 按「形状+方向+槽位」取出。本模块把它
 * 接到连线的出线法线上：边组件（node-houdini-edge.ts）从两端 node 上下文反查
 * 角度，转成屏幕法线单位向量，喂给 beltPath —— 取代只用上下左右四方向的旧行为。
 *
 * opt-in 纪律（与端口锚点渲染一致）：
 *   · 精确登记节点（isExplicitShapeType）或 data.portAnchors===true 才启用；
 *   · 其余节点一律 null ⇒ 边组件回退 normalOf(position)，零视觉变化；
 *   · 形状名 data.shape 覆写优先，与渲染层 shapeForNodeType 同一口径。
 *
 * 纯函数、不碰 DOM、不依赖 vue-flow —— 便于单测锁住这条末梢。
 */
import { shapeForNodeType } from './node-shape-registry.ts'
import { isExplicitShapeType } from './node-shape-map.ts'
import { anchorForPort } from './node-port-anchors.ts'

export interface Vec2 { x: number, y: number }

/** 边一端能拿到的最小 node 上下文（vue-flow node 的 type + data 子集）。 */
export interface WireNodeRef {
  type?: unknown
  data?: unknown
}

/**
 * Houdini 端口角度 → 屏幕坐标下的**外法线单位向量**。
 *
 * Houdini NodeShapes 的 angle 是数学坐标（度）：0=+x(右)、90=+y(上)、
 * 270/-90=−y(下)。屏幕 y 轴朝下，故：
 *   vec = (cos θ, −sin θ)
 * 校验：θ=90 → (0,−1) 朝上（输入口）；θ=270 → (0,1) 朝下（输出口）；
 *       θ=94.2 → (−0.073,−0.997) 略偏左的朝上法线（wq/memory 首口弧线）。
 * 非有限角度一律 null（坏数据不产法线，调用方回退四方向，画布不能炸）。
 */
export function angleToNormal(angle: number | null | undefined): Vec2 | null {
  if (typeof angle !== 'number' || !Number.isFinite(angle)) return null
  const rad = (angle * Math.PI) / 180
  return { x: Math.cos(rad), y: -Math.sin(rad) }
}

/**
 * 从边一端的 node 上下文反查该端口的 Houdini 角度（deg）。
 * @param node   vue-flow node（读 type 与 data.shape / data.portAnchors）
 * @param dir    'input'（目标端/入口）| 'output'（源端/出口）
 * @param slot   端口在这一侧的槽位序号（0-based）
 * @param total  这一侧的端口总数
 * @returns 角度（deg）；未启用 opt-in / 槽位无锚点 / 端口数超锚点数 → null
 */
export function wireAngleOf(
  node: WireNodeRef | null | undefined,
  dir: 'input' | 'output',
  slot: number,
  total: number,
): number | null {
  const type = node?.type
  const data = (node?.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>
  // opt-in：精确登记类型 或 显式 data.portAnchors=true（与 node-registry 同一判据）
  const enabled = (typeof type === 'string' && isExplicitShapeType(type)) || data.portAnchors === true
  if (!enabled) return null
  const shape = shapeForNodeType(type, data.shape)
  const anchor = anchorForPort(shape, dir, slot, total)
  return anchor ? anchor.angle : null
}

/**
 * 边端法线的统一出口：有角度用角度法线，无角度（null）原样回退调用方给的四方向法线。
 * 回退返回**同一个对象引用**（不多造；也便于测试断言「就是那个回退值」）。
 */
export function normalForWireEnd(angle: number | null | undefined, fallback: Vec2): Vec2 {
  const n = angleToNormal(angle)
  return n ?? fallback
}

/**
 * 从 nodeDef 的端口定义里定位某端口名在同侧的槽位 { slot, total }。
 * 与 node-registry 收集 allInputs/allOutputs 的口径一致：
 *   · 输入 = input.required 的 key 依次 + input.optional 的 key 依次（跳过下划线开头）；
 *   · 输出 = output_name 数组（缺省回退 output）。
 * 找不到（如 widget 口 / 旧格式 / 动态子图口）→ null，调用方回退四方向，不硬造角度。
 */
export function portIndexInDef(
  def: unknown,
  portName: string,
  dir: 'input' | 'output',
): { slot: number, total: number } | null {
  if (!def || typeof def !== 'object' || !portName) return null
  const d = def as Record<string, any>
  let names: string[]
  if (dir === 'output') {
    const src = Array.isArray(d.output_name) ? d.output_name : Array.isArray(d.output) ? d.output : null
    if (!src) return null
    names = src.map((n: unknown) => String(n))
  } else {
    const inp = d.input
    if (!inp || typeof inp !== 'object') return null
    const req = inp.required && typeof inp.required === 'object' ? Object.keys(inp.required) : []
    const opt = inp.optional && typeof inp.optional === 'object' ? Object.keys(inp.optional) : []
    names = [...req, ...opt].filter((n: string) => !n.startsWith('_'))
  }
  const slot = names.indexOf(portName)
  return slot < 0 ? null : { slot, total: names.length }
}

/**
 * 边组件一步到位：从 sourceHandle/targetHandle（"type:名:TYPE"）取端口名，
 * 在 def 里定位槽位 → 反查形状角度 → 转屏幕法线。任何一步失败都回退 fallback（四方向）。
 * 这是通电的唯一入口；node-houdini-edge.ts 只调它，不自己拼解析逻辑。
 */
export function wireNormalForHandle(
  node: WireNodeRef | null | undefined,
  def: unknown,
  handleId: unknown,
  dir: 'input' | 'output',
  fallback: Vec2,
): Vec2 {
  if (typeof handleId !== 'string' || handleId.indexOf('type:') !== 0) return fallback
  const seg = handleId.split(':')
  const portName = seg[1] || ''
  const idx = portIndexInDef(def, portName, dir)
  if (!idx) return fallback
  const angle = wireAngleOf(node, dir, idx.slot, idx.total)
  return normalForWireEnd(angle, fallback)
}
