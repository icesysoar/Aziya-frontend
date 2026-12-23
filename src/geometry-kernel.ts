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
import { ATTRIBUTE_LEVELS, isDataCarrier, type AttributeLevel, type AttributeTable, type DataCarrier } from './core-data-carrier.ts'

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

// ─── P3：数据载体在合并 / 分裂 / 子图边界的透传 ─────────────────────────────

type CarrierTopology = NonNullable<DataCarrier['topology']> & { primitiveVertices?: number[][] }
type LayerName = Exclude<AttributeLevel, 'detail'>

interface ResolvedTopology {
  vertexPoint: Record<number, number>
  vertexPrim: Record<number, number>
  primitiveVertices: number[][]
  hasTopology: boolean
  hasPrimitiveVertices: boolean
}

/** 深拷贝纯数据值，避免结果与原载体共享可变对象。 */
function cloneValue<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneValue) as unknown as T
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(v)) out[k] = cloneValue(val)
    return out as T
  }
  return v
}

/** 深拷贝整载体（含非 level/topology 的扩展字段）。 */
function cloneCarrierData(carrier: DataCarrier): DataCarrier {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(carrier)) out[k] = cloneValue(v)
  return out as unknown as DataCarrier
}

/** 属性表元素序号升序列表。 */
function indicesOf(table?: Record<number, unknown>): number[] {
  if (!table) return []
  return Object.keys(table).map(Number).filter(Number.isFinite).sort((a, b) => a - b)
}

/** 属性表元素数（稠密口径，兼容稀疏键）。 */
function countOf(table?: AttributeTable): number {
  const ks = indicesOf(table)
  return ks.length ? ks[ks.length - 1] + 1 : 0
}

/** 数值映射表最大键 + 1。 */
function maxKeyPlusOne(map: Record<number, number>): number {
  const ks = Object.keys(map).map(Number).filter(Number.isFinite)
  return ks.length ? Math.max(...ks) + 1 : 0
}

/** 数值映射表最大值 + 1。 */
function maxValuePlusOne(map: Record<number, number>): number {
  const vs = Object.values(map).map(Number).filter(Number.isFinite)
  return vs.length ? Math.max(...vs) + 1 : 0
}

/** 收集一组属性表的所有属性 key 并集，保留首次出现顺序。 */
function unionTableKeys(tables: (AttributeTable | undefined)[]): string[] {
  const keys: string[] = []
  for (const t of tables) {
    if (!t) continue
    for (const rec of Object.values(t)) {
      if (!rec || typeof rec !== 'object') continue
      for (const k of Object.keys(rec)) if (!keys.includes(k)) keys.push(k)
    }
  }
  return keys
}

/** 载体顶点数：属性表与 topology 取较大值，保证偏移一致。 */
function vertexCountOf(carrier: DataCarrier): number {
  return Math.max(
    countOf(carrier.levels.vertex),
    maxKeyPlusOne(carrier.topology?.vertexPoint ?? {}),
    maxKeyPlusOne(carrier.topology?.vertexPrim ?? {}),
  )
}

/** 归一 topology：vertexPoint / vertexPrim / primitiveVertices 互相补全。 */
function topologyOf(carrier: DataCarrier): ResolvedTopology {
  const topo = carrier.topology as CarrierTopology | undefined
  const vp: Record<number, number> = { ...(topo?.vertexPoint ?? {}) }
  const vt: Record<number, number> = { ...(topo?.vertexPrim ?? {}) }
  const hasPrimitiveVertices = Array.isArray(topo?.primitiveVertices)
  let pvs: number[][] | null = hasPrimitiveVertices ? topo!.primitiveVertices!.map((vs) => [...vs]) : null
  if (!pvs && (Object.keys(vp).length || Object.keys(vt).length)) {
    pvs = Array.from({ length: maxValuePlusOne(vt) }, () => [] as number[])
    for (const vk of indicesOf(vt)) {
      const pi = vt[vk]
      if (pvs[pi]) pvs[pi].push(vp[vk] ?? vk)
    }
  }
  if (pvs && (!Object.keys(vt).length || !Object.keys(vp).length)) {
    let v = 0
    pvs.forEach((vs, pi) => {
      for (const p of vs) {
        vt[v] = pi
        vp[v] = p
        v++
      }
    })
  }
  return { vertexPoint: vp, vertexPrim: vt, primitiveVertices: pvs ?? [], hasTopology: !!topo, hasPrimitiveVertices }
}

