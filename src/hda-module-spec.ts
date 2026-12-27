// HDA module contracts, signature matching, and appearance module validation.
import { validPorts } from './node-def-schema.ts'
import { checkCompatible } from './node-port-types.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { instanceParmInterfaceViolations, type ParmInterface } from './houdini-parm-interface.ts'

export interface ModulePortSpec {
  name: string
  type: string
  required?: boolean
  maxInputs?: number
  max_inputs?: number
  cardinality?: 'single' | 'multiple'
  label?: string
}

export interface ModuleSpec {
  id: string
  kind?: 'function' | 'appearance'
  title?: string
  label?: string
  description?: string
  atomType?: string
  executorType?: string
  type?: string
  inputs?: ModulePortSpec[] | Record<string, unknown>
  outputs?: ModulePortSpec[] | Record<string, unknown>
  widgetKeys?: string[]
  defaults?: Record<string, unknown>
  autoProvided?: boolean
  hidden?: boolean
  [key: string]: unknown
}

export interface AppearanceTarget {
  shape?: string
  label?: string
  skin?: string
  parmInterface?: ParmInterface
}

export interface AppearanceModuleSpec {
  id: string
  kind?: 'appearance'
  title?: string
  presetId?: string
  shape?: string | Record<string, string>
  label?: string | Record<string, string>
  skin?: string
  parmInterface?: ParmInterface | Record<string, ParmInterface>
  targets?: Record<string, AppearanceTarget>
  copy?: Record<string, unknown>
  style?: Record<string, unknown>
  instanceParmInterface?: unknown
  instanceOverrides?: unknown
  [key: string]: unknown
}

export interface SignatureMatch {
  ok: boolean
  reasons: string[]
}

export interface AvailableModulesResult {
  usable: ModuleSpec[]
  rejected: ModuleSpec[]
  reasons: Record<string, string[]>
}

const SPECS = new Map<string, ModuleSpec | AppearanceModuleSpec>()

/** Register one module spec by id; duplicate ids are rejected. */
export function registerModuleSpec(specOrId: unknown, maybeSpec?: unknown): () => void {
  const pair = typeof specOrId === 'string'
    ? { id: specOrId, spec: maybeSpec }
    : { id: String((specOrId as { id?: unknown } | null)?.id ?? ''), spec: specOrId }
  const key = pair.id.trim()
  if (!key || !pair.spec || typeof pair.spec !== 'object' || Array.isArray(pair.spec)) {
    throw new Error('registerModuleSpec 需要非空 id 与对象 spec')
  }
  if (SPECS.has(key)) throw new Error(`模块重复登记: ${key}`)
  const value = { ...(pair.spec as Record<string, unknown>), id: key } as ModuleSpec | AppearanceModuleSpec
  SPECS.set(key, value)
  return () => {
    if (SPECS.get(key) === value) SPECS.delete(key)
  }
}

export function moduleSpecOf(id: unknown): ModuleSpec | AppearanceModuleSpec | null {
  const key = String(id ?? '').trim()
  return key ? SPECS.get(key) || null : null
}

export function listModuleSpecs(): Array<ModuleSpec | AppearanceModuleSpec> {
  return [...SPECS.values()]
}

export function clearModuleSpecs(): void {
  SPECS.clear()
}

function normalizePortObject(raw: unknown, fallbackName: string): ModulePortSpec | null {
  if (typeof raw === 'string') {
    const type = raw.trim()
    return type ? { name: fallbackName, type } : null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const name = String(o.name ?? o.id ?? o.key ?? fallbackName).trim()
  const type = String(o.type ?? o.dataType ?? o.portType ?? '').trim()
  if (!name || !type) return null
  const maxRaw = o.maxInputs ?? o.max_inputs
  const maxInputs = typeof maxRaw === 'number' && Number.isFinite(maxRaw) ? maxRaw : undefined
  const cardinality = o.cardinality === 'multiple' || o.cardinality === 'single' ? o.cardinality : undefined
  const out: ModulePortSpec = { name, type }
  if (typeof o.required === 'boolean') out.required = o.required
  if (maxInputs !== undefined) out.maxInputs = maxInputs
  if (cardinality) out.cardinality = cardinality
  if (typeof o.label === 'string') out.label = o.label
  return out
}

export function normalizeModulePorts(raw: unknown, side: 'input' | 'output' = 'input'): ModulePortSpec[] {
  if (!raw) return []
  if (Array.isArray(raw)) {
    const out: ModulePortSpec[] = []
    raw.forEach((item, i) => {
      const p = normalizePortObject(item, `${side === 'input' ? 'IN' : 'OUT'}${i + 1}`)
      if (p) out.push(p)
    })
    return out
  }
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    if (typeof o.type === 'string' && !('inputs' in o) && !('outputs' in o)) {
      const p = normalizePortObject(o, side === 'input' ? 'INPUT' : 'OUT')
      return p ? [p] : []
    }
    const out: ModulePortSpec[] = []
    for (const [key, value] of Object.entries(o)) {
      const p = normalizePortObject(value, key)
      if (p) out.push({ ...p, name: p.name || key })
    }
    return out
  }
  return []
}

