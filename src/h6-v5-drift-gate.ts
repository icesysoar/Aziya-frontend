// h6-v5-drift-gate.ts — V5 防漂移闸：唯一内核 / 24 别名 / 5 预设恒定 / Houdini 样式 / 实例级无越权（纯判据，零 IO）
import { H6_CANONICAL_TYPES, H6_OPALIAS, H6_PRESET_IDS, auditH6CanonicalAliasTable, resolveH6CanonicalType, type H6CanonicalId } from './h6-canonical-alias.ts'
import { applyH6Preset, nodeCodeSpecOf, validateCodeSpecRegistration, validateNodeCodeSpec, type NodeCodeSpec } from './node-code-spec.ts'
import { getHoudiniPath } from './node-houdini-edge.ts'
import { instanceParmInterfaceViolations } from './houdini-parm-interface.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'

export const H6_V5_DOC_STYLE_KEYS = ['style', 'css', 'className', 'class', 'h6Style', 'h6Layout', 'layoutSpec', 'styleOverride'] as const
export const H6_V5_DEF_STYLE_KEYS = ['style', 'css', 'className', 'class', 'h6Style', 'h6Layout', 'layoutSpec', 'styleOverride', 'color', 'bgColor', 'backgroundColor', 'iconColor', 'stroke', 'fill', 'borderColor'] as const
const CANONICAL_IDS = new Set<string>(H6_CANONICAL_TYPES.map((c) => c.id))
const BUCKETS = new Set<string>(H6_CANONICAL_TYPES.map((c) => c.bucket))
const COLOR_RE = /(?:^|[^\w-])(#[0-9a-fA-F]{3,4}\b|#[0-9a-fA-F]{6,8}\b|rgba?\s*\(|hsla?\s*\()/g
const PX_RE = /\b\d+(?:\.\d+)?px\b/gi
const HTML_RE = /<[a-zA-Z][^>]*>/g
const CLASS_KEYS = new Set(['class', 'className', 'classList', 'classNames'])
const DEFAULT_PATH_SAMPLES = [
  { sourceX: 100, sourceY: 40, targetX: 100, targetY: 180 },
  { sourceX: 100, sourceY: 40, targetX: 260, targetY: 190 },
  { sourceX: 100, sourceY: 40, targetX: 110, targetY: -60 },
]

export interface H6V5DriftOptions {
  specs?: Record<string, NodeCodeSpec>
  defs?: Record<string, any>
  presets?: readonly string[]
  docs?: readonly any[]
  pathSamples?: readonly { d: string }[]
  shapes?: Record<string, any>
}

/** 内核签名：原子集合 + 连线集合 + 提升口；不含外壳与预设，用于恒定对账 */
export function h6V5KernelSignature(spec: unknown): string {
  const s = (spec && typeof spec === 'object' ? spec : {}) as NodeCodeSpec
  const g = (s.graph && typeof s.graph === 'object' ? s.graph : {}) as NodeCodeSpec['graph']
  return JSON.stringify([
    (Array.isArray(g.nodes) ? g.nodes : []).map((n) => [n?.id, n?.prim, n?.shape, n?.atomKey ?? '', n?.widgets ?? {}]),
    (Array.isArray(g.links) ? g.links : []).map((l) => [l?.source, l?.target, l?.sourcePort ?? '', l?.targetPort ?? '']),
    g.exposedInputs ?? [],
    g.exposedOutputs ?? [],
  ])
}

/** 样式红线扫描：私有色值 / px / class / HTML；返回去重后的违规标签数组 */
export function h6V5StyleViolations(value: unknown, at = ''): string[] {
  const found: string[] = []
  const add = (tag: string) => { if (!found.includes(tag)) found.push(tag) }
  const scanText = (text: string, key: string) => {
    for (const m of text.matchAll(COLOR_RE)) add(`private-color:${m[1] || m[0].trim()}`)
    for (const m of text.matchAll(PX_RE)) add(`px-unit:${m[0]}`)
    for (const m of text.matchAll(HTML_RE)) add(`html-markup:${m[0]}`)
    if (CLASS_KEYS.has(key) || /\bclass\s*=/.test(text)) add(`class-override:${key || 'class'}`)
  }
  const walk = (node: unknown, key: string, path: string) => {
    if (typeof node === 'string') { scanText(node, key); return }
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach((v, i) => walk(v, key, `${path}[${i}]`)); return }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (CLASS_KEYS.has(k)) add(`class-override:${k}`)
      walk(v, k, path ? `${path}.${k}` : k)
    }
  }
  walk(value, at, at)
  return found
}