/** 载体 detail 层合并：固定 index 0，属性并集、首现存值优先、缺失补 0。 */
function mergedDetail(inputs: DataCarrier[], keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) {
    let found = false
    for (const c of inputs) {
      const recs = Object.values(c.levels.detail ?? {})
      const hit = recs.find((rec) => rec && Object.prototype.hasOwnProperty.call(rec, k))
      if (hit) {
        out[k] = cloneValue(hit[k])
        found = true
        break
      }
    }
    if (!found) out[k] = 0
  }
  return out
}

/** 载体单层稠密合并：元素序号按前序累加偏移，缺失属性补 0。 */
function mergedLayer(
  inputs: DataCarrier[],
  level: LayerName,
  keys: string[],
  counts: number[],
): AttributeTable | undefined {
  if (!inputs.some((c) => c.levels[level] !== undefined) && keys.length === 0) return undefined
  const out: AttributeTable = {}
  let offset = 0
  inputs.forEach((c, idx) => {
    const table = c.levels[level]
    for (let i = 0; i < counts[idx]; i++) {
      const rec = table?.[i]
      const row: Record<string, unknown> = {}
      for (const k of keys) {
        row[k] = rec && Object.prototype.hasOwnProperty.call(rec, k) ? cloneValue(rec[k]) : 0
      }
      out[offset + i] = row
    }
    offset += counts[idx]
  })
  return out
}

/** 载体 topology 合并：顶点/点/面序号按前序各层计数同步偏移。 */
function mergedTopology(inputs: DataCarrier[], offsets: number[][]): CarrierTopology | undefined {
  const vp: Record<number, number> = {}
  const vt: Record<number, number> = {}
  const pvs: number[][] = []
  let any = false
  let anyPvs = false
  inputs.forEach((c, idx) => {
    const [vOff, pOff, primOff] = offsets[idx]
    const topo = c.topology as CarrierTopology | undefined
    if (!topo) return
    any = true
    for (const [v, p] of Object.entries(topo.vertexPoint ?? {})) vp[Number(v) + vOff] = Number(p) + pOff
    for (const [v, pr] of Object.entries(topo.vertexPrim ?? {})) vt[Number(v) + vOff] = Number(pr) + primOff
    if (Array.isArray(topo.primitiveVertices)) {
      anyPvs = true
      for (const vs of topo.primitiveVertices) pvs.push(vs.map((p) => p + pOff))
    }
  })
  if (!any) return undefined
  const out: CarrierTopology = {}
  if (Object.keys(vp).length) out.vertexPoint = vp
  if (Object.keys(vt).length) out.vertexPrim = vt
  if (anyPvs) out.primitiveVertices = pvs
  return out
}

/**
 * Houdini Sop/merge 载体四层合并：属性并集、缺失补 0、输入保序、索引按前序偏移。
 * @returns 单一 DataCarrier；空输入 undefined；单输入返回深拷贝（不改输入）
 */
