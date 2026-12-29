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

/** 单个节点执行器：IN:DATA → applyPrimitive → OUT:DATA */
export function carrierNodeExecutor(spec: CarrierNodeSpec) {
  return (inputs: Record<string, unknown>, widgets: Record<string, unknown>): Record<string, unknown> => {
    const params = (widgets ?? {}) as PrimitiveParams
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
      widgets: {},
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