export function portTypeCompatible(sourceType: unknown, targetType: unknown): boolean {
  const src = String(sourceType ?? '').trim()
  const dst = String(targetType ?? '').trim()
  if (!src || !dst) return false
  if (src === '*' || src === 'ANY' || dst === '*' || dst === 'ANY') return true
  if (src === dst) return true
  return checkCompatible(src, dst) === true
}

function maxInputsOf(port: ModulePortSpec): number {
  if (typeof port.maxInputs === 'number') return port.maxInputs
  if (typeof port.max_inputs === 'number') return port.max_inputs
  return port.cardinality === 'multiple' ? Number.POSITIVE_INFINITY : 1
}

function portTypeValid(type: string): boolean {
  const ports = validPorts()
  return type === '*' || type === 'ANY' || ports.has(type)
}

function portsFromContext(raw: unknown, side: 'input' | 'output'): { ports: ModulePortSpec[]; explicit: boolean } {
  if (!raw) return { ports: [], explicit: false }
  if (Array.isArray(raw) || typeof raw === 'object') {
    return { ports: normalizeModulePorts(raw, side), explicit: true }
  }
  return { ports: [], explicit: false }
}

function contextOutputsOf(context: Record<string, unknown>): { ports: ModulePortSpec[]; explicit: boolean } {
  if (context.outputs !== undefined || context.availableOutputs !== undefined) {
    return portsFromContext(context.outputs ?? context.availableOutputs, 'output')
  }
  const chain = context.chain
  if (chain && typeof chain === 'object') {
    const c = chain as Record<string, unknown>
    const modules = Array.isArray(c.modules) ? c.modules as Array<Record<string, unknown>> : []
    if (!modules.length) return { ports: [], explicit: true }
    const username = String(context.lastModuleId ?? '')
    const last = username ? modules.find((m) => String(m.id) === username) : modules[modules.length - 1]
    if (!last) return { ports: [], explicit: true }
    const spec = moduleSpecOf(String(last.moduleId ?? last.type ?? ''))
    if (spec && (spec as ModuleSpec).kind !== 'appearance') {
      return { ports: normalizeModulePorts((spec as ModuleSpec).outputs, 'output'), explicit: true }
    }
    const raw = (last.outputs ?? last.ports ?? null)
    return { ports: normalizeModulePorts(raw, 'output'), explicit: true }
  }
  return { ports: [], explicit: false }
}

/** Match a module (or a port pair) against upstream outputs, required inputs and max-input limits. */
export function moduleSignatureMatches(
  moduleOrPort: ModuleSpec | ModulePortSpec | string | null | undefined,
  contextRaw: unknown = {},
): SignatureMatch {
  const context = (contextRaw && typeof contextRaw === 'object' && !Array.isArray(contextRaw)
    ? contextRaw : { outputs: contextRaw }) as Record<string, unknown>
  const resolved = typeof moduleOrPort === 'string' ? moduleSpecOf(moduleOrPort) as ModuleSpec | null : moduleOrPort
  if (!resolved || typeof resolved !== 'object') return { ok: false, reasons: ['missing-module'] }
  const module = resolved as ModuleSpec

  if (!Array.isArray(module.inputs) && !Array.isArray(module.outputs)) {
    const port = normalizePortObject(module, 'PORT')
    const other = normalizePortObject(contextRaw, 'PORT')
    if (port && other && !('outputs' in context)) {
      const ok = portTypeCompatible(port.type, other.type)
      return { ok, reasons: ok ? [] : [`type-mismatch:${port.type}->${other.type}`] }
    }
  }

  const reasons: string[] = []
  const inputs = normalizeModulePorts(module.inputs, 'input')
  const outputs = normalizeModulePorts(module.outputs, 'output')
  for (const p of [...inputs, ...outputs]) {
    if (!portTypeValid(p.type)) reasons.push(`unknown-port-type:${p.name}:${p.type}`)
  }
  for (const p of inputs) {
    if (maxInputsOf(p) < 0) reasons.push(`invalid-max-inputs:${p.name}`)
  }

  const upstream = contextOutputsOf(context)
  const incomingRaw = context.incoming
  const incoming = incomingRaw && typeof incomingRaw === 'object' ? incomingRaw as Record<string, unknown> : {}
  for (const p of inputs) {
    const incomingCountRaw = context.edgesCount && typeof context.edgesCount === 'object'
      ? (context.edgesCount as Record<string, unknown>)[p.name]
      : incoming[p.name]
    const incomingCount = typeof incomingCountRaw === 'number' && Number.isFinite(incomingCountRaw) ? incomingCountRaw : 0
    if (incomingCount > maxInputsOf(p)) reasons.push(`max-inputs-exceeded:${p.name}`)
    if (p.required === true) {
      if (!upstream.explicit || incomingCount > 0) continue
      const hit = upstream.ports.some((o) => portTypeCompatible(o.type, p.type))
      if (!hit) reasons.push(`required-input-unmatched:${p.name}:${p.type}`)
    }
  }
  return { ok: reasons.length === 0, reasons }
}