export function mergeCarriers(carriers: DataCarrier[]): DataCarrier | undefined {
  if (!Array.isArray(carriers) || carriers.length === 0) return undefined
  const valid = carriers.filter(isDataCarrier)
  if (valid.length === 0) return undefined
  if (valid.length === 1) return cloneCarrierData(valid[0])
  if (valid.length > MERGE_MAX_INPUTS) {
    throw new Error(`[合并] 输入数 ${valid.length} 超过 Houdini 上限 ${MERGE_MAX_INPUTS}`)
  }

  const detailKeys = unionTableKeys(valid.map((c) => c.levels.detail))
  const pointKeys = unionTableKeys(valid.map((c) => c.levels.point))
  const primKeys = unionTableKeys(valid.map((c) => c.levels.primitive))
  const vertexKeys = unionTableKeys(valid.map((c) => c.levels.vertex))

  const pointCounts = valid.map((c) => countOf(c.levels.point))
  const primCounts = valid.map((c) => countOf(c.levels.primitive))
  const vertexCounts = valid.map(vertexCountOf)
  const offsets = valid.map((_, idx) => {
    let vOff = 0
    let pOff = 0
    let primOff = 0
    for (let j = 0; j < idx; j++) {
      vOff += vertexCounts[j]
      pOff += pointCounts[j]
      primOff += primCounts[j]
    }
    return [vOff, pOff, primOff]
  })

  const levels: DataCarrier['levels'] = {}
  if (valid.some((c) => c.levels.detail !== undefined)) levels.detail = { 0: mergedDetail(valid, detailKeys) }
  const point = mergedLayer(valid, 'point', pointKeys, pointCounts)
  const primitive = mergedLayer(valid, 'primitive', primKeys, primCounts)
  const vertex = mergedLayer(valid, 'vertex', vertexKeys, vertexCounts)
  if (point) levels.point = point
  if (primitive) levels.primitive = primitive
  if (vertex) levels.vertex = vertex

  const topo = mergedTopology(valid, offsets)
  const extra: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(valid[0])) {
    if (k !== '__carrier__' && k !== 'levels' && k !== 'topology') extra[k] = cloneValue(v)
  }
  return { ...extra, __carrier__: 'aziya.geo.v1', levels, ...(topo ? { topology: topo } : {}) } as DataCarrier
}

/** 老几何对象 → 四层载体，顶点归属同时写入 topology。 */
export function carrierFromGeometry(geo: Geometry): DataCarrier {
  const levels: DataCarrier['levels'] = {}
  if (geo.attributes) levels.detail = { 0: cloneValue(geo.attributes) }
  const point: AttributeTable = {}
  for (let i = 0; i < geo.points.length; i++) {
    point[i] = cloneValue(geo.points[i] as Record<string, unknown>)
  }
  levels.point = point
  const primitive: AttributeTable = {}
  const vertexPoint: Record<number, number> = {}
  const vertexPrim: Record<number, number> = {}
  const primitiveVertices: number[][] = []
  let v = 0
  for (let i = 0; i < geo.primitives.length; i++) {
    const prim = geo.primitives[i]
    const rec: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(prim)) if (k !== 'vertices') rec[k] = cloneValue(val)
    primitive[i] = rec
    const vs = (prim.vertices ?? []).map(Number)
    primitiveVertices.push(vs)
    for (const p of vs) {
      vertexPoint[v] = p
      vertexPrim[v] = i
      v++
    }
  }
  levels.primitive = primitive
  return { __carrier__: 'aziya.geo.v1', levels, topology: { vertexPoint, vertexPrim, primitiveVertices } } as DataCarrier
}

/** 四层载体 → 老几何对象，四层属性不丢、面顶点索引由 topology 还原。 */
export function geometryFromCarrier(carrier: DataCarrier): Geometry {
  const t = topologyOf(carrier)
  let pointCount = Math.max(countOf(carrier.levels.point), maxValuePlusOne(t.vertexPoint))
  let primCount = Math.max(countOf(carrier.levels.primitive), t.primitiveVertices.length, maxValuePlusOne(t.vertexPrim))
  for (const vs of t.primitiveVertices) for (const p of vs) pointCount = Math.max(pointCount, p + 1)

  const points: GeometryPoint[] = []
  for (let i = 0; i < pointCount; i++) {
    const rec = cloneValue((carrier.levels.point?.[i] ?? {}) as Record<string, unknown>)
    if (!isTriple(rec.P)) rec.P = [0, 0, 0]
    points.push(rec as GeometryPoint)
  }
  const verticesByPrim: number[][] = Array.from({ length: primCount }, () => [])
  if (t.primitiveVertices.length) {
    for (let i = 0; i < primCount; i++) verticesByPrim[i] = (t.primitiveVertices[i] ?? []).map(Number)
  } else {
    for (const vk of indicesOf(t.vertexPrim)) {
      const pi = t.vertexPrim[vk]
      if (verticesByPrim[pi]) verticesByPrim[pi].push(t.vertexPoint[vk] ?? vk)
    }
  }
  const primitives: GeometryPrimitive[] = []
  for (let i = 0; i < primCount; i++) {
    const rec = cloneValue((carrier.levels.primitive?.[i] ?? {}) as Record<string, unknown>)
    delete rec.vertices
    rec.vertices = verticesByPrim[i] ?? []
    primitives.push(rec as GeometryPrimitive)
  }
  const detail = carrier.levels.detail?.[0]
  const attributes = detail ? cloneValue(detail) : undefined
  return { points, primitives, ...(attributes ? { attributes } : {}) }
}

