/**
 * node-port-contract.ts — C03 端口规则契约（唯一真相源）。
 *
 * 每个 manifest 可用节点类型都给出 inputs/outputs 端口规则，每条端口至少含
 * name / type / required / max 四字段：
 *   · name     端口名（画布把手、连线两边用的名字）
 *   · type     端口类型（走 node-port-types 的 PORT_TYPES / checkCompatible）
 *   · required 是否必填（必填口未接线由 missingRequiredPorts 报出）
 *   · max      最大连接数（输入口基数：合并 IN=9999，其余单连=1；输出口扇出=9999）
 *
 * 来源优先级：
 *   1. 传入的节点定义 def（核心节点从 input/input_order/port_cardinality/max_inputs 推导，
 *      可控件化参数（count/points/faces 等）不进端口表）；
 *   2. BUILTIN_PORT_RULES（仅有内置执行器、无 def 的节点，以及本地样板包 example.hello）。
 *
 * 错线校验统一走 checkWireAgainstRules（端口存在 → 类型兼容 → 最大连接数），
 * 必填缺失走 missingRequiredPorts；原因文案直接给界面/日志用，不吞错。
 */
import { checkCompatible, handlePortNameOf, isWidgetableInputType } from './node-port-types.ts'

export const PORT_RULE_MIN_FIELD_KEYS = ['name', 'type', 'required', 'max'] as const

export interface PortRule {
  name: string
  type: string
  required: boolean
  max: number
}

export interface NodePortRule {
  nodeType: string
  inputs: PortRule[]
  outputs: PortRule[]
}

export interface WireEdgeLike {
  target?: string
  targetPort?: string
  targetHandle?: string
}

export interface WireCheckInput {
  source: string
  sourceType: string
  sourcePort: string
  target: string
  targetType: string
  targetPort: string
  targetEdges?: WireEdgeLike[]
}

export interface WireCheckResult {
  ok: boolean
  reason?: string
}

export interface MissingRequiredPort {
  nodeType: string
  port: string
  reason: string
}

export type NodeDefOf = (type: string) => unknown

const OUTPUT_FANOUT_MAX = 9999

function port(name: string, type: string, required: boolean, max: number): PortRule {
  return { name, type, required, max }
}

function out(name: string, type: string): PortRule {
  return { name, type, required: false, max: OUTPUT_FANOUT_MAX }
}

/**
 * 无 def 的内置执行器节点 + 本地样板包 example.hello 的端口规则。
 * 端口名/类型对齐 src/node-executors.ts 的输入输出键（Switch CASE_0..2、ForEach ITEM/COUNT、
 * ArraySrc ARRAY/OUTPUT/COUNT、JSON解析 RESULT、文本模板 TEXT、数值运算 RESULT、
 * 条件 TRUE/FALSE、Merge MERGED、Display OUTPUT）；内部扇出键 __fanout 不是用户端口。
 * 参数（Switch.select、ArraySrc.value、文本模板 template、数值运算 expr、条件 operator/compare）不进端口表。
 */
export const BUILTIN_PORT_RULES: Record<string, NodePortRule> = {
  Switch: {
    nodeType: 'Switch',
    inputs: [port('IN', 'DATA', true, 1)],
    outputs: [out('CASE_0', 'DATA'), out('CASE_1', 'DATA'), out('CASE_2', 'DATA')],
  },
  ForEach: {
    nodeType: 'ForEach',
    inputs: [port('IN', 'DATA', true, 1)],
    outputs: [out('ITEM', 'DATA'), out('COUNT', 'DATA')],
  },
  ArraySrc: {
    nodeType: 'ArraySrc',
    inputs: [],
    outputs: [out('ARRAY', 'DATA'), out('OUTPUT', 'DATA'), out('COUNT', 'DATA')],
  },
  'JSON解析': {
    nodeType: 'JSON解析',
    inputs: [port('data', 'STRING', true, 1)],
    outputs: [out('RESULT', 'JSON')],
  },
  '文本模板': {
    nodeType: '文本模板',
    inputs: [],
    outputs: [out('TEXT', 'STRING')],
  },
  '数值运算': {
    nodeType: '数值运算',
    inputs: [port('a', 'DATA', false, 1), port('b', 'DATA', false, 1)],
    outputs: [out('RESULT', 'DATA')],
  },
  '条件': {
    nodeType: '条件',
    inputs: [port('value', 'DATA', true, 1)],
    outputs: [out('TRUE', 'DATA'), out('FALSE', 'DATA')],
  },
  Merge: {
    nodeType: 'Merge',
    inputs: [port('A', 'DATA', false, 1), port('B', 'DATA', false, 1), port('C', 'DATA', false, 1)],
    outputs: [out('MERGED', 'DATA')],
  },
  Display: {
    nodeType: 'Display',
    inputs: [port('IN', 'DATA', true, 1)],
    outputs: [out('OUTPUT', 'DATA')],
  },
  'example.hello': {
    nodeType: 'example.hello',
    inputs: [port('SRC', 'STRING', false, 1)],
    outputs: [out('OUT', 'STRING')],
  },
}

