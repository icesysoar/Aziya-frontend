// core-carrier-nodes.ts — 把 T1 的 8 个载体原语注册为 core.carrier.* 通用节点（IN:DATA → OUT:DATA）。
// 这是通用算子（carrier 原语 → 节点），不含任何具体业务节点。

import { applyPrimitive, PRIMITIVES, type PrimitiveName, type PrimitiveParams, type DataCarrier } from './core-data-carrier.ts'
import { registerNodeCapability } from './node-capability.ts'

export interface CarrierNodeSpec {
  type: string
  primitive: PrimitiveName
  title: string
  description: string
  /** 该原语必填的参数键（selftest 与文档用，不强制填默认值） */
  requiredParams: string[]
}

/** 8 个原语 → 8 个节点（键顺序即注册顺序） */
export const CARRIER_NODE_SPECS: readonly CarrierNodeSpec[] = [
  { type: "core.carrier.create", primitive: "create", title: "载体 · 创建属性", description: "在指定粒度/元素创建属性；同名冲突报错。参数：level/element/name/type/value。", requiredParams: ["level", "name", "type"] },
  { type: "core.carrier.delete", primitive: "delete", title: "载体 · 删除属性", description: "删除指定粒度/元素的属性（缺失不报错）。参数：level/element/name。", requiredParams: ["level", "name"] },
  { type: "core.carrier.rename", primitive: "rename", title: "载体 · 重命名属性", description: "保留值改名；目标名已存在报错。参数：level/element/oldName/newName。", requiredParams: ["level", "oldName", "newName"] },
  { type: "core.carrier.cast", primitive: "cast", title: "载体 · 类型转换", description: "按 7 类型闭表转换属性；非法类型或转换失败报错。参数：level/element/name/type。", requiredParams: ["level", "name", "type"] },
  { type: "core.carrier.set", primitive: "set", title: "载体 · 赋值属性", description: "常量或受限表达式赋值（expression 走 evalParamExpression）。参数：level/element/name/value|expression。", requiredParams: ["level", "name"] },
  { type: "core.carrier.group", primitive: "group", title: "载体 · 建组", description: "按元素/范围/通配/条件建组。参数：level/groupName/match/range/elements/condition。", requiredParams: ["level", "groupName"] },
  { type: "core.carrier.blast", primitive: "blast", title: "载体 · 删除元素", description: "按条件/组/范围删除元素并重排。参数：level/groupName/range/elements/condition。", requiredParams: ["level"] },
  { type: "core.carrier.transform", primitive: "transform", title: "载体 · 数值变换", description: "对选中元素数值属性做 scale/offset/表达式变换。参数：level/name/scale/offset/expression。", requiredParams: [] },
]

/** 粒度 / 属性类型选项（控件下拉） */
const LEVEL_OPTIONS = [
  { label: 'vertex 顶点', value: 'vertex' },
  { label: 'point 点', value: 'point' },
  { label: 'primitive 面', value: 'primitive' },
  { label: 'detail 细节', value: 'detail' },
]
const TYPE_OPTIONS = ['int', 'float', 'vector', 'vector2', 'vector4', 'string', 'array'].map((t) => ({ label: t, value: t }))

/** 各原语的参数控件（[widget 词, meta]，壳 capability 契约；控件值回来多为字符串，执行前归一） */
function carrierWidgetsFor(primitive: PrimitiveName): Record<string, [string, Record<string, unknown>]> {
  const level: [string, Record<string, unknown>] = ['select', { widget_type: 'select', label: '粒度', default: 'point', options: LEVEL_OPTIONS }]
  const element: [string, Record<string, unknown>] = ['number', { widget_type: 'number', label: '元素序号', default: 0 }]
  const str = (label: string): [string, Record<string, unknown>] => ['string', { widget_type: 'string', label, default: '' }]
  const typeSelect = (label: string): [string, Record<string, unknown>] => ['select', { widget_type: 'select', label, default: 'float', options: TYPE_OPTIONS }]
  switch (primitive) {
    case 'create':
      return { level, element, name: str('属性名'), type: typeSelect('属性类型'), value: str('初值（数字/JSON/文本）') }
    case 'delete':
      return { level, element, name: str('属性名') }
    case 'rename':
      return { level, element, oldName: str('旧属性名'), newName: str('新属性名') }
    case 'cast':
      return { level, element, name: str('属性名'), type: typeSelect('目标类型') }
    case 'set':
      return { level, element, name: str('属性名'), value: str('值'), expression: str('表达式（@属性 可读载体）') }
    case 'group':
      return { level, groupName: str('组名'), condition: str('条件（如 @P.x > 0.5）'), elements: str('元素列表（如 0,1 或 [0,1]）') }
    case 'blast':
      return { level, groupName: str('组名'), condition: str('条件（如 @P.x > 0.5）'), elements: str('元素列表（如 0,1 或 [0,1]）') }
    case 'transform':
      return { level, element, name: str('属性名'), scale: str('缩放（数值或数组）'), offset: str('偏移（数值或数组）'), expression: str('增量表达式（@属性）') }
    default:
      return { level }
  }
}

function parseMaybeNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined
  if (typeof raw !== 'string') return undefined
  const s = raw.trim()
  if (!s) return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

/** 数值或数值数组（"2" / "[1,2,3]" / "1,2,3" / [1,2]） */
function parseNumberOrList(raw: unknown): number | number[] | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined
  if (Array.isArray(raw)) {
    const nums = raw.map(Number)
    return nums.every(Number.isFinite) ? nums : undefined
  }
  if (typeof raw !== 'string') return undefined
  const s = raw.trim()
  if (!s) return undefined
  try {
    const parsed: unknown = JSON.parse(s)
    if (typeof parsed === 'number' && Number.isFinite(parsed)) return parsed
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'number' && Number.isFinite(x))) return parsed as number[]
  } catch { /* 不是 JSON：下面按逗号/空白拆 */ }
  if (/[\s,]/.test(s)) {
    const nums = s.split(/[\s,]+/).filter(Boolean).map(Number)
    return nums.length && nums.every(Number.isFinite) ? nums : undefined
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

function parseNumberList(raw: unknown): number[] | undefined {
  const v = parseNumberOrList(raw)
  if (v === undefined) return undefined
  return Array.isArray(v) ? v : [v]
}

function parseMaybeJsonValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  const s = raw.trim()
  if (!s) return undefined
  try { return JSON.parse(s) } catch { return raw }
}

function parseBoolValue(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw
  if (typeof raw !== 'string') return undefined
  const s = raw.trim().toLowerCase()
  if (s === 'true' || s === '1') return true
  if (s === 'false' || s === '0') return false
  return undefined
}

/**
 * 控件值（多为字符串）→ PrimitiveParams：
 * 数值键归一、列表拆分、布尔解析、空串剔除；不认识的键原样保留（匹配属性名/表达式/组名等字符串）。
 */
export function normalizeCarrierWidgets(widgets: Record<string, unknown> | null | undefined): PrimitiveParams {
  const src = (widgets ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(src)) {
    if (raw === undefined || raw === null) continue
    if (typeof raw === 'string' && raw.trim() === '') continue
    out[key] = raw
  }
  const element = parseMaybeNumber(out.element)
  if (element !== undefined) out.element = element
  else delete out.element
  for (const key of ['scale', 'offset'] as const) {
    if (!(key in out)) continue
    const v = parseNumberOrList(out[key])
    if (v !== undefined) out[key] = v
    else delete out[key]
  }
  if ('elements' in out) {
    const list = parseNumberList(out.elements)
    if (list !== undefined) out.elements = list
    else delete out.elements
  }
  if ('range' in out) {
    const list = parseNumberList(out.range)
    if (list && list.length === 2) out.range = [list[0], list[1]]
    else delete out.range
  }
  for (const key of ['invert', 'deleteGroup'] as const) {
    if (!(key in out)) continue
    const b = parseBoolValue(out[key])
    if (b !== undefined) out[key] = b
    else delete out[key]
  }
  if ('value' in out) {
    // 明确声明 string 类型且值是字符串时保留原文（"42" 不解析成数字）
    const keepString = out.type === 'string' && typeof out.value === 'string'
    if (!keepString) out.value = parseMaybeJsonValue(out.value)
  }
  return out as PrimitiveParams
}

/** 单个节点执行器：IN:DATA → applyPrimitive → OUT:DATA */
export function carrierNodeExecutor(spec: CarrierNodeSpec) {
  return (inputs: Record<string, unknown>, widgets: Record<string, unknown>): Record<string, unknown> => {
    const params = normalizeCarrierWidgets(widgets)
    const carrier = inputs?.IN as DataCarrier
    return { OUT: applyPrimitive(carrier, spec.primitive, params) }
  }
}