/** 载体按元素切分为 count 份，四层与 topology 同步重映射，detail 各份共享副本。 */
export function splitCarrier(carrier: DataCarrier, count = 3): DataCarrier[] {
  const n = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 3
  const t = topologyOf(carrier)
  const pointCount = Math.max(countOf(carrier.levels.point), maxValuePlusOne(t.vertexPoint))
  const primCount = Math.max(countOf(carrier.levels.primitive), t.primitiveVertices.length, maxValuePlusOne(t.vertexPrim))
  const vertexCount = Math.max(countOf(carrier.levels.vertex), maxKeyPlusOne(t.vertexPoint), maxKeyPlusOne(t.vertexPrim))
  const partOfIndex = (i: number, total: number) => Math.min(n - 1, Math.floor((i * n) / Math.max(1, total)))

  const primPart: Record<number, number> = {}
  for (let pi = 0; pi < primCount; pi++) {
    const first = t.primitiveVertices[pi]?.[0]
    primPart[pi] = first !== undefined ? partOfIndex(first, pointCount) : partOfIndex(pi, primCount)
  }
  const vertexPart: Record<number, number> = {}
  for (let v = 0; v < vertexCount; v++) {
    const pi = t.vertexPrim[v]
    const p = t.vertexPoint[v]
    vertexPart[v] = pi !== undefined ? primPart[pi] : p !== undefined ? partOfIndex(p, pointCount) : partOfIndex(v, vertexCount)
  }
  const pointPart: Record<number, number> = {}
  const vertexOwners = new Map<number, number>()
  for (const vk of indicesOf(t.vertexPoint)) {
    const p = t.vertexPoint[vk]
    if (!vertexOwners.has(p)) vertexOwners.set(p, vk)
  }
  for (let p = 0; p < pointCount; p++) {
    const owner = vertexOwners.get(p)
    pointPart[p] = owner !== undefined ? vertexPart[owner] : partOfIndex(p, pointCount)
  }

  const maps = Array.from({ length: n }, () => ({
    point: {} as Record<number, number>,
    prim: {} as Record<number, number>,
    vertex: {} as Record<number, number>,
  }))
  const counters = Array.from({ length: n }, () => ({ point: 0, prim: 0, vertex: 0 }))
  for (let p = 0; p < pointCount; p++) maps[pointPart[p]].point[p] = counters[pointPart[p]].point++
  for (let pi = 0; pi < primCount; pi++) maps[primPart[pi]].prim[pi] = counters[primPart[pi]].prim++
  for (let v = 0; v < vertexCount; v++) maps[vertexPart[v]].vertex[v] = counters[vertexPart[v]].vertex++

  const extra: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(carrier)) {
    if (k !== '__carrier__' && k !== 'levels' && k !== 'topology') extra[k] = cloneValue(v)
  }
  return maps.map((m) => {
    const levels: DataCarrier['levels'] = {}
    if (carrier.levels.detail) levels.detail = cloneTable(carrier.levels.detail)
    if (carrier.levels.point) levels.point = remapTable(carrier.levels.point, m.point)
    if (carrier.levels.primitive) levels.primitive = remapTable(carrier.levels.primitive, m.prim)
    if (carrier.levels.vertex) levels.vertex = remapTable(carrier.levels.vertex, m.vertex)
    const outTopo: CarrierTopology = { vertexPoint: {}, vertexPrim: {} }
    for (const [oldV, localV] of Object.entries(m.vertex)) {
      const v = Number(oldV)
      const p = t.vertexPoint[v]
      const pr = t.vertexPrim[v]
      if (p !== undefined && m.point[p] !== undefined) outTopo.vertexPoint![localV] = m.point[p]
      if (pr !== undefined && m.prim[pr] !== undefined) outTopo.vertexPrim![localV] = m.prim[pr]
    }
    if (t.hasPrimitiveVertices) {
      outTopo.primitiveVertices = []
      for (const [oldPr, localPr] of Object.entries(m.prim)) {
        outTopo.primitiveVertices[localPr] = (t.primitiveVertices[Number(oldPr)] ?? [])
          .map((p) => m.point[p])
          .filter((x): x is number => x !== undefined)
      }
    }
    return { ...extra, __carrier__: 'aziya.geo.v1', levels, ...(t.hasTopology ? { topology: outTopo } : {}) } as DataCarrier
  })
}

