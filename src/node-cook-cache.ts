import type { NetworkContext, RuntimeNodeDefinition } from './node-runtime-contract.ts'

export interface GraphEdgeLike {
  source: string
  target: string
  targetHandle?: string | null
}

export interface CookCacheEntry {
  key: string
  namespace: string
  nodeId: string
  outputs: Record<string, unknown>
  revision: number
  cookCount: number
  duration: number
}

export interface CookCacheKeyInput {
  namespace: string
  nodeId: string
  nodeType: string
  context: NetworkContext
  definition: RuntimeNodeDefinition
  parameters: Record<string, unknown>
  inputs: Record<string, unknown>
  subgraph?: unknown
  scope?: string
  round?: unknown
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function stableFingerprint(value: unknown): string | null {
  const stack = new WeakSet<object>()
  const visit = (item: unknown): string | null => {
    if (item === null) return 'null'
    if (item === undefined) return 'undefined'
    switch (typeof item) {
      case 'string': return JSON.stringify(item)
      case 'number': return Number.isFinite(item) ? String(item) : `number:${String(item)}`
      case 'boolean': return item ? 'true' : 'false'
      case 'bigint': return `bigint:${item.toString()}`
      case 'function':
      case 'symbol': return null
    }
    if (stack.has(item)) return null
    stack.add(item)
    try {
      if (Array.isArray(item)) {
        const parts = item.map(visit)
        return parts.some((part) => part === null) ? null : `[${parts.join(',')}]`
      }
      if (item instanceof Date) return Number.isFinite(item.getTime()) ? `date:${item.toISOString()}` : null
      if (!isPlainObject(item)) return null
      const keys = Object.keys(item).sort()
      const parts: string[] = []
      for (const key of keys) {
        const encoded = visit(item[key])
        if (encoded === null) return null
        parts.push(`${JSON.stringify(key)}:${encoded}`)
      }
      return `{${parts.join(',')}}`
    } finally {
      stack.delete(item)
    }
  }
  return visit(value)
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue)
  if (value instanceof Date) return new Date(value.getTime())
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) out[key] = cloneValue(item)
    return out
  }
  return value
}

export function cloneOutputs(outputs: Record<string, unknown>): Record<string, unknown> | null {
  if (stableFingerprint(outputs) === null) return null
  return cloneValue(outputs) as Record<string, unknown>
}

export function cacheKeyFor(input: CookCacheKeyInput): string | null {
  const parameters = stableFingerprint(input.parameters)
  const inputs = stableFingerprint(input.inputs)
  const definition = stableFingerprint({
    version: input.definition.definitionVersion,
    name: input.definition.name,
    contextIds: input.definition.contextIds,
    ports: input.definition.ports,
    parameters: input.definition.parameters.map((parameter) => ({
      key: parameter.key,
      type: parameter.type,
      default: parameter.default,
    })),
    cacheable: input.definition.cacheable,
    timeDependent: input.definition.timeDependent,
  })
  const subgraph = input.subgraph === undefined ? '' : stableFingerprint(input.subgraph)
  const round = input.round === undefined ? '' : stableFingerprint(input.round)
  if (parameters === null || inputs === null || definition === null || subgraph === null || round === null) return null
  return JSON.stringify([
    input.namespace,
    input.nodeId,
    input.nodeType,
    input.context.id,
    input.context.version,
    input.scope || '',
    definition,
    parameters,
    inputs,
    subgraph,
    round,
  ])
}

export class NodeCookCache {
  private readonly entries = new Map<string, CookCacheEntry>()

  readonly maxEntries: number

  constructor(maxEntries = 2000) {
    this.maxEntries = maxEntries
  }

  get(key: string): CookCacheEntry | undefined {
    return this.entries.get(key)
  }

  commit(
    key: string,
    namespace: string,
    nodeId: string,
    outputs: Record<string, unknown>,
    duration: number,
    retainVariants = false,
  ): CookCacheEntry | null {
    const cloned = cloneOutputs(outputs)
    if (!cloned) return null
    let previous = this.entries.get(key)
    if (!previous) {
      for (const entry of this.entries.values()) {
        if (entry.namespace === namespace && entry.nodeId === nodeId) {
          previous = entry
          break
        }
      }
    }
    if (previous && previous.key !== key && !retainVariants) this.entries.delete(previous.key)
    const entry: CookCacheEntry = {
      key,
      namespace,
      nodeId,
      outputs: cloned,
      revision: (previous?.revision || 0) + 1,
      cookCount: (previous?.cookCount || 0) + 1,
      duration,
    }
    this.entries.set(key, entry)
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    return entry
  }

  invalidate(nodeId: string, edges: GraphEdgeLike[], namespace = ''): void {
    const affected = new Set<string>([nodeId])
    let changed = true
    while (changed) {
      changed = false
      for (const edge of edges || []) {
        if (String(edge.targetHandle || '').startsWith('widget:')) continue
        if (affected.has(edge.source) && !affected.has(edge.target)) {
          affected.add(edge.target)
          changed = true
        }
      }
    }
    for (const [key, entry] of this.entries) {
      if (entry.namespace === namespace && affected.has(entry.nodeId)) this.entries.delete(key)
    }
  }

  clear(): void {
    this.entries.clear()
  }
}