/** List usable functional modules; rejected modules carry per-module reasons. */
export function availableModulesOf(
  modulesOrContext?: ModuleSpec[] | Record<string, unknown>,
  maybeContext: Record<string, unknown> = {},
): AvailableModulesResult {
  let modules: ModuleSpec[]
  let context: Record<string, unknown>
  if (Array.isArray(modulesOrContext)) {
    modules = modulesOrContext.slice()
    context = maybeContext
  } else if (modulesOrContext && typeof modulesOrContext === 'object' && Array.isArray((modulesOrContext as { modules?: unknown }).modules)) {
    context = modulesOrContext as Record<string, unknown>
    modules = ((modulesOrContext as { modules?: ModuleSpec[] }).modules || []).slice()
  } else {
    context = (modulesOrContext && typeof modulesOrContext === 'object' ? modulesOrContext : maybeContext) as Record<string, unknown>
    modules = listModuleSpecs().filter((s) => (s as ModuleSpec).kind !== 'appearance') as ModuleSpec[]
  }
  const usable: ModuleSpec[] = []
  const rejected: ModuleSpec[] = []
  const reasons: Record<string, string[]> = {}
  for (const m of modules) {
    if (!m || typeof m !== 'object') continue
    if ((m as ModuleSpec).kind === 'appearance') continue
    const r = moduleSignatureMatches(m, context)
    if (r.ok) usable.push(m)
    else {
      rejected.push(m)
      reasons[String(m.id ?? '')] = r.reasons
    }
  }
  return { usable, rejected, reasons }
}

const PRIVATE_TOKEN_RE = /(?:^|[\s:;(,{['"])--[A-Za-z][\w-]*/
const COLOR_VALUE_RE = /(?:#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\s*\()/
const COLOR_KEYS = new Set(['color', 'colour', 'background', 'backgroundColor', 'fill', 'stroke', 'borderColor'])

/** Validate an appearance module: no private tokens/colors/unknown shapes/instance overrides. */
export function validateAppearanceModule(raw: unknown): { ok: boolean; issues: string[]; errors: string[] } {
  const issues: string[] = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    issues.push('appearance-module-not-object')
    return { ok: false, issues, errors: issues }
  }
  const root = raw as Record<string, unknown>
  if (typeof root.id !== 'string' || !root.id.trim()) issues.push('missing-module-id')

  const checkInstanceScope = (label: string, value: unknown) => {
    if (value === undefined || value === null) return
    if (typeof value !== 'object' || Array.isArray(value)) {
      issues.push(`instance-override:${label}:not-object`)
      return
    }
    const o = value as Record<string, unknown>
    const looksLikeInterface = Object.prototype.hasOwnProperty.call(o, 'order') || Object.prototype.hasOwnProperty.call(o, 'entries')
    const probe = looksLikeInterface ? o : { entries: o }
    const violations = instanceParmInterfaceViolations(probe)
    for (const v of violations) issues.push(`instance-override:${label}:${v}`)
    if (!looksLikeInterface) {
      for (const [key, val] of Object.entries(o)) {
        if (key === 'hidden') continue
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          for (const field of Object.keys(val as Record<string, unknown>)) {
            if (field !== 'hidden') issues.push(`instance-override:${label}:entries.${key}.${field}`)
          }
        } else {
          issues.push(`instance-override:${label}:entries.${key}`)
        }
      }
    }
  }
  for (const key of ['instanceParmInterface', 'instance', 'instanceOverrides', 'instanceOverlays', 'parmInterfaceInstance']) {
    if (key in root) checkInstanceScope(key, root[key])
  }

  const seen = new Set<unknown>()
  const walk = (value: unknown, path: string, keyName: string) => {
    if (typeof value === 'string') {
      if (PRIVATE_TOKEN_RE.test(value)) issues.push(`private-token:${path}`)
      if (COLOR_VALUE_RE.test(value)) issues.push(`color-value:${path}`)
      if (keyName === 'shape' && !Object.prototype.hasOwnProperty.call(NODE_SHAPES, value)) {
        issues.push(`unknown-shape:${path}:${value}`)
      }
      if (COLOR_KEYS.has(keyName) && value.trim()) issues.push(`color-value:${path}`)
      return
    }
    if (Array.isArray(value)) {
      if (seen.has(value)) return
      seen.add(value)
      value.forEach((item, i) => walk(item, `${path}[${i}]`, keyName))
      return
    }
    if (!value || typeof value !== 'object') return
    if (seen.has(value)) return
    seen.add(value)
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.startsWith('--')) issues.push(`private-token:${path}.${k}`)
      if (COLOR_KEYS.has(k) && typeof v === 'string' && v.trim()) issues.push(`color-value:${path}.${k}`)
      walk(v, path ? `${path}.${k}` : k, k)
    }
  }
  walk(root, '', '')
  return { ok: issues.length === 0, issues: [...new Set(issues)], errors: [...new Set(issues)] }
}