function cloneRule(r: NodePortRule): NodePortRule {
  return {
    nodeType: r.nodeType,
    inputs: r.inputs.map((p) => ({ ...p })),
    outputs: r.outputs.map((p) => ({ ...p })),
  }
}

function inputPortOfDef(def: Record<string, unknown>, name: string): PortRule | null {
  const input = def.input as { required?: Record<string, unknown>; optional?: Record<string, unknown> } | undefined
  const req = input?.required
  const opt = input?.optional
  const fromRequired = req && Object.prototype.hasOwnProperty.call(req, name)
  const w = fromRequired ? req?.[name] : opt?.[name]
  if (!Array.isArray(w)) return null
  const rawType = w[0]
  const meta = (w[1] && typeof w[1] === 'object') ? (w[1] as { widget_type?: unknown; must_wire?: unknown }) : undefined
  // 控件化参数不进端口表（count/points/faces 等）；显式 must_wire=true 的参数口仍算端口。
  const mustWire = meta?.must_wire === true
  const widgetType = typeof meta?.widget_type === 'string' ? meta.widget_type : undefined
  const isParam = !mustWire && widgetType !== 'none' && isWidgetableInputType(rawType, meta)
  if (isParam) return null

  const portTypes = (def.input_port_types && typeof def.input_port_types === 'object')
    ? (def.input_port_types as Record<string, unknown>)
    : {}
  const declared = portTypes[name]
  const type = typeof declared === 'string' && declared.length > 0
    ? declared
    : (typeof rawType === 'string' && rawType.length > 0 ? rawType : 'STRING')

  const cardinality = (def.canvas as { ports?: { input?: Record<string, { cardinality?: string }> } } | undefined)
    ?.ports?.input?.[name]?.cardinality ?? (def.port_cardinality as Record<string, unknown> | undefined)?.[name]
  const maxInputsRaw = def.max_inputs
  const maxInputs = typeof maxInputsRaw === 'number' && Number.isInteger(maxInputsRaw) && maxInputsRaw >= 1
    ? maxInputsRaw
    : OUTPUT_FANOUT_MAX
  const max = cardinality === 'multiple' ? maxInputs : 1

  return port(name, type, !!fromRequired || mustWire, max)
}

function outputRuleOfDef(def: Record<string, unknown>, name: string, index: number): PortRule {
  const outputTypes = (def.output_port_types && typeof def.output_port_types === 'object')
    ? (def.output_port_types as Record<string, unknown>)
    : {}
  const declared = outputTypes[name]
  let type = typeof declared === 'string' && declared.length > 0 ? declared : ''
  if (!type && Array.isArray(def.output)) {
    const seq = def.output[index]
    if (typeof seq === 'string' && seq.length > 0) type = seq
  }
  if (!type) type = 'DATA'
  return out(name, type)
}

function deriveRuleFromDef(type: string, def: Record<string, unknown>): NodePortRule {
  const input = def.input as { required?: Record<string, unknown>; optional?: Record<string, unknown> } | undefined
  const requiredNames = Object.keys(input?.required || {})
  const optionalNames = Object.keys(input?.optional || {})
  const order = def.input_order as { required?: unknown; optional?: unknown } | undefined
  const ordered: string[] = []
  const push = (n: unknown) => {
    if (typeof n === 'string' && n.length > 0 && !ordered.includes(n)) ordered.push(n)
  }
  if (Array.isArray(order?.required)) order.required.forEach(push)
  if (Array.isArray(order?.optional)) order.optional.forEach(push)
  requiredNames.forEach(push)
  optionalNames.forEach(push)

  const inputs: PortRule[] = []
  for (const name of ordered) {
    if (name.startsWith('_')) continue
    const rule = inputPortOfDef(def, name)
    if (rule) inputs.push(rule)
  }

  const outNames: string[] = []
  if (Array.isArray(def.output_name)) {
    for (const n of def.output_name) if (typeof n === 'string' && n.length > 0) outNames.push(n)
  } else if (Array.isArray(def.output)) {
    for (let i = 0; i < def.output.length; i++) {
      const seq = def.output[i]
      if (typeof seq === 'string' && seq.length > 0) outNames.push(seq)
    }
  }
  if (outNames.length === 0 && def.output_port_types && typeof def.output_port_types === 'object') {
    for (const n of Object.keys(def.output_port_types as Record<string, unknown>)) outNames.push(n)
  }
  const outputs = outNames.map((name, i) => outputRuleOfDef(def, name, i))

  // contract-11 包 def 用字典式 inputs/outputs（{ SRC: { type:'STRING', required:false } }），
  // 核心 def 用 input.required / output_name；两边都从同一份真实 def 推导，不另造端口表。
  let finalInputs = inputs
  let finalOutputs = outputs
  if (def.inputs && typeof def.inputs === 'object' && !Array.isArray(def.inputs)) {
    const dictInputs: PortRule[] = []
    for (const [name, spec] of Object.entries(def.inputs as Record<string, unknown>)) {
      if (!name || name.startsWith('_')) continue
      const s = spec && typeof spec === 'object' ? (spec as Record<string, unknown>) : {}
      const maxRaw = Number(s.maxConnections ?? s.max ?? 1)
      const max = Number.isInteger(maxRaw) && maxRaw >= 1 ? maxRaw : 1
      dictInputs.push(port(name, typeof s.type === 'string' && s.type ? s.type : 'STRING', s.required === true, max))
    }
    if (dictInputs.length) finalInputs = dictInputs
  }
  if (def.outputs && typeof def.outputs === 'object' && !Array.isArray(def.outputs)) {
    const dictOutputs: PortRule[] = []
    for (const [name, spec] of Object.entries(def.outputs as Record<string, unknown>)) {
      if (!name || name.startsWith('_')) continue
      const s = spec && typeof spec === 'object' ? (spec as Record<string, unknown>) : {}
      dictOutputs.push(out(name, typeof s.type === 'string' && s.type ? s.type : 'DATA'))
    }
    if (dictOutputs.length) finalOutputs = dictOutputs
  }

  return { nodeType: type, inputs: finalInputs, outputs: finalOutputs }
}

