// App-mode preview derived from module chain plus appearance modules (application blocks, not node tiles).
import {
  h6ShellAppearanceOf,
} from './h6-preset-appearance.ts'
import { applyParmInterfaceLayers, mergeParmInterfaces, type ParmInterface } from './houdini-parm-interface.ts'
import { hdaParmRowsOf } from './h6-hda-parms.ts'
import type { HoudiniParm } from './houdini-parameter-layout.ts'
import {
  listModuleSpecs,
  moduleSpecOf,
  validateAppearanceModule,
  type AppearanceModuleSpec,
  type AppearanceTarget,
  type ModuleSpec,
} from './hda-module-spec.ts'
import { chainFromSubgraph, type ModuleChain } from './hda-module-compose.ts'

export interface AppPreviewBlock {
  type: string
  label: string
  presetId: string
  widgetValues: Record<string, unknown>
  blockAppearance?: unknown | null
  parmInterface?: ParmInterface
  parms?: HoudiniParm[]
}

export interface AppPreviewResult {
  ok: boolean
  issues: string[]
  presetId?: string
  blocks: AppPreviewBlock[]
  hostType?: string
  moduleId?: string
  appearanceId?: string
}

const asObject = (v: unknown): Record<string, unknown> =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

function appearanceLike(spec: Record<string, unknown>): spec is Record<string, unknown> & AppearanceModuleSpec {
  return spec.kind === 'appearance'
    || typeof spec.presetId === 'string'
    || 'targets' in spec
    || 'skin' in spec
    || ('shape' in spec && spec.kind !== 'function')
}

function appearanceListOf(modules: unknown): AppearanceModuleSpec[] {
  if (Array.isArray(modules)) {
    return modules.filter((m) => m && typeof m === 'object' && appearanceLike(m as Record<string, unknown>)) as AppearanceModuleSpec[]
  }
  if (modules && typeof modules === 'object') {
    return Object.values(modules).filter((m) => m && typeof m === 'object' && appearanceLike(m as Record<string, unknown>)) as AppearanceModuleSpec[]
  }
  return listModuleSpecs().filter((m) => appearanceLike(m as Record<string, unknown>)) as AppearanceModuleSpec[]
}

function isParmInterfaceLike(v: unknown): v is ParmInterface {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return Array.isArray(o.order) || (!!o.entries && typeof o.entries === 'object')
}

function labelOf(target: AppearanceTarget, fallback: string): string {
  const raw = target.label
  return typeof raw === 'string' && raw ? raw : fallback
}

function parmOf(target: AppearanceTarget, hostType: string, chainParm?: ParmInterface): ParmInterface | undefined {
  const raw = target.parmInterface
  let selected: ParmInterface | undefined
  if (raw && typeof raw === 'object') {
    if (isParmInterfaceLike(raw)) selected = raw
    else {
      const map = raw as Record<string, ParmInterface>
      selected = map[hostType] || map['*'] || map.default
    }
  }
  if (!selected && !chainParm) return undefined
  return mergeParmInterfaces(selected || {}, chainParm || {})
}

function normalizeChain(input: unknown): ModuleChain {
  if (input && typeof input === 'object' && Array.isArray((input as ModuleChain).modules)) return input as ModuleChain
  return chainFromSubgraph(input)
}

