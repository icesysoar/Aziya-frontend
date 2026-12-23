/**
 * node-context.ts — D4 节点场合分层（参照 Houdini 对象级 geo / SOP / COP 分网语义）。
 * 每个节点类型只归一个场合；容器子网只接收该网算子，拖错由 validateNodeForContext 明确判错。
 */

export const NODE_CONTEXTS = ['geo', 'sop', 'cop', 'obj', 'top', 'global'] as const
export type NodeContext = (typeof NODE_CONTEXTS)[number]

/** 未标注/未知类型的明确默认场合（不落空、不抛错）。 */
export const DEFAULT_NODE_CONTEXT: NodeContext = 'global'

/** 壳内置类型的场合归属（geo 对象容器属 geo；可在其中子网运行的几何算子属 sop）。 */
const BUILTIN_NODE_CONTEXT: Readonly<Record<string, NodeContext>> = {
  'geo-container': 'geo',
  合并: 'sop',
  几何源: 'sop',
  分裂: 'sop',
  属性读: 'sop',
  属性原语链: 'sop',
  循环: 'sop',
  决策循环: 'global',
  'shell.agent': 'global',
}

/** 容器类型 → 内部子网允许的场合（geo 容器内部只收几何子网算子）。 */
const CONTAINER_INNER_CONTEXT: Readonly<Record<string, NodeContext>> = {
  'geo-container': 'sop',
}

const explicitContext = new Map<string, NodeContext>()

/** 是否为合法场合名。 */
export function isNodeContext(value: unknown): value is NodeContext {
  return typeof value === 'string' && (NODE_CONTEXTS as readonly string[]).includes(value)
}

/** 取节点场合：显式注册 > 内置归属 > 默认 global（任何输入都返回合法场合）。 */
export function contextOfNodeType(type: unknown): NodeContext {
  const t = String(type ?? '').trim()
  if (!t) return DEFAULT_NODE_CONTEXT
  return explicitContext.get(t) ?? BUILTIN_NODE_CONTEXT[t] ?? DEFAULT_NODE_CONTEXT
}

/** 列出某场合下全部已知类型（内置归属 + 显式注册），按名排序。 */
export function nodeTypesInContext(ctx: unknown): string[] {
  if (!isNodeContext(ctx)) return []
  const hit = new Set<string>()
  for (const [type, c] of Object.entries(BUILTIN_NODE_CONTEXT)) if (c === ctx) hit.add(type)
  for (const [type, c] of explicitContext) if (c === ctx) hit.add(type)
  return [...hit].sort()
}

/** 节点是否归属指定场合（非法场合一律 false）。 */
export function nodeBelongsToContext(type: unknown, ctx: unknown): boolean {
  if (!isNodeContext(ctx)) return false
  return contextOfNodeType(type) === ctx
}

/** 注册/锁定节点归属：同归幂等；改归或与内置归属冲突抛错，保证唯一归属。 */
export function registerNodeContext(type: unknown, ctx: unknown): NodeContext {
  const t = String(type ?? '').trim()
  if (!t) throw new Error('节点场合注册失败：节点类型不能为空')
  if (!isNodeContext(ctx)) {
    throw new Error(`节点类型 ${t} 的场合非法：${String(ctx ?? '')}（允许 ${NODE_CONTEXTS.join('/')}）`)
  }
  const prev = explicitContext.get(t) ?? BUILTIN_NODE_CONTEXT[t]
  if (prev && prev !== ctx) {
    throw new Error(`节点类型 ${t} 场合归属冲突：已属 ${prev}，不能改归 ${ctx}`)
  }
  explicitContext.set(t, ctx)
  return ctx
}

/** 清空显式注册表（测试隔离用；内置归属与默认回落不受影响）。 */
export function resetNodeContextRegistry(): void {
  explicitContext.clear()
}

/** 容器类型内部子网的场合；非容器返回 null。 */
export function subnetworkContextOf(containerType: unknown): NodeContext | null {
  const t = String(containerType ?? '').trim()
  return CONTAINER_INNER_CONTEXT[t] ?? null
}

/** 校验把 type 放进场合 ctx 是否合法；不合法返回明确错误（含类型、期望场合、实际场合）。 */
export function validateNodeForContext(
  type: unknown,
  ctx: unknown,
): { ok: true; type: string; expectedContext: NodeContext; actualContext: NodeContext }
  | { ok: false; error: string; type: string; expectedContext: NodeContext | null; actualContext: NodeContext } {
  const t = String(type ?? '').trim()
  const actual = contextOfNodeType(t)
  if (!isNodeContext(ctx)) {
    return {
      ok: false,
      error: `节点类型 ${t || '(空)'} 的期望场合非法：${String(ctx ?? '')}（实际场合：${actual}，允许 ${NODE_CONTEXTS.join('/')}）`,
      type: t,
      expectedContext: null,
      actualContext: actual,
    }
  }
  if (actual !== ctx) {
    return {
      ok: false,
      error: `节点类型 ${t || '(空)'} 不属于场合 ${ctx}（期望场合：${ctx}，实际场合：${actual}）`,
      type: t,
      expectedContext: ctx,
      actualContext: actual,
    }
  }
  return { ok: true, type: t, expectedContext: ctx, actualContext: actual }
}

/** 校验把 type 放进 containerType 的内部子网是否合法；非容器类型按无限制通过。 */
export function validateNodeForContainer(type: unknown, containerType: unknown) {
  const inner = subnetworkContextOf(containerType)
  if (!inner) {
    const actual = contextOfNodeType(type)
    return { ok: true as const, type: String(type ?? '').trim(), expectedContext: actual, actualContext: actual }
  }
  return validateNodeForContext(type, inner)
}
