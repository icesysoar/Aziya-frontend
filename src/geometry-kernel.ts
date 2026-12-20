/**
 * geometry-kernel.ts — 最小几何内核（票 01）
 * ============================================================================
 * Houdini Sop/merge 几何合并的纯函数实现。只做数据层，不碰界面、不碰节点执行器。
 *
 * 一手依据：
 *   · SideFX 官方 merge 文档：多输入并成单一 geometry 流；MergeAttributes 示例
 *     「all incoming attributes applied to all input geometry」「values set to zero」
 *     ⇒ 属性取并集、缺失补 0（不是继承上游值）。
 *   · 官方 opwire 文档：多输入节点「inputs are filled up consecutively」
 *     ⇒ 输入保序，面顶点索引按前序点数累加偏移。
 *   · 上限 9999：SideFX 官方 merge 文档，常量单一真源在 core-nodes.ts。
 *
 * 设计约束：
 *   · 纯函数，不改输入对象（G8）；
 *   · 单输入 no-op 返回同一引用（G4）；
 *   · 属性只覆盖 point / primitive / detail 三级，vertex 级列范围外；
 *   · 非几何对象由 isGeometry 拒绝，兼容分支由执行器层处理（票 03）。
 */
import { MERGE_MAX_INPUTS } from './core-nodes.ts'

export interface GeometryPoint {
  P: [number, number, number]
  [key: string]: unknown
}

export interface GeometryPrimitive {
  vertices: number[]
  [key: string]: unknown
}

export interface Geometry {
  points: GeometryPoint[]
  primitives: GeometryPrimitive[]
  attributes?: Record<string, unknown>
}

/** 结构字段不是属性：补 0 时跳过，避免把 P / vertices 当属性并集。 */
const STRUCTURAL_KEYS = new Set(['P', 'vertices'])

function isTriple(v: unknown): v is [number, number, number] {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number')
}

/**
 * 几何类型守卫。形状必须满足：
 *   points 是数组、每点 P 为三元数；primitives 是数组、每面 vertices 为数数组。
 * 旧 JS 值路径（数组/对象/标量）全部判假，交给执行器兼容分支。
 */
export function isGeometry(v: unknown): v is Geometry {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Partial<Geometry>
  if (!Array.isArray(o.points) || !Array.isArray(o.primitives)) return false
  for (const p of o.points) {
    if (!p || typeof p !== 'object' || !isTriple(p.P)) return false
  }
  for (const prim of o.primitives) {
    if (!prim || typeof prim !== 'object' || !Array.isArray(prim.vertices)) return false
    if (!prim.vertices.every((n) => typeof n === 'number')) return false
  }
  return true
}

/** 收集一组对象的属性 key 并集（跳过结构字段）。 */
function unionKeys(items: Record<string, unknown>[]): string[] {
  const keys: string[] = []
  for (const item of items) {
    for (const k of Object.keys(item)) {
      if (STRUCTURAL_KEYS.has(k)) continue
      if (!keys.includes(k)) keys.push(k)
    }
  }
  return keys
}

/** 复制对象并补齐缺失属性为 0；结构字段原样保留。 */
function withAttributes(item: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) {
    out[k] = Object.prototype.hasOwnProperty.call(item, k) ? item[k] : 0
  }
  // 结构字段单独复制（P / vertices 不在 keys 里）
  for (const k of STRUCTURAL_KEYS) {
    if (Object.prototype.hasOwnProperty.call(item, k)) out[k] = item[k]
  }
  // keys 之外的自有字段（理论上没有，防御性保留）
  for (const k of Object.keys(item)) {
    if (!(k in out) && !STRUCTURAL_KEYS.has(k)) out[k] = item[k]
  }
  return out
}

/**
 * Houdini Sop/merge 几何合并。
 * @returns 单一 Geometry；空输入 undefined；单输入原样返回（no-op）
 * @throws 输入数超过 MERGE_MAX_INPUTS
 */
export function mergeGeometries(inputs: Geometry[]): Geometry | undefined {
  if (!Array.isArray(inputs) || inputs.length === 0) return undefined
  if (inputs.length === 1) return inputs[0]
  if (inputs.length > MERGE_MAX_INPUTS) {
    throw new Error(`[合并] 输入数 ${inputs.length} 超过 Houdini 上限 ${MERGE_MAX_INPUTS}`)
  }

  // 属性并集：点 / 面 / detail 三级各自取 key 并集
  const pointKeys = unionKeys(inputs.flatMap((g) => g.points as Record<string, unknown>[]))
  const primKeys = unionKeys(inputs.flatMap((g) => g.primitives as Record<string, unknown>[]))
  const detailKeys = unionKeys(inputs.map((g) => (g.attributes || {}) as Record<string, unknown>))

  const points: GeometryPoint[] = []
  const primitives: GeometryPrimitive[] = []
  let offset = 0

  for (const input of inputs) {
    for (const p of input.points) {
      points.push(withAttributes(p as Record<string, unknown>, pointKeys) as GeometryPoint)
    }
    for (const prim of input.primitives) {
      const fields = withAttributes(prim as Record<string, unknown>, primKeys)
      // 面顶点索引按前序点数偏移（Houdini 多输入连续编号）
      fields.vertices = (prim.vertices as number[]).map((v) => v + offset)
      primitives.push(fields as GeometryPrimitive)
    }
    offset += input.points.length
  }

  const attributes: Record<string, unknown> = {}
  for (const g of inputs) {
    for (const k of detailKeys) {
      if (!Object.prototype.hasOwnProperty.call(attributes, k)) {
        attributes[k] = Object.prototype.hasOwnProperty.call(g.attributes || {}, k)
          ? (g.attributes as Record<string, unknown>)[k]
          : 0
      }
    }
  }

  return { points, primitives, attributes }
}