/** 深拷贝属性表。 */
function cloneTable(table: AttributeTable): AttributeTable {
  const out: AttributeTable = {}
  for (const [k, rec] of Object.entries(table)) out[Number(k)] = cloneValue(rec)
  return out
}

/** 按旧序号 → 新序号映射复制属性表。 */
function remapTable(table: AttributeTable, map: Record<number, number>): AttributeTable {
  const out: AttributeTable = {}
  for (const [oldIdx, localIdx] of Object.entries(map)) {
    const rec = table[Number(oldIdx)]
    if (rec !== undefined) out[localIdx] = cloneValue(rec)
  }
  return out
}

/** 合并边界分发：优先识别载体，老几何/旧值路径逐字节不变。 */
export function mergeBoundaryValues(inputs: unknown[]): DataCarrier | Geometry | undefined {
  if (!Array.isArray(inputs) || inputs.length === 0) return undefined
  if (inputs.length === 1) return inputs[0] as DataCarrier | Geometry
  if (inputs.length > MERGE_MAX_INPUTS) {
    throw new Error(`[合并] 输入数 ${inputs.length} 超过 Houdini 上限 ${MERGE_MAX_INPUTS}`)
  }
  if (inputs.some(isDataCarrier)) {
    const carriers = inputs.map((v) => (isDataCarrier(v) ? v : isGeometry(v) ? carrierFromGeometry(v) : null))
    if (carriers.every((c): c is DataCarrier => c !== null)) return mergeCarriers(carriers)
  }
  if (inputs.every(isGeometry)) return mergeGeometries(inputs as Geometry[])
  return undefined
}

/** 分裂/子图边界分发：载体按元素切分，老值沿用广播语义。 */
export function splitBoundaryValue(value: unknown, count = 3): unknown[] {
  if (isDataCarrier(value)) return splitCarrier(value, count)
  const n = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 3
  if (Array.isArray(value)) return value.slice(0, n)
  return Array.from({ length: n }, () => value)
}

// ─── U3：几何并集语义守卫（复用 mergeCarriers 判据） ──────────────────────────

export interface MergeSemanticsReport { ok: boolean; violations: string[] }

function sameAttrValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameAttrValue(x, b[i]))
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort()
    const kb = Object.keys(b).sort()
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameAttrValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  }
  return false
}

function levelCountFor(c: DataCarrier, level: AttributeLevel): number {
  if (level === 'vertex') return vertexCountOf(c)
  return countOf(c.levels[level])
}