/** Derive application-mode board blocks from chain + appearance modules, reusing shell appearance parsing. */
export function appPreviewOf(
  chainInput: unknown,
  modules?: unknown,
  opts: { hostType?: string; blockAppearance?: unknown } = {},
): AppPreviewResult {
  const chain = normalizeChain(chainInput)
  const extra = asObject(chain.extra)
  const hostType = String(
    opts.hostType
    || chain.hostType
    || extra.h6Canonical
    || extra.hostType
    || '',
  )
  const wanted = String(chain.appearanceId ?? extra.appearanceId ?? extra.presetId ?? extra.h6PresetId ?? '')
  const appearances = appearanceListOf(modules)
  let selected: AppearanceModuleSpec | undefined
  if (wanted) {
    selected = appearances.find((m) =>
      m.id === wanted || m.presetId === wanted || m.id === `appearance:${wanted}`)
  }
  if (!selected) selected = appearances.find((m) => m.presetId === 'fifth') || appearances[0]
  const issues: string[] = [...(chain.issues || [])]
  if (selected) {
    const check = validateAppearanceModule(selected)
    if (!check.ok) return { ok: false, issues: [...issues, ...check.issues], blocks: [] }
  }
  if (issues.length) return { ok: false, issues, blocks: [] }
  const presetId = String(selected?.presetId || wanted || '')
  if (!selected) return { ok: true, issues, blocks: [], ...(hostType ? { hostType } : {}) }

  // 一个 HDA 只预览它自己那一个应用槽位（输入栏 HDA 只有输入栏，主会话 HDA 只有主会话）
  const type = hostType
  const targets = selected.targets || {}
  const chainParm = isParmInterfaceLike(extra.paramInterface) ? extra.paramInterface : undefined
  const widgetValues = asObject(extra.widgetValues)
  const blocks: AppPreviewBlock[] = []
  if (type && Object.prototype.hasOwnProperty.call(targets, type)) {
    const target: AppearanceTarget = targets[type] || {}
    const base = h6ShellAppearanceOf(type, { h6PresetId: presetId })
    const parmInterface = parmOf(target, type, chainParm)
    const rows = parmInterface ? hdaParmRowsOf({ type, data: { subgraph: { paramInterface: [] } } }) : []
    blocks.push({
      type,
      label: labelOf(target, base?.label || selected?.title || type),
      presetId,
      widgetValues,
      ...(opts.blockAppearance !== undefined && opts.blockAppearance !== null
        ? { blockAppearance: opts.blockAppearance }
        : {}),
      ...(parmInterface ? { parmInterface, parms: applyParmInterfaceLayers(rows, [parmInterface]) } : {}),
    })
  }
  return {
    ok: true,
    issues,
    presetId,
    blocks,
    ...(hostType ? { hostType } : {}),
    ...(selected.id ? { moduleId: selected.id, appearanceId: selected.id } : {}),
  }
}

/** 蓝图自有属性：从任一 HDA 容器节点（外层选中或内层下钻）派生同一份单槽位应用外观预览。 */
export function blueprintAppPreviewOf(node: unknown, modules?: unknown): AppPreviewResult | null {
  const n = node as Record<string, unknown> | null
  const data = (n?.data || {}) as Record<string, unknown>
  const sub = data.subgraph as Record<string, unknown> | undefined
  if (!sub || typeof sub !== 'object') return null
  const hostType = String(n?.type || data.nodeType || data.h6Canonical || '')
  if (!hostType) return null
  const appearanceId = String(data.h6PresetId || sub.appearanceId || '') || undefined
  const chain = chainFromSubgraph(sub, { hostType, autoProvided: true, ...(appearanceId ? { appearanceId } : {}) })
  // 保持原引用（node.data 可能是 reactive）：写回后预览随 computed 重算
  return appPreviewOf(chain, modules, { hostType, blockAppearance: data.blockAppearance })
}

/** Functional module specs only (appearance modules excluded). */
export function functionalModulesOf(modules: unknown): ModuleSpec[] {
  const list = Array.isArray(modules)
    ? modules
    : (modules && typeof modules === 'object' ? Object.values(modules) : listModuleSpecs())
  return list.filter((m) => m && typeof m === 'object' && (m as ModuleSpec).kind !== 'appearance' && !appearanceLike(m as Record<string, unknown>)) as ModuleSpec[]
}

/** Resolve one module spec from registry or a supplied list. */
export function resolveModuleSpec(id: unknown, modules?: unknown): ModuleSpec | AppearanceModuleSpec | null {
  const key = String(id ?? '').trim()
  if (!key) return null
  if (Array.isArray(modules)) {
    const hit = (modules as Array<Record<string, unknown>>).find((m) => String(m?.id ?? '') === key)
    if (hit) return hit as unknown as ModuleSpec
  }
  return moduleSpecOf(key)
}
