// h6-preset-appearance.ts — 规范身份的外观预设接缝（三态同一出处；老图 shape/title 保留优先）
import { H6_PRESET_IDS, resolveH6CanonicalType } from './h6-canonical-alias.ts'
import { applyH6Preset, h6TristateParmsOf, nodeCodeSpecOf, type NodeCodeSpec } from './node-code-spec.ts'
import { applyParmInterfaceLayers, normalizeParmInterface, type ParmInterface } from './houdini-parm-interface.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import type { HoudiniParm } from './houdini-parameter-layout.ts'

export interface H6ShellAppearance {
  canonical: string
  presetId: string
  shape: string
  label: string
  parmInterface?: ParmInterface
}

export interface NodeAppearancePreset {
  shape?: string
  label?: string
}

export interface NodeAppearanceSpec {
  default?: NodeAppearancePreset & { parmInterface?: ParmInterface }
  presets?: Record<string, NodeAppearancePreset>
}

const REGISTERED_APPEARANCE = new Map<string, NodeAppearanceSpec>()

/** 登记包声明的外壳外观预设（通用接缝，不认类型名）；返回注销函数，包卸载即清 */
export function registerNodeAppearance(type: unknown, spec: unknown): () => void {
  const key = String(type ?? '').trim()
  if (!key || !spec || typeof spec !== 'object') return () => {}
  const value = spec as NodeAppearanceSpec
  REGISTERED_APPEARANCE.set(key, value)
  return () => {
    if (REGISTERED_APPEARANCE.get(key) === value) REGISTERED_APPEARANCE.delete(key)
  }
}

export function nodeAppearanceOf(type: unknown): NodeAppearanceSpec | null {
  return REGISTERED_APPEARANCE.get(String(type ?? '').trim()) || null
}

const dataOf = (data: unknown): Record<string, unknown> =>
  (data && typeof data === 'object' ? data : {}) as Record<string, unknown>

const isKnownShape = (shape: unknown): shape is string =>
  typeof shape === 'string' && !!shape && Object.prototype.hasOwnProperty.call(NODE_SHAPES, shape)

/** 节点实例的外观预设 ID；缺失或非法回落 fifth（新建规范节点默认外壳） */
export function h6NodePresetOf(data: unknown): string {
  const d = dataOf(data)
  const wv = dataOf(d.widgetValues)
  const id = String(d.h6PresetId ?? wv.h6PresetId ?? '')
  return (H6_PRESET_IDS as readonly string[]).includes(id) ? id : 'fifth'
}

/** 由规范身份 + 预设解析外壳；data.shape / data.title 为存量外观，优先保留 */
export function h6ShellAppearanceOf(nodeType: unknown, data: unknown): H6ShellAppearance | null {
  const d = dataOf(data)
  const r = resolveH6CanonicalType(nodeType)
  const canonical = (r && !r.upgraded ? r.canonical : null) || (typeof d.h6Canonical === 'string' ? resolveH6CanonicalType(d.h6Canonical)?.canonical : null)
  if (!canonical) return null
  const presetId = h6NodePresetOf(d)
  const spec = nodeCodeSpecOf(canonical)
  if (spec) {
    const patched = applyH6Preset(spec, presetId)
    return {
      canonical,
      presetId,
      shape: typeof d.shape === 'string' && d.shape ? d.shape : patched.shell.shape,
      label: typeof d.title === 'string' && d.title ? d.title : patched.shell.label,
      parmInterface: patched.shell.parmInterface,
    }
  }
  const appearance = nodeAppearanceOf(canonical)
  if (!appearance) return null
  const base = appearance.default || {}
  const preset = appearance.presets?.[presetId]
  const presetShape = isKnownShape(preset?.shape) ? preset.shape : (isKnownShape(base.shape) ? base.shape : 'tilted')
  const explicitShape = typeof d.shape === 'string' && d.shape ? d.shape : ''
  const shape = explicitShape ? (isKnownShape(explicitShape) ? explicitShape : 'tilted') : presetShape
  const label = typeof d.title === 'string' && d.title ? d.title : String(preset?.label || base.label || canonical)
  return {
    canonical,
    presetId,
    shape,
    label,
    parmInterface: base.parmInterface,
  }
}

/** 三态同体参数树：预设参数布局 + 实例层 hidden 覆盖（越权字段按 V1 仅 hidden 生效） */
export function h6PresetParmsOf(nodeType: unknown, data: unknown, parms: readonly HoudiniParm[]): HoudiniParm[] {
  const d = dataOf(data)
  const r = resolveH6CanonicalType(nodeType)
  const canonical = (r && !r.upgraded ? r.canonical : null) || (typeof d.h6Canonical === 'string' ? resolveH6CanonicalType(d.h6Canonical)?.canonical : null)
  const spec: NodeCodeSpec | null = canonical ? nodeCodeSpecOf(canonical) : null
  const presetId = h6NodePresetOf(d)
  if (!spec) {
    const layout = canonical ? nodeAppearanceOf(canonical)?.default?.parmInterface : null
    if (!layout) return [...parms]
    const instance = normalizeParmInterface(d.parmInterface, 'instance')
    if (!instance.order && !instance.entries) return applyParmInterfaceLayers(parms, [layout])
    return applyParmInterfaceLayers(parms, [layout, instance])
  }
  const instance = normalizeParmInterface(d.parmInterface, 'instance')
  if (!instance.order && !instance.entries) return h6TristateParmsOf(spec, presetId, parms)
  return applyParmInterfaceLayers(parms, [applyH6Preset(spec, presetId).shell.parmInterface, instance])
}