function carrierCapability(spec: CarrierNodeSpec) {
  const block = "shell:core:carrier:" + spec.primitive
  return {
    type: spec.type,
    canvas: {
      title: spec.title,
      icon: "cube",
      category: "载体",
      description: spec.description,
      ports: {
        input: { IN: { type: "DATA", zone: "top", required: true } },
        output: { OUT: { type: "DATA", zone: "bottom" } },
      },
      widgets: carrierWidgetsFor(spec.primitive),
    },
    app: { panel: { fields: [] } },
    usage: { block },
    data: { defaults: {} },
    executor: carrierNodeExecutor(spec),
  }
}

/** 注册 8 个 core.carrier.* 节点；返回 disposer（逐个注销能力包，执行器随能力包级联清理） */
export function registerCarrierNodes(): () => void {
  const disposers: Array<() => void> = []
  for (const spec of CARRIER_NODE_SPECS) {
    const d = registerNodeCapability(carrierCapability(spec) as never)
    if (!d) throw new Error("registerCarrierNodes: 节点被宿主拒绝注册 " + spec.type)
    disposers.push(d)
  }
  return () => { for (const d of disposers) d() }
}

/** 供自测/目录列举：8 个节点类型名 */
export const CARRIER_NODE_TYPES: readonly string[] = CARRIER_NODE_SPECS.map((s) => s.type)

/** 自测：注册 → 端口 → 执行 → 注销 */
export async function selftest(): Promise<void> {
  const { listNodeCapabilities } = await import("./node-capability.ts")
  const { NODE_EXECUTORS } = await import("./node-executors.ts")
  const dispose = registerCarrierNodes()
  try {
    const caps = listNodeCapabilities()
    const mine = caps.filter((t) => t.startsWith("core.carrier."))
    if (mine.length !== 8) throw new Error("注册节点数应为 8，实际 " + mine.length)
    for (const spec of CARRIER_NODE_SPECS) {
      if (!mine.includes(spec.type)) throw new Error("缺少节点 " + spec.type)
      const cap = (await import("./node-capability.ts")).getNodeCapability(spec.type) as any
      if (!cap) throw new Error("能力包不存在 " + spec.type)
      const inp = cap.canvas?.ports?.input || {}
      const out = cap.canvas?.ports?.output || {}
      if (inp.IN?.type !== "DATA") throw new Error(spec.type + " 输入端口应为 IN:DATA")
      if (out.OUT?.type !== "DATA") throw new Error(spec.type + " 输出端口应为 OUT:DATA")
      if (typeof (NODE_EXECUTORS as Record<string, unknown>)[spec.type] !== "function") throw new Error(spec.type + " 无执行器")
    }
    // 真执行一个：set 赋值
    const base: DataCarrier = { __carrier__: "aziya.geo.v1", levels: { point: { 0: { P: [1, 2, 3] } } } }
    const setSpec = CARRIER_NODE_SPECS.find((s) => s.primitive === "set")!
    const out = carrierNodeExecutor(setSpec)({ IN: base }, { level: "point", element: 0, name: "x", value: 7 })
    const o = out.OUT as DataCarrier
    if (o.levels.point?.[0]?.x !== 7) throw new Error("set 执行结果不符")
    // 真执行一个：create 建新属性
    const createSpec = CARRIER_NODE_SPECS.find((s) => s.primitive === "create")!
    const c2 = carrierNodeExecutor(createSpec)({ IN: base }, { level: "point", element: 0, name: "vel", type: "vector", value: [4, 5, 6] })
    const c2o = c2.OUT as DataCarrier
    if (JSON.stringify(c2o.levels.point?.[0]?.vel) !== JSON.stringify([4, 5, 6])) throw new Error("create 执行结果不符")
  } finally {
    dispose()
  }
  const after = (await import("./node-capability.ts")).listNodeCapabilities().filter((t) => t.startsWith("core.carrier."))
  if (after.length !== 0) throw new Error("注销后仍有残留节点: " + after.join(","))
  console.log("nodes=8")
}

if (typeof process !== "undefined" && process.argv && process.argv.includes("--selftest")) {
  selftest().then(() => { process.exit(0) }).catch((e) => { console.error("selftest FAILED: " + (e instanceof Error ? e.message : String(e))); process.exit(1) })
}
