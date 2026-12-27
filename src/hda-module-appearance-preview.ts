// Appearance preview derived from module chain plus appearance modules.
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

export interface AppearancePreviewResult {
  ok: boolean
  issues: string[]
  shape?: string
  label?: string
  skin?: string
  parmInterface?: ParmInterface
  parms?: HoudiniParm[]
  hostType?: string
  presetId?: string
  appearanceId?: string
  moduleId?: string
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

function targetField<T = unknown>(
  selected: AppearanceModuleSpec,
  target: AppearanceTarget,
  hostType: string,
  key: 'shape' | 'label' | 'skin' | 'parmInterface',
): T | undefined {
  const tv = (target as Record<string, unknown>)[key]
  if (tv !== undefined) return tv as T
  const raw = (selected as Record<string, unknown>)[key]
  if (raw === undefined) return undefined
  if (typeof raw === 'string') return raw as T
  if (key === 'parmInterface' && isParmInterfaceLike(raw)) return raw as T
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const map = raw as Record<string, unknown>
    if (hostType && hostType in map) return map[hostType] as T
    if ('*' in map) return map['*'] as T
    if ('default' in map) return map.default as T
  }
  return undefined
}

function normalizeChain(input: unknown): ModuleChain {
  if (input && typeof input === 'object' && Array.isArray((input as ModuleChain).modules)) return input as ModuleChain
  return chainFromSubgraph(input)
}

/** Derive `{shape,label,skin,parmInterface}` from chain + appearance modules, reusing shell appearance parsing. */
export function previewAppearanceOf(
  chainInput: unknown,
  modules?: unknown,
  opts: { hostType?: string } = {},
): AppearancePreviewResult {
  const chain = normalizeChain(chainInput)
  const extra = asObject(chain.extra)
  const hostType = String(
    opts.hostType
    || chain.hostType
    || extra.h6Canonical
    || extra.hostType
    || '',
  )
  const wantedRaw = chain.appearanceId ?? extra.appearanceId ?? extra.presetId ?? extra.h6PresetId ?? ''
  const wanted = String(wantedRaw || '')
  const appearances = appearanceListOf(modules)
  let selected: AppearanceModuleSpec | undefined
  if (wanted) {
    selected = appearances.find((m) =>
      m.id === wanted || m.presetId === wanted || m.id === `appearance:${wanted}`)
  }
  if (!selected && appearances.length === 1) selected = appearances[0]

  const issues: string[] = [...(chain.issues || [])]
  if (selected) {
    const check = validateAppearanceModule(selected)
    if (!check.ok) return { ok: false, issues: [...issues, ...check.issues] }
  }
  const target: AppearanceTarget = selected
    ? (selected.targets?.[hostType] || selected.targets?.['*'] || selected.targets?.default || {})
    : {}
  const presetId = String(selected?.presetId || wanted || '')

  const baseData: Record<string, unknown> = {}
  if (typeof extra.h6PresetId === 'string') baseData.h6PresetId = extra.h6PresetId
  if (typeof extra.shape === 'string') baseData.shape = extra.shape
  if (typeof extra.title === 'string') baseData.title = extra.title
  const base = hostType ? h6ShellAppearanceOf(hostType, baseData) : null

  const shapeRaw = selected ? targetField<string>(selected, target, hostType, 'shape') : undefined
  const labelRaw = selected ? targetField<string>(selected, target, hostType, 'label') : undefined
  const skinRaw = selected ? targetField<string>(selected, target, hostType, 'skin') : undefined
  const parmRaw = selected ? targetField<ParmInterface | Record<string, ParmInterface>>(selected, target, hostType, 'parmInterface') : undefined
  let selectedParm: ParmInterface | undefined
  if (parmRaw && typeof parmRaw === 'object') {
    if (isParmInterfaceLike(parmRaw)) selectedParm = parmRaw
    else {
      const map = parmRaw as Record<string, ParmInterface>
      selectedParm = map[hostType] || map['*'] || map.default
    }
  }
  const extraParm = extra.paramInterface
  const chainParm = isParmInterfaceLike(extraParm) ? extraParm : undefined
  const parmInterface = mergeParmInterfaces(
    base?.parmInterface || {},
    selectedParm || {},
    chainParm || {},
  )
  const specs = Array.isArray(extra.paramInterface) ? extra.paramInterface : []
  const rows = hdaParmRowsOf({ type: hostType, data: { subgraph: { paramInterface: specs } } })
  const parms = rows.length
    ? applyParmInterfaceLayers(rows, [base?.parmInterface || {}, selectedParm || {}, chainParm || {}])
    : []

  const shape = (typeof shapeRaw === 'string' && shapeRaw) || base?.shape || 'rect'
  const label = (typeof labelRaw === 'string' && labelRaw) || base?.label || chain.name || chain.id || ''
  const skin = (typeof skinRaw === 'string' && skinRaw) || 'standard'
  return {
    ok: issues.length === 0,
    issues,
    ...(issues.length ? {} : { shape, label, skin, parmInterface, parms }),
    ...(hostType ? { hostType } : {}),
    ...(presetId ? { presetId } : {}),
    ...(selected?.id ? { moduleId: selected.id, appearanceId: selected.id } : {}),
  }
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
