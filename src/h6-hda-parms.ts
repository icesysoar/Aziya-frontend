// h6-hda-parms.ts — HDA 提升参数 → 属性栏参数行（包声明 paramInterface 唯一出处）
import { hdaDefinitionOf } from './hda-definition-registry.ts'
import type { HoudiniParm } from './houdini-parameter-layout.ts'

export interface HdaParmSpec {
  key: string
  label?: string
  help?: string
  type?: string
  defaultValue?: unknown
  order?: number
  importedFrom?: Record<string, unknown>
  promotedFrom?: Record<string, unknown>
}

const obj = (v: unknown): Record<string, unknown> =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>

export function hdaParamSpecsOf(
  node: { type?: unknown; data?: unknown } | null | undefined,
  definitionOf: (type: string) => { subgraph?: unknown } | null | undefined = hdaDefinitionOf,
): HdaParmSpec[] {
  if (!node) return []
  const data = obj(node.data)
  const sub = obj(data.subgraph)
  const def = definitionOf(String(node.type || ''))
  const defSub = obj(def?.subgraph)
  const raw = Array.isArray(sub.paramInterface) ? sub.paramInterface
    : (Array.isArray(defSub.paramInterface) ? defSub.paramInterface : [])
  const specs: HdaParmSpec[] = []
  for (const item of raw) {
    const p = obj(item)
    const key = String(p.key ?? p.id ?? '')
    if (!key) continue
    specs.push({
      key,
      label: typeof p.label === 'string' ? p.label : key,
      help: typeof p.help === 'string' ? p.help : undefined,
      type: typeof p.type === 'string' ? p.type : undefined,
      defaultValue: p.defaultValue,
      order: typeof p.order === 'number' ? p.order : undefined,
      importedFrom: obj(p.importedFrom),
      promotedFrom: obj(p.promotedFrom),
    })
  }
  return specs.sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999))
}

function parmControlOf(spec: HdaParmSpec): string {
  const d = spec.defaultValue
  const t = String(spec.type || '')
  if (typeof d === 'boolean' || /bool/i.test(t)) return 'toggle'
  if (typeof d === 'number' || /^(int|float|number)$/i.test(t)) return 'number'
  return 'text'
}

export function hdaParmRowsOf(
  node: { type?: unknown; data?: unknown } | null | undefined,
  definitionOf: (type: string) => { subgraph?: unknown } | null | undefined = hdaDefinitionOf,
): HoudiniParm[] {
  const wv = obj(obj(node?.data).widgetValues)
  return hdaParamSpecsOf(node, definitionOf).map((s) => ({
    key: s.key,
    label: s.label || s.key,
    help: s.help,
    value: wv[s.key] !== undefined ? wv[s.key] : s.defaultValue,
    defaultValue: s.defaultValue,
    control: parmControlOf(s),
    resettable: s.defaultValue !== undefined,
  }))
}

export function hdaParmDefaultsOf(
  node: { type?: unknown; data?: unknown } | null | undefined,
  definitionOf: (type: string) => { subgraph?: unknown } | null | undefined = hdaDefinitionOf,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const s of hdaParamSpecsOf(node, definitionOf)) if (s.defaultValue !== undefined) out[s.key] = s.defaultValue
  return out
}
