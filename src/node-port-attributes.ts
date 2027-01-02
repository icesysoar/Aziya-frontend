// node-port-attributes.ts — 端口属性流（Houdini attribute 的最小形状）：声明字段，按名取
// 壳只给通用规则：spec 放 def.port_attributes，消费放 def.input_attributes，不认任何具体业务节点
// 旧节点两个字段都不带 ⇒ 全 null ⇒ projectAttributes 整包原样返回，行为逐字节不变

import { isDataCarrier } from './core-data-carrier.ts'
import { parsePortName } from './node-port-types.ts'

const CARRIER_INPUT_KEY = '__carrier__'

export type AttributeSpec = Record<string, string>

export interface ProjectionCtx {
  port: string
  upstreamPort?: string
}

export interface ProjectionResult {
  value: unknown
  error?: string
}

// 上游端口声明的字段表：{ 字段名: 类型名 }；没声明返回 null
export function specOf(def: unknown, port: string): AttributeSpec | null {
  if (!def || typeof def !== 'object') return null
  const decl = (def as Record<string, unknown>).port_attributes
  if (!decl || typeof decl !== 'object' || Array.isArray(decl)) return null
  const spec = (decl as Record<string, unknown>)[port]
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null
  const out: AttributeSpec = {}
  for (const [k, v] of Object.entries(spec as Record<string, unknown>)) {
    if (typeof k === 'string' && typeof v === 'string') out[k] = v
  }
  return Object.keys(out).length ? out : null
}

// 下游端口声明的消费字段清单；没声明返回 null（=整包吞，旧行为）
export function consumedOf(def: unknown, port: string): string[] | null {
  if (!def || typeof def !== 'object') return null
  const decl = (def as Record<string, unknown>).input_attributes
  if (!decl || typeof decl !== 'object' || Array.isArray(decl)) return null
  const list = (decl as Record<string, unknown>)[port]
  if (!Array.isArray(list)) return null
  const out = list.filter((x): x is string => typeof x === 'string' && !!x)
  return out.length ? out : null
}

function expectedType(typeName: string): string | null {
  const t = String(typeName).toUpperCase()
  if (t === 'STRING' || t === 'TEXT' || t === 'STR') return 'string'
  if (['NUMBER', 'INT', 'INTEGER', 'FLOAT', 'NUM'].includes(t)) return 'number'
  if (['BOOL', 'BOOLEAN'].includes(t)) return 'boolean'
  if (t === 'ARRAY' || t === 'LIST') return 'array'
  if (t === 'OBJECT' || t === 'DICT') return 'object'
  return null // DATA / ANY / * 等通配符不校验
}

function actualType(v: unknown): string {
  if (Array.isArray(v)) return 'array'
  if (v === null) return 'null'
  return typeof v
}

function isPlainObject(v: unknown): boolean {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

// 按消费清单投影：spec 或 consumed 缺一个就整包原样；否则只留消费字段，错字段/错类型给人话错误
export function projectAttributes(value: unknown, spec: AttributeSpec | null, consumed: string[] | null, ctx: ProjectionCtx): ProjectionResult {
  if (!spec || !consumed) return { value }
  const port = ctx.port || '?'
  const from = ctx.upstreamPort ? `（来自上游端口 ${ctx.upstreamPort}）` : ''
  if (!isPlainObject(value)) {
    return { value, error: `输入端口 ${port}${from} 声明了按字段取值，但上游给的不是字段对象（收到 ${actualType(value)}）` }
  }
  const obj = value as Record<string, unknown>
  const available = Object.keys(spec)
  const out: Record<string, unknown> = {}
  for (const field of consumed) {
    if (!(field in spec)) {
      return { value, error: `输入端口 ${port}${from} 请求字段「${field}」，上游声明里没有这个字段；可用字段：${available.join('、') || '(无)'}` }
    }
    if (!(field in obj)) {
      return { value, error: `输入端口 ${port}${from} 请求字段「${field}」，上游这次没给出这个字段` }
    }
    const want = expectedType(spec[field])
    const got = actualType(obj[field])
    if (want && want !== got) {
      return { value, error: `输入端口 ${port}${from} 字段「${field}」类型不符：声明 ${spec[field]}（${want}），实际 ${got}` }
    }
    out[field] = obj[field]
  }
  return { value: out }
}

function hasCarrier(v: unknown): boolean {
  return isDataCarrier(v) || (Array.isArray(v) && v.some(isDataCarrier))
}

function carrierViewOf(inputs: Record<string, unknown>): { byPort: Record<string, unknown[]>; carriers: unknown[] } | null {
  const byPort: Record<string, unknown[]> = {}
  const carriers: unknown[] = []
  for (const [port, v] of Object.entries(inputs)) {
    if (port === CARRIER_INPUT_KEY) continue
    const found: unknown[] = []
    if (isDataCarrier(v)) found.push(v)
    else if (Array.isArray(v)) {
      for (const item of v) if (isDataCarrier(item)) found.push(item)
    }
    if (found.length) { byPort[port] = found; carriers.push(...found) }
  }
  return carriers.length ? { byPort, carriers } : null
}

// 对一颗节点的所有输入投影：读本节点 input_attributes + 各入边源节点的 port_attributes
// 返回错误数组（不 throw，交给引擎按它的错误口径记）；无声明的节点零改动、零开销
export function projectNodeInputs(
  inputs: Record<string, unknown>,
  node: unknown,
  edges: unknown[],
  ctx: {
    nodeMap: Map<string, { type?: string; data?: Record<string, unknown> }>
    getDef: (type: string) => unknown
  },
): { inputs: Record<string, unknown>; errors: string[]; warnings: string[] } {
  const nodeData = (node as { data?: Record<string, unknown> })?.data
  const nodeType = String(nodeData?.nodeType || (node as { type?: string })?.type || '')
  const selfDef = ctx.getDef(nodeType)
  const errors: string[] = []
  const warnings: string[] = []
  const out: Record<string, unknown> = { ...inputs }
  const nodeId = (node as { id?: string })?.id
  const incoming = ((edges || []) as Array<Record<string, unknown>>).filter((e) => e.target === nodeId)
  // 候选 6：定义查不到时整包跳过投影，从前静默；有入边就说明这颗确实在吃上游数据，出一条警告（非致命，不改执行结果）。
  if (!selfDef && incoming.length) warnings.push(`节点 ${nodeType} 找不到节点定义，属性投影已跳过：上游字段会整包透传`)
  for (const e of incoming) {
    if (e.target !== nodeId) continue
    const dstPort = parsePortName(e.targetHandle) || 'INPUT'
    const consumed = consumedOf(selfDef, dstPort)
    if (!consumed) continue
    const srcNode = ctx.nodeMap.get(String(e.source))
    const srcType = String(srcNode?.data?.nodeType || srcNode?.type || '')
    if (hasCarrier(out[dstPort])) continue // 载体走自身 levels，不做字段过滤（锁定契约：投影不删载体输入）
    const srcPort = parsePortName(e.sourceHandle) || 'OUT'
    const spec = specOf(ctx.getDef(srcType), srcPort)
    const r = projectAttributes(out[dstPort], spec, consumed, { port: dstPort, upstreamPort: srcPort })
    if (r.error) errors.push(r.error)
    else out[dstPort] = r.value
  }
  const view = carrierViewOf(out)
  if (view) {
    Object.defineProperty(out, CARRIER_INPUT_KEY, {
      value: view, enumerable: false, configurable: true, writable: true,
    })
  }
  return { inputs: out, errors, warnings }
}
