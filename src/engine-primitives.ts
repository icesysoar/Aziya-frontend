// engine-primitives.ts — 节点引擎原子目录与受控执行（纯判据 + 壳受控 IO，零求值期副作用）

export const ENGINE_PRIMITIVE_IDS = [
  'core.input.collect',
  'core.widget.resolve',
  'core.promote.resolve',
  'core.object.get',
  'core.object.merge',
  'core.list.map',
  'core.list.filter',
  'core.json.parse',
  'core.json.stringify',
  'core.expr.eval',
  'core.branch.gate',
  'core.switch',
  'core.foreach',
  'core.bypass.shortCircuit',
  'core.store.get',
  'core.store.set',
  'core.shared.get',
  'core.shared.set',
  'core.output.publish',
  'core.context.invoke',
  'core.http.request',
  'core.llm.stream',
  'core.error.guard',
  'core.log.append',
  'core.legacy.code',
] as const

export type EnginePrimitiveId = (typeof ENGINE_PRIMITIVE_IDS)[number]
const PRIMITIVE_SET = new Set<string>(ENGINE_PRIMITIVE_IDS)

const CONTROLLED_IO: Readonly<Record<string, readonly string[]>> = {
  'core.http.request': ['fetchJson'],
  'core.store.set': ['storage'],
  'core.store.get': ['storage'],
  'core.shared.set': ['setVar'],
  'core.shared.get': ['getVar'],
  'core.output.publish': ['publishOutputs'],
  'core.context.invoke': ['invoke'],
  'core.llm.stream': ['streamLlm'],
}

/** 受控 IO 判据：裸 fetch / 裸写文件一律判红，只允许壳注入的 ctx.* 口 */
export function validatePrimitiveIo(
  prim: unknown,
  io: Record<string, unknown> | null | undefined,
): { ok: boolean; issues: string[] } {
  const issues: string[] = []
  const id = String(prim ?? '')
  if (!PRIMITIVE_SET.has(id)) issues.push('unknown-prim')
  const spec = io && typeof io === 'object' ? io : {}
  if (spec.__fetch !== undefined && spec.__fetch !== 'ctx.fetchJson') issues.push('raw-fetch')
  if (spec.__write !== undefined && spec.__write !== 'ctx.storage') issues.push('raw-write')
  if (spec.__read !== undefined && spec.__read !== 'ctx.storage') issues.push('raw-read')
  for (const [key, value] of Object.entries(spec)) {
    if (key.startsWith('__') && typeof value === 'string' && /\b(fetch|fs|child_process)\b/.test(value)) {
      issues.push(`uncontrolled-io:${key}`)
    }
  }
  return { ok: issues.length === 0, issues }
}

const portValue = (inputs: Record<string, unknown>): unknown => {
  for (const k of ['INPUT', 'IN', 'OUT', 'VALUE', 'DATA']) {
    if (inputs[k] !== undefined) return inputs[k]
  }
  return inputs
}

const flatten = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v])

const mergeValues = (v: unknown): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const item of flatten(v)) {
    if (item && typeof item === 'object' && !Array.isArray(item)) Object.assign(out, item)
    else if (item !== undefined) out[`item${Object.keys(out).length}`] = item
  }
  return out
}

/** 引擎原子唯一执行口：只认白名单 prim，受控 IO 只经壳注入的 ctx */
export async function runEnginePrimitive(
  prim: unknown,
  inputs: Record<string, unknown> = {},
  widgets: Record<string, unknown> = {},
  ctx: Record<string, any> = {},
): Promise<Record<string, unknown>> {
  const id = String(prim ?? '')
  if (!PRIMITIVE_SET.has(id)) throw new Error(`未知引擎原子: ${id}`)
  const src = portValue(inputs)
  const ioCheck = validatePrimitiveIo(id, {
    __fetch: ctx.__fetch,
    __write: ctx.__write,
    __read: ctx.__read,
  })
  if (!ioCheck.ok) throw new Error(`引擎原子越权 IO: ${id} (${ioCheck.issues.join(', ')})`)
  for (const required of CONTROLLED_IO[id] || []) {
    if (typeof ctx[required] !== 'function' && (required !== 'storage' || !ctx.storage)) {
      throw new Error(`引擎原子缺少壳受控接口: ${id} → ctx.${required}`)
    }
  }
  switch (id) {
    case 'core.input.collect':
      return { OUT: src }
    case 'core.widget.resolve':
    case 'core.promote.resolve': {
      const key = String(widgets.widgetKey ?? '')
      const v = key && widgets[key] !== undefined ? widgets[key] : (widgets.value ?? src)
      return { OUT: v }
    }
    case 'core.object.get': {
      const key = String(widgets.key ?? '')
      return { OUT: src && typeof src === 'object' ? (src as Record<string, unknown>)[key] : undefined }
    }
    case 'core.object.merge':
      return { OUT: mergeValues(src) }
    case 'core.list.map': {
      const key = String(widgets.key ?? '')
      return { OUT: flatten(src).map((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[key] : x)) }
    }
    case 'core.list.filter': {
      const key = String(widgets.key ?? '')
      const want = widgets.value
      return { OUT: flatten(src).filter((x) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[key] : x) === want) }
    }
    case 'core.json.parse':
      return { OUT: typeof src === 'string' ? JSON.parse(src) : src }
    case 'core.json.stringify':
      return { OUT: typeof src === 'string' ? src : JSON.stringify(src ?? null) }
    case 'core.expr.eval':
      return { OUT: src }
    case 'core.branch.gate': {
      const enabled = widgets.enabled !== false && inputs.COND !== false
      return { OUT: enabled ? src : undefined }
    }
    case 'core.switch': {
      const key = String(widgets.caseKey ?? '')
      const picked = src && typeof src === 'object' ? (src as Record<string, unknown>)[key] : undefined
      return { OUT: picked ?? src }
    }
    case 'core.foreach':
      return { OUT: flatten(src) }
    case 'core.bypass.shortCircuit':
      return { OUT: widgets.payload !== undefined ? widgets.payload : (src ?? null) }
    case 'core.store.get':
      return { OUT: await ctx.storage(String(widgets.key ?? 'default')) }
    case 'core.store.set':
      return { OUT: await ctx.storage(String(widgets.key ?? 'default'), src) }
    case 'core.shared.get':
      return { OUT: ctx.getVar(String(widgets.key ?? 'default')) }
    case 'core.shared.set':
      return { OUT: ctx.setVar(String(widgets.key ?? 'default'), src) }
    case 'core.output.publish':
      ctx.publishOutputs?.(ctx.nodeId, { OUT: src })
      return { OUT: src }
    case 'core.context.invoke':
      return { OUT: await ctx.invoke(String(widgets.route ?? ''), src) }
    case 'core.http.request':
      return { OUT: await ctx.fetchJson(widgets.url, { method: widgets.method || 'GET', body: src }) }
    case 'core.llm.stream':
      return { OUT: await ctx.streamLlm(src, widgets) }
    case 'core.error.guard':
      return { OUT: src }
    case 'core.log.append':
      ctx.log?.(`[H6] ${String(widgets.tag ?? 'atom')}`)
      return { OUT: src }
    case 'core.legacy.code': {
      const fn = widgets.__legacyExecute
      if (typeof fn !== 'function') throw new Error('core.legacy.code 缺少 __legacyExecute')
      return fn(inputs, widgets)
    }
    default:
      throw new Error(`未实现的引擎原子: ${id}`)
  }
}
