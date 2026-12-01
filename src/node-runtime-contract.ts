import { uiTypeOf } from './ui-types.ts'

export type PortDirection = 'input' | 'output'
export type PortCardinality = 'single' | 'multiple'

export interface NetworkContext {
  id: string
  version: number
  parameterModel: 'static' | 'expression'
  cachePolicy: 'opt-in' | 'always' | 'never'
}

export const DEFAULT_NETWORK_CONTEXT: NetworkContext = {
  id: 'dag',
  version: 1,
  parameterModel: 'static',
  cachePolicy: 'opt-in',
}

export interface RuntimePort {
  name: string
  direction: PortDirection
  type: string
  cardinality: PortCardinality
  required: boolean
  accepts?: string[]
  zone?: string
}

export type ParameterSource =
  | { kind: 'value'; value: unknown }
  | { kind: 'expression'; expression: string }

export interface RuntimeParameter {
  key: string
  type: string
  default?: unknown
  source?: ParameterSource
}

export interface RuntimeNodeDefinition {
  type: string
  name?: string
  contextIds: string[]
  ports: RuntimePort[]
  parameters: RuntimeParameter[]
  cacheable: boolean
  timeDependent: boolean
  definitionVersion: number
}

export interface DirtyState {
  parameterDirty: boolean
  inputDirty: boolean
  definitionDirty: boolean
}

export type EvaluationStatus = 'idle' | 'cooking' | 'done' | 'error' | 'aborted' | 'frozen' | 'cached'

export interface EvaluationResult {
  outputs: Record<string, unknown>
  revision: number
  status: EvaluationStatus
  cookCount: number
  duration: number
  error?: unknown
}

export interface CacheKey {
  nodeId: string
  nodeType: string
  definitionVersion: number
  contextId: string
  parameters: string
  inputs: string
  subgraph?: string
}

export interface NodeRuntimeSnapshot {
  context: NetworkContext
  definition: RuntimeNodeDefinition
  parameters: Record<string, unknown>
  dirty: DirtyState
  evaluation: EvaluationResult
}

export interface LegacyNodeExecutor {
  (inputs: Record<string, unknown>, widgetValues: Record<string, unknown>, ctx: unknown): unknown | Promise<unknown>
}