/** 校验合并结果：四层属性并集、缺失补 0、输入保序、索引偏移与 topology 一致。 */
export function checkMergeCarrierSemantics(inputs: DataCarrier[], merged: DataCarrier): MergeSemanticsReport {
  const violations: string[] = []
  if (!Array.isArray(inputs) || inputs.length === 0) return { ok: false, violations: ['输入为空'] }
  const valid = inputs.filter(isDataCarrier)
  if (valid.length === 0 || !isDataCarrier(merged)) return { ok: false, violations: ['输入或结果不是合法载体'] }

  for (const level of ATTRIBUTE_LEVELS) {
    const hasAny = valid.some((c) => c.levels[level] !== undefined)
    if (!hasAny) {
      if (merged.levels[level] !== undefined) violations.push(`${level}: 输入无该层却多出层`)
      continue
    }
    const keys = unionTableKeys(valid.map((c) => c.levels[level]))
    const counts = level === 'detail' ? [1] : valid.map((c) => levelCountFor(c, level))
    const expectedCount = level === 'detail' ? 1 : counts.reduce((a, b) => a + b, 0)
    if (countOf(merged.levels[level]) !== expectedCount) {
      violations.push(`${level}: 元素数应为 ${expectedCount}（保序累加），实际 ${countOf(merged.levels[level])}`)
    }
    if (level === 'detail') {
      const row = merged.levels.detail?.[0]
      const rowKeys = row ? Object.keys(row) : []
      if (rowKeys.length !== keys.length || keys.some((k) => !rowKeys.includes(k))) {
        violations.push(`detail/0: 属性并集不符（期望 ${keys.join(',')}）`)
      } else {
        for (const k of keys) {
          const first = valid.find((c) => {
            const rec = c.levels.detail?.[0]
            return rec && Object.prototype.hasOwnProperty.call(rec, k)
          })
          if (!sameAttrValue(row?.[k], first ? (first.levels.detail?.[0] as Record<string, unknown>)[k] : 0)) {
            violations.push(`detail/0/${k}: 首现存值或补 0 不符`)
          }
        }
      }
      continue
    }
    let offset = 0
    valid.forEach((c, idx) => {
      for (let i = 0; i < counts[idx]; i++) {
        const row = merged.levels[level]?.[offset + i]
        const rowKeys = row ? Object.keys(row) : []
        if (rowKeys.length !== keys.length || keys.some((k) => !rowKeys.includes(k))) {
          violations.push(`${level}/${offset + i}: 属性并集不符（期望 ${keys.join(',')}）`)
          continue
        }
        const src = c.levels[level]?.[i]
        for (const k of keys) {
          const expected = src && Object.prototype.hasOwnProperty.call(src, k) ? src[k] : 0
          if (!sameAttrValue(row?.[k], expected)) {
            violations.push(`${level}/${offset + i}/${k}: 缺失补 0 或保序值不符（输入 #${idx}）`)
          }
        }
      }
      offset += counts[idx]
    })
  }

  const countsByLevel = ATTRIBUTE_LEVELS.map((lv) => valid.map((c) => levelCountFor(c, lv)))
  const offsets = valid.map((_, idx) => {
    let vOff = 0
    let pOff = 0
    let primOff = 0
    for (let j = 0; j < idx; j++) {
      vOff += countsByLevel[0][j]
      pOff += countsByLevel[1][j]
      primOff += countsByLevel[2][j]
    }
    return [vOff, pOff, primOff]
  })
  const expectedTopo = mergedTopology(valid, offsets)
  if (expectedTopo || merged.topology) {
    const expected = expectedTopo ?? {}
    const actual = (merged.topology ?? {}) as CarrierTopology
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
    for (const k of keys) {
      if (!sameAttrValue((actual as Record<string, unknown>)[k], (expected as Record<string, unknown>)[k])) {
        violations.push(`topology/${k}: 保序偏移不一致`)
      }
    }
  }
  return { ok: violations.length === 0, violations }
}

/** 守卫断言：并集 / 补 0 / 保序语义回退即抛错，否则原样返回结果。 */
export function assertMergeCarrierSemantics(inputs: DataCarrier[], merged: DataCarrier): DataCarrier {
  const report = checkMergeCarrierSemantics(inputs, merged)
  if (!report.ok) throw new Error(`几何并集/补 0/保序语义回退: ${report.violations.join('; ')}`)
  return merged
}
