import fs from 'node:fs'
import path from 'node:path'

export type GenericityTier = '可归并' | '须证伪' | '不可并'

export const GENERICITY_TIERS: readonly GenericityTier[] = ['可归并', '须证伪', '不可并'] as const

export interface PortSpec {
  name: string
  type: string
  required: boolean
}

export interface OutputSpec {
  name: string
  type: string
}

export interface WidgetSpec {
  name: string
  type: string
}

export interface ExecuteSkeleton {
  params: string[]
  widgetReads: string[]
  inputReads: string[]
  returnsObject: boolean
  bodyLength: number
}

export interface PackageSignature {
  packageName: string
  family: string
  nodeType: string
  title: string
  inputs: PortSpec[]
  outputs: OutputSpec[]
  widgets: WidgetSpec[]
  inputSignature: string
  outputSignature: string
  widgetKeySet: string
  shapeKey: string
  executeSkeleton: ExecuteSkeleton | null
}

export interface ClassificationRow {
  packageName: string
  family: string
  tier: GenericityTier
  reason: string
  peers: string[]
}

export interface ClassificationResult {
  tiers: Record<GenericityTier, PackageSignature[]>
  rows: ClassificationRow[]
  families: string[]
  stats: {
    hitCount: number
    familyCount: number
    candidateCount: number
    tiers: Record<GenericityTier, number>
  }
}

interface TopField {
  key: string
  value: string
}

const FAMILY_ALIASES: Record<string, string> = { base64: 'codec' }