function shapeAnchors(shapes: Record<string, any>, shape: string, dir: 'input' | 'output'): number[] {
  const raw = shapes[shape]?.[dir === 'input' ? 'inputs' : 'outputs']
  if (!Array.isArray(raw)) return []
  return raw.filter((a: any) => Array.isArray(a) && a.length >= 3 && typeof a[1] === 'number').map((a: any) => a[1])
}

function pickKeys(obj: Record<string, any>, keys: readonly string[]): Record<string, any> {
  const out: Record<string, any> = {}
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k]
  return out
}

function kernelSignatureOf(id: string): string {
  const builtin = nodeCodeSpecOf(id)
  return builtin ? h6V5KernelSignature(builtin) : ''
}

/** 全量防漂移审计；传入 defs / docs 时追加装载期与图级判据，返回 issues 空数组 = 合规 */
export function auditH6V5Drift(options: H6V5DriftOptions = {}): { ok: boolean; issues: string[]; checked: Record<string, number> } {
  const issues: string[] = []
  const specs = options.specs || Object.fromEntries(H6_CANONICAL_TYPES.map((c) => [c.id, nodeCodeSpecOf(c.id)!]))
  const defs = options.defs || {}
  const presets = options.presets || H6_PRESET_IDS
  const docs = options.docs || []
  const shapes = options.shapes || NODE_SHAPES
  const pathSamples = options.pathSamples || DEFAULT_PATH_SAMPLES.map((p) => ({ d: getHoudiniPath(p)[0] }))
  const usedShapes = new Set<string>()

  // 1. 身份与别名表全覆盖
  for (const issue of auditH6CanonicalAliasTable()) issues.push(`alias-table:${issue}`)
  for (const a of H6_OPALIAS) {
    const r = resolveH6CanonicalType(a.alias)
    if (r?.canonical !== a.canonical || r.presetId !== a.presetId) issues.push(`alias-resolve:${a.alias}`)
  }

  // 2. 4 类唯一内核 + 5 预设切换内核恒定 + 形状白名单
  for (const def of H6_CANONICAL_TYPES) {
    const spec = specs[def.id]
    if (!spec) { issues.push(`missing-kernel:${def.id}`); continue }
    const check = validateNodeCodeSpec(spec)
    for (const issue of check.issues) if (issue !== 'preset-graph-override') issues.push(`kernel-invalid:${def.id}:${issue}`)
    usedShapes.add(String(spec.shell?.shape))
    for (const n of Array.isArray(spec.graph?.nodes) ? spec.graph.nodes : []) usedShapes.add(String(n?.shape))
    const builtinSig = kernelSignatureOf(def.id)
    for (const preset of presets) {
      let patched: NodeCodeSpec
      try { patched = applyH6Preset(spec, String(preset)) } catch { issues.push(`preset-kernel-drift:${def.id}@${preset}`); continue }
      if (patched.internalName !== def.id || h6V5KernelSignature(patched) !== builtinSig) issues.push(`preset-kernel-drift:${def.id}@${preset}`)
    }
    for (const tag of h6V5StyleViolations(pickKeys(spec.shell || {}, H6_V5_DEF_STYLE_KEYS))) issues.push(`shell-style:${def.id}:${tag}`)
    for (const [presetId, patch] of Object.entries((spec.presets || {}) as Record<string, any>)) {
      for (const tag of h6V5StyleViolations(pickKeys(patch?.shell || {}, H6_V5_DEF_STYLE_KEYS))) issues.push(`preset-style:${def.id}@${presetId}:${tag}`)
    }
  }
  for (const shape of usedShapes) {
    if (!(shape in shapes)) { issues.push(`unknown-shape:${shape}`); continue }
    const ins = shapeAnchors(shapes, shape, 'input')
    const outs = shapeAnchors(shapes, shape, 'output')
    if (ins.length && outs.length && Math.max(...ins) >= Math.min(...outs)) issues.push(`port-direction:${shape}`)
  }

  // 3. 皮带几何：仅 M/L/A，无三次贝塞尔或其它弯曲线指令
  for (const sample of pathSamples) {
    if (typeof sample?.d !== 'string' || !/^M[\d.,\sLMA-]*$/.test(sample.d) || /[CQSTcqst]/.test(sample.d)) {
      issues.push(`bezier-path:${sample?.d ?? ''}`)
    }
  }

  // 4. 装载期 defs：第 5 份同功能实现 / 别名标注 / 同桶多版本 / 双执行器
  const defEntries = defs && typeof defs === 'object' ? Object.entries(defs) : []
  const hasCanonical = defEntries.some(([type]) => CANONICAL_IDS.has(type))
  const seenAliases = new Set<string>()
  for (const [type, def] of defEntries) {
    const d = (def && typeof def === 'object' ? def : {}) as Record<string, any>
    const r = resolveH6CanonicalType(type)
    if (CANONICAL_IDS.has(type)) {
      const target = d.h6Canonical || d.h6Opalias || d.codeSpec?.internalName
      if (target && target !== type) issues.push(`canonical-target-drift:${type}`)
      if (d.codeSpec && h6V5KernelSignature(d.codeSpec) !== kernelSignatureOf(type)) issues.push(`canonical-kernel-drift:${type}`)
      const builtinSpec = nodeCodeSpecOf(type)
      if (d.codeSpec && builtinSpec) {
        if (JSON.stringify(d.codeSpec.shell) !== JSON.stringify(builtinSpec.shell)) issues.push(`canonical-shell-drift:${type}`)
        if (JSON.stringify(d.codeSpec.presets || {}) !== JSON.stringify(builtinSpec.presets || {})) issues.push(`canonical-preset-drift:${type}`)
      }
      const reg = validateCodeSpecRegistration(d)
      if (!reg.ok) for (const issue of reg.issues) issues.push(`registration:${type}:${issue}`)
      for (const tag of h6V5StyleViolations(pickKeys(d, H6_V5_DEF_STYLE_KEYS))) issues.push(`def-style:${type}:${tag}`)
      continue
    }
    if (/^canonical::/.test(type)) {
      const m = /^canonical::([a-z-]+)::(\d+)$/.exec(type)
      if (m && BUCKETS.has(m[1])) issues.push(`extra-canonical-version:${type}`)
      continue
    }
    if (r?.alias) {
      seenAliases.add(r.alias)
      if (!d.deprecated) issues.push(`alias-not-deprecated:${type}`)
      if (d.h6Opalias !== r.canonical) issues.push(`alias-canonical-drift:${type}`)
      if (d.h6PresetId !== r.presetId) issues.push(`alias-preset-drift:${type}`)
      continue
    }
    const target = d.h6Canonical || d.h6Opalias || d.codeSpec?.internalName
    if (typeof target === 'string' && resolveH6CanonicalType(target)?.canonical) issues.push(`fifth-implementation:${type}`)
  }
  if (hasCanonical) for (const a of H6_OPALIAS) if (!seenAliases.has(a.alias)) issues.push(`missing-alias-def:${a.alias}`)

  // 5. 图级文档：实例级参数接口无越权 + 新增样式覆盖零私有字段（V4 保留外观字段不误伤）
  for (const doc of docs) {
    const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
    for (const node of nodes) {
      const id = String(node?.id ?? '')
      const data = (node?.data && typeof node.data === 'object' ? node.data : {}) as Record<string, any>
      for (const field of instanceParmInterfaceViolations(data.parmInterface)) issues.push(`instance-parm-override:${id}:${field}`)
      for (const tag of h6V5StyleViolations(pickKeys(data, H6_V5_DOC_STYLE_KEYS))) issues.push(`doc-style:${id}:${tag}`)
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    checked: {
      canonicals: H6_CANONICAL_TYPES.length,
      aliases: H6_OPALIAS.length,
      presets: presets.length,
      shapes: usedShapes.size,
      defs: defEntries.length,
      docs: docs.length,
      pathSamples: pathSamples.length,
    },
  }
}

export type { H6CanonicalId }