/**
 * 取某节点类型的端口规则：
 *   · 有 def → 从 def 推导（核心节点 合并/分裂/循环/几何源 等）；
 *   · 无 def → 查 BUILTIN_PORT_RULES（内置执行器节点与 example.hello）；
 *   · 都没有 → null（由 port-rules-c03.test 覆盖性断言拦住）。
 */
export function portRulesOf(type: string, def?: unknown): NodePortRule | null {
  if (def && typeof def === 'object') {
    return deriveRuleFromDef(type, def as Record<string, unknown>)
  }
  const builtin = BUILTIN_PORT_RULES[type]
  return builtin ? cloneRule(builtin) : null
}

export function allPortRules(types: string[], defOf?: NodeDefOf): NodePortRule[] {
  const outRules: NodePortRule[] = []
  for (const type of types || []) {
    const def = typeof defOf === 'function' ? defOf(type) : undefined
    const rule = portRulesOf(type, def)
    if (rule) outRules.push(rule)
  }
  return outRules
}

function findRule(allRules: NodePortRule[], nodeType: string): NodePortRule | undefined {
  return (allRules || []).find((r) => r && r.nodeType === nodeType)
}

/**
 * 错线校验（单一入口）：端口存在性 → 类型兼容 → 目标输入口最大连接数。
 * 顺序保证「端口写错」报到具体端口名，而不是先被类型检查误报成不兼容。
 */
export function checkWireAgainstRules(allRules: NodePortRule[], req: WireCheckInput): WireCheckResult {
  const srcRule = findRule(allRules, req.sourceType)
  if (!srcRule) return { ok: false, reason: `未知源节点类型 ${req.sourceType}，没有端口规则` }
  const dstRule = findRule(allRules, req.targetType)
  if (!dstRule) return { ok: false, reason: `未知目标节点类型 ${req.targetType}，没有端口规则` }

  const srcPort = srcRule.outputs.find((p) => p.name === req.sourcePort)
  if (!srcPort) {
    return { ok: false, reason: `源端口 ${req.sourcePort} 不存在（节点 ${req.sourceType}）` }
  }
  const dstPort = dstRule.inputs.find((p) => p.name === req.targetPort)
  if (!dstPort) {
    return { ok: false, reason: `目标端口 ${req.targetPort} 不存在（节点 ${req.targetType}）` }
  }

  if (!checkCompatible(srcPort.type, dstPort.type)) {
    return {
      ok: false,
      reason: `端口类型不匹配: ${req.sourceType}.${req.sourcePort}(${srcPort.type}) → ${req.targetType}.${req.targetPort}(${dstPort.type})`,
    }
  }

  const edges = Array.isArray(req.targetEdges) ? req.targetEdges : []
  let wiredCount = 0
  for (const e of edges) {
    if (!e || e.target !== req.target) continue
    const portName = typeof e.targetPort === 'string' && e.targetPort.length > 0
      ? e.targetPort
      : handlePortNameOf(e.targetHandle)
    if (portName === req.targetPort) wiredCount++
  }
  if (wiredCount >= dstPort.max) {
    return {
      ok: false,
      reason: `端口 ${req.targetPort} 最多只能连 ${dstPort.max} 条（当前已连 ${wiredCount} 条）`,
    }
  }

  return { ok: true }
}

/**
 * 必填输入口未接线清单：规则里 required=true 且不在 wiredPortNames 的输入口。
 * 与连线校验分开跑：载图体检（wireAudit 风格）与执行前检查都可用同一份规则。
 */
export function missingRequiredPorts(
  allRules: NodePortRule[],
  nodeType: string,
  wiredPortNames: string[],
): MissingRequiredPort[] {
  const rule = findRule(allRules, nodeType)
  if (!rule) return []
  const wired = new Set(Array.isArray(wiredPortNames) ? wiredPortNames : [])
  const missing: MissingRequiredPort[] = []
  for (const p of rule.inputs) {
    if (!p.required) continue
    if (wired.has(p.name)) continue
    missing.push({
      nodeType,
      port: p.name,
      reason: `端口 ${p.name} 为必填，必须接线`,
    })
  }
  return missing
}