const TYPE_FIELD = /['"]?type['"]?\s*:\s*['"]([^'"]+)['"]/
const REQUIRED_FIELD = /['"]?required['"]?\s*:\s*(true|false)/
const ENTRY_START = /['"]?([A-Za-z0-9_$]+)['"]?\s*:\s*\{/y
const KEY_START = /['"]?([A-Za-z0-9_$]+)['"]?\s*:/y
const STRING_CHAR = new Set(['"', "'", '`'])

export function familyOf(packageName: string): string {
  const stem = packageName.replace(/^util-/, '')
  const head = stem.split('-')[0] ?? 'other'
  return FAMILY_ALIASES[head] ?? head
}

function balancedBlock(source: string, openIndex: number): string {
  const open = source[openIndex]
  if (open !== '{') return ''
  let depth = 0
  let quote = ''
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = ''
      continue
    }
    if (STRING_CHAR.has(ch)) { quote = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return source.slice(openIndex, i + 1)
    }
  }
  return ''
}

function topLevelFields(body: string): TopField[] {
  const content = body.startsWith('{') && body.endsWith('}') ? body.slice(1, -1) : body
  const fields: TopField[] = []
  let i = 0
  while (i < content.length) {
    while (i < content.length && /[\s,]/.test(content[i])) i++
    KEY_START.lastIndex = i
    const keyMatch = KEY_START.exec(content)
    if (!keyMatch) break
    let j = keyMatch.index + keyMatch[0].length
    while (j < content.length && /\s/.test(content[j])) j++
    if (content[j] === '{') {
      const block = balancedBlock(content, j)
      fields.push({ key: keyMatch[1], value: block })
      i = j + (block ? block.length : 1)
    } else {
      let quote = ''
      const start = j
      while (j < content.length) {
        const ch = content[j]
        if (quote) {
          if (ch === '\\') { j += 2; continue }
          if (ch === quote) quote = ''
        } else if (STRING_CHAR.has(ch)) quote = ch
        else if (ch === ',' || ch === '}') break
        j++
      }
      fields.push({ key: keyMatch[1], value: content.slice(start, j).trim() })
      i = j + (content[j] === ',' ? 1 : 0)
    }
  }
  return fields
}

function objectItems(block: string): { name: string; inner: string }[] {
  const content = block.startsWith('{') && block.endsWith('}') ? block.slice(1, -1) : block
  const items: { name: string; inner: string }[] = []
  let i = 0
  while (i < content.length) {
    while (i < content.length && /[\s,]/.test(content[i])) i++
    ENTRY_START.lastIndex = i
    const match = ENTRY_START.exec(content)
    if (!match) break
    const open = match.index + match[0].length - 1
    const innerBlock = balancedBlock(content, open)
    items.push({ name: match[1], inner: innerBlock.slice(1, -1) })
    i = open + (innerBlock ? innerBlock.length : 1)
  }
  return items
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort()
}

function readExecutedKeys(execBody: string, varName: string): string[] {
  const keys: string[] = []
  const dot = new RegExp(`\\b${varName}\\.([A-Za-z_$][\\w$]*)`, 'g')
  const bracket = new RegExp(`\\b${varName}\\[\\s*['"]([^'"]+)['"]\\s*\\]`, 'g')
  for (const match of execBody.matchAll(dot)) keys.push(match[1])
  for (const match of execBody.matchAll(bracket)) keys.push(match[1])
  return uniqueSorted(keys)
}

function extractExecuteSkeleton(registerBody: string): ExecuteSkeleton | null {
  const match = /execute\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\)\s*\{/.exec(registerBody)
  if (!match) return null
  const body = balancedBlock(registerBody, match.index + match[0].length - 1)
  return {
    params: [match[1], match[2]],
    widgetReads: readExecutedKeys(body, match[2]),
    inputReads: readExecutedKeys(body, match[1]),
    returnsObject: /return\s*\{/.test(body),
    bodyLength: body.length,
  }
}

export function packageSignatureOf(source: string): PackageSignature {
  const start = /registerNode\s*\(\s*\{/.exec(source)
  const block = start ? balancedBlock(source, start.index + start[0].length - 1) : ''
  const fields = topLevelFields(block)
  const field = (key: string) => fields.find((f) => f.key === key)?.value ?? '{}'

  const inputs: PortSpec[] = objectItems(field('inputs')).map(({ name, inner }) => ({
    name,
    type: TYPE_FIELD.exec(inner)?.[1] ?? '',
    required: REQUIRED_FIELD.exec(inner)?.[1] === 'true',
  }))
  const outputs: OutputSpec[] = objectItems(field('outputs')).map(({ name, inner }) => ({
    name,
    type: TYPE_FIELD.exec(inner)?.[1] ?? '',
  }))
  const widgets: WidgetSpec[] = objectItems(field('widgets')).map(({ name, inner }) => ({
    name,
    type: TYPE_FIELD.exec(inner)?.[1] ?? '',
  }))

  const inputSignature = inputs.map((p) => `${p.name}:${p.type}${p.required ? '!' : ''}`).join(',')
  const outputSignature = outputs.map((p) => `${p.name}:${p.type}`).join(',')
  const widgetKeySet = widgets.map((w) => `${w.name}:${w.type}`).sort().join(',')
  const shapeKey = [
    inputs.map((p) => p.type).sort().join(','),
    outputs.map((p) => p.type).sort().join(','),
    widgets.map((w) => w.type).sort().join(','),
  ].join('>')

  return {
    packageName: '',
    family: '',
    nodeType: /^\s*['"]([^'"]+)['"]/.exec(field('type'))?.[1] ?? '',
    title: /^\s*['"]([^'"]+)['"]/.exec(field('title'))?.[1] ?? '',
    inputs,
    outputs,
    widgets,
    inputSignature,
    outputSignature,
    widgetKeySet,
    shapeKey,
    executeSkeleton: extractExecuteSkeleton(block),
  }
}

export function scanUtilPackages(root: string = process.cwd()): PackageSignature[] {
  const dir = path.join(root, 'node-packages')
  let names: string[]
  try {
    names = fs.readdirSync(dir).filter((n) => n.startsWith('util-')).sort()
  } catch {
    return []
  }
  const entries: PackageSignature[] = []
  for (const name of names) {
    const entry = path.join(dir, name, 'index.mjs')
    if (!fs.existsSync(entry)) continue
    const sig = packageSignatureOf(fs.readFileSync(entry, 'utf8'))
    entries.push({ ...sig, packageName: name, family: familyOf(name) })
  }
  return entries
}

function widgetCompatible(a: PackageSignature, b: PackageSignature): boolean {
  const types = new Map(a.widgets.map((w) => [w.name, w.type]))
  return b.widgets.every((w) => !types.has(w.name) || types.get(w.name) === w.type)
}

function sameOutputShape(a: PackageSignature, b: PackageSignature): boolean {
  const aTypes = a.outputs.map((p) => p.type).sort().join(',')
  const bTypes = b.outputs.map((p) => p.type).sort().join(',')
  return aTypes === bTypes
    || a.outputs[0]?.type === b.outputs[0]?.type
    || a.outputs.length === b.outputs.length
}

export function classifyPackages(entries: PackageSignature[]): ClassificationResult {
  const tiers: Record<GenericityTier, PackageSignature[]> = {
    可归并: [],
    须证伪: [],
    不可并: [],
  }
  const rows: ClassificationRow[] = []
  for (const entry of entries) {
    const peers = entries.filter((other) => other.packageName !== entry.packageName)
    const exact = peers.filter((other) =>
      other.family === entry.family
      && other.inputSignature === entry.inputSignature
      && other.outputSignature === entry.outputSignature
      && widgetCompatible(entry, other))
    const shape = peers.filter((other) =>
      widgetCompatible(entry, other)
      && ((other.inputSignature === entry.inputSignature && sameOutputShape(entry, other))
        || other.shapeKey === entry.shapeKey))
    let tier: GenericityTier
    let reason: string
    let group: PackageSignature[]
    if (exact.length > 0) {
      tier = '可归并'
      reason = '同族且输入输出签名完全一致、widget 键集兼容，可参数化合一'
      group = exact
    } else if (shape.length > 0) {
      tier = '须证伪'
      reason = '端口签名同形但输出命名或语义可能不同，须真 cook 反例比对'
      group = shape
    } else {
      tier = '不可并'
      reason = '端口签名或输出形态显著不同，不进入参数化归并候选'
      group = []
    }
    tiers[tier].push(entry)
    rows.push({
      packageName: entry.packageName,
      family: entry.family,
      tier,
      reason,
      peers: group.map((p) => p.packageName),
    })
  }
  const families = uniqueSorted(entries.map((e) => e.family))
  return {
    tiers,
    rows,
    families,
    stats: {
      hitCount: entries.length,
      familyCount: families.length,
      candidateCount: tiers['可归并'].length + tiers['须证伪'].length,
      tiers: {
        可归并: tiers['可归并'].length,
        须证伪: tiers['须证伪'].length,
        不可并: tiers['不可并'].length,
      },
    },
  }
}