export interface RuntimeNodeExecutor {
  (inputs: Record<string, unknown>, parameters: Record<string, unknown>, ctx: unknown): unknown | Promise<unknown>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function portTypeOf(spec: unknown, declared: unknown): string {
  if (typeof declared === 'string' && declared) return declared
  if (Array.isArray(spec) && typeof spec[0] === 'string' && spec[0]) return spec[0]
  return 'ANY'
}

function parameterDefaultOf(spec: unknown): unknown {
  if (!Array.isArray(spec)) return undefined
  const meta = asRecord(spec[1])
  return meta?.default
}

function inputIsPort(name: string, spec: unknown, inputTypes: Record<string, unknown>, zones: Record<string, unknown>): boolean {
  if (Object.prototype.hasOwnProperty.call(zones, name)) return true
  if (typeof inputTypes[name] === 'string' && inputTypes[name]) return true
  const meta = asRecord(Array.isArray(spec) ? spec[1] : null)
  if (meta?.widget_type !== undefined) return meta.widget_type === 'none'
  if (meta?.must_wire === true) return true
  if (Array.isArray(spec) && Array.isArray(spec[0])) return false
  return !(Array.isArray(spec) && typeof spec[0] === 'string' && uiTypeOf(spec[0]) !== null)
}

export function adaptNodeDefinition(
  type: string,
  legacyDef: unknown,
  instance?: unknown,
): RuntimeNodeDefinition {
  const def = asRecord(legacyDef) ?? {}
  const data = asRecord(asRecord(instance)?.data) ?? {}
  const widgetValues = asRecord(data.widgetValues) ?? {}
  const input = asRecord(def.input) ?? {}
  const requiredInputs = asRecord(input.required) ?? {}
  const optionalInputs = asRecord(input.optional) ?? {}
  const inputOrder = asRecord(def.input_order) ?? {}
  const requiredNames = stringArray(inputOrder.required).length
    ? stringArray(inputOrder.required)
    : Object.keys(requiredInputs)
  const optionalNames = stringArray(inputOrder.optional).length
    ? stringArray(inputOrder.optional)
    : Object.keys(optionalInputs)
  const inputTypes = asRecord(def.input_port_types) ?? {}
  const outputTypes = asRecord(def.output_port_types) ?? {}
  const cardinality = asRecord(def.port_cardinality) ?? {}
  const accepts = asRecord(def.port_accepts) ?? {}
  const zones = asRecord(def.zones) ?? {}
  const inputNames = [...new Set([
    ...Object.keys(inputTypes),
    ...requiredNames,
    ...optionalNames,
    ...Object.keys(requiredInputs),
    ...Object.keys(optionalInputs),
  ])].filter((name) => inputIsPort(name, requiredInputs[name] ?? optionalInputs[name], inputTypes, zones))
  const outputNames = [...new Set([
    ...Object.keys(outputTypes),
    ...stringArray(def.output_name),
  ])]
  const ports: RuntimePort[] = [
    ...inputNames.map((name): RuntimePort => {
      const spec = requiredInputs[name] ?? optionalInputs[name]
      const allowed = stringArray(accepts[name])
      const zone = typeof zones[name] === 'string' ? zones[name] as string : undefined
      return {
        name,
        direction: 'input',
        type: portTypeOf(spec, inputTypes[name]),
        cardinality: cardinality[name] === 'multiple' ? 'multiple' : 'single',
        required: requiredNames.includes(name),
        ...(allowed.length ? { accepts: allowed } : {}),
        ...(zone ? { zone } : {}),
      }
    }),
    ...outputNames.map((name): RuntimePort => ({
      name,
      direction: 'output',
      type: typeof outputTypes[name] === 'string' && outputTypes[name] ? outputTypes[name] as string : 'ANY',
      cardinality: cardinality[name] === 'multiple' ? 'multiple' : 'single',
      required: false,
    })),
  ]
  const parameters: RuntimeParameter[] = []
  const seenParameters = new Set<string>()
  for (const [name, spec] of Object.entries({ ...optionalInputs, ...requiredInputs })) {
    const meta = asRecord(Array.isArray(spec) ? spec[1] : null)
    if (meta?.widget_type === 'none') continue
    seenParameters.add(name)
    const defaultValue = parameterDefaultOf(spec)
    const value = Object.prototype.hasOwnProperty.call(widgetValues, name) ? widgetValues[name] : defaultValue
    parameters.push({
      key: name,
      type: portTypeOf(spec, inputTypes[name]),
      ...(defaultValue !== undefined ? { default: defaultValue } : {}),
      source: { kind: 'value', value },
    })
  }
  for (const [name, value] of Object.entries(widgetValues)) {
    if (seenParameters.has(name)) continue
    parameters.push({ key: name, type: 'ANY', source: { kind: 'value', value } })
  }
  const contextIds = stringArray(def.contexts)
  if (!contextIds.length && typeof def.context === 'string' && def.context) contextIds.push(def.context)
  const definitionVersion = Number(def.definitionVersion ?? def.version ?? 1)
  return {
    type,
    ...(typeof def.display_name === 'string' || typeof def.name === 'string'
      ? { name: String(def.display_name ?? def.name) }
      : {}),
    contextIds,
    ports,
    parameters,
    cacheable: def.cacheable === true,
    timeDependent: def.timeDependent === true,
    definitionVersion: Number.isFinite(definitionVersion) && definitionVersion > 0 ? definitionVersion : 1,
  }
}

export function createDirtyState(initial = true): DirtyState {
  return { parameterDirty: initial, inputDirty: initial, definitionDirty: initial }
}

export function createEvaluationResult(
  outputs: Record<string, unknown> = {},
  status: EvaluationStatus = 'idle',
  duration = 0,
  cookCount = 0,
  error?: unknown,
): EvaluationResult {
  return {
    outputs,
    revision: 0,
    status,
    cookCount,
    duration,
    ...(error !== undefined ? { error } : {}),
  }
}

export function createNodeRuntimeSnapshot(
  type: string,
  legacyDef: unknown,
  instance?: unknown,
  context: NetworkContext = DEFAULT_NETWORK_CONTEXT,
): NodeRuntimeSnapshot {
  const definition = adaptNodeDefinition(type, legacyDef, instance)
  const parameters = Object.fromEntries(definition.parameters.map((parameter) => [
    parameter.key,
    parameter.source?.kind === 'value' ? parameter.source.value : parameter.default,
  ]))
  return {
    context,
    definition,
    parameters,
    dirty: createDirtyState(),
    evaluation: createEvaluationResult(),
  }
}

export function adaptLegacyExecutor(executor: LegacyNodeExecutor): RuntimeNodeExecutor {
  return (inputs, parameters, ctx) => executor(inputs, parameters, ctx)
}
