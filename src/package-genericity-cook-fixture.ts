import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { executeGraph } from './core-execution-engine.ts'

export interface CookPort {
  type?: string
  label?: string
  required?: boolean
}

export interface CookNodeDef {
  type: string
  title?: string
  category?: string
  description?: string
  inputs?: Record<string, CookPort | string>
  outputs?: Record<string, CookPort | string>
  widgets?: Record<string, unknown>
  defaults?: Record<string, unknown>
  execute?: (inputs: Record<string, unknown>, widgets: Record<string, unknown>, ctx?: unknown) => unknown
}

export type CookExecutor = (inputs: Record<string, unknown>, widgets: Record<string, unknown>, ctx?: unknown) => unknown

export interface CookCatalog {
  defs: Record<string, CookNodeDef>
  executors: Record<string, CookExecutor>
  packages: string[]
}

export interface CookCase {
  name: string
  inputs: Record<string, unknown>
  widgets?: Record<string, unknown>
  widgetsA?: Record<string, unknown>
  widgetsB?: Record<string, unknown>
}

export interface CookCompareItem {
  caseName: string
  inputs: Record<string, unknown>
  widgetsA: Record<string, unknown>
  widgetsB: Record<string, unknown>
  outputA: Record<string, unknown> | null
  outputB: Record<string, unknown> | null
  errorsA: string[]
  errorsB: string[]
  equal: boolean
}

export interface CookCompareResult {
  family: string
  nodeA: string
  nodeB: string
  signatureEqual: boolean
  inputSignatureEqual: boolean
  equivalent: boolean
  errorsA: string[]
  errorsB: string[]
  items: CookCompareItem[]
  firstDifference: CookCompareItem | null
}

export interface CookCompareOptions {
  family?: string
  executors?: Record<string, CookExecutor>
}

export interface CounterexampleSpec {
  name: string
  family: string
  nodeA: string
  nodeB: string
  cases: CookCase[]
}

const SEED_TYPE = '__g2_cook_seed__'
const TARGET_ID = '__g2_cook_target__'

function normalizePorts(ports: Record<string, CookPort | string> | undefined): Record<string, { type: string; required: boolean }> {
  const out: Record<string, { type: string; required: boolean }> = {}
  for (const [name, spec] of Object.entries(ports || {})) {
    const obj = typeof spec === 'string' ? { type: spec } : (spec || {})
    out[name] = { type: obj.type || 'ANY', required: Boolean(obj.required) }
  }
  return out
}

export function portSignature(def: CookNodeDef): string {
  return JSON.stringify({ inputs: normalizePorts(def.inputs), outputs: normalizePorts(def.outputs) })
}

export function inputPortSignature(def: CookNodeDef): string {
  return JSON.stringify(normalizePorts(def.inputs))
}

export async function loadUtilCookCatalog(rootDir = path.resolve(process.cwd(), 'node-packages')): Promise<CookCatalog> {
  const defs: Record<string, CookNodeDef> = {}
  const executors: Record<string, CookExecutor> = {}
  const packages: string[] = []
  const dirs = fs.readdirSync(rootDir).filter((name) => name.startsWith('util-')).sort()
  for (const dir of dirs) {
    const entry = path.join(rootDir, dir, 'index.mjs')
    if (!fs.existsSync(entry)) continue
    const mod = await import(pathToFileURL(entry).href)
    if (typeof mod.register !== 'function') continue
    const collected: CookNodeDef[] = []
    mod.register({ registerNode: (def: CookNodeDef) => collected.push(def) })
    for (const def of collected) {
      defs[def.type] = def
      executors[def.type] = (inputs, widgets, ctx) => def.execute?.(inputs || {}, widgets || {}, ctx)
      packages.push(dir)
    }
  }
  return { defs, executors, packages }
}

export async function cookOne(
  def: CookNodeDef,
  inputs: Record<string, unknown>,
  widgets: Record<string, unknown> = {},
  extraExecutors: Record<string, CookExecutor> = {},
): Promise<{ outputs: Record<string, unknown> | null; errors: string[] }> {
  const mergedWidgets = { ...(def.defaults || {}), ...widgets }
  const seedNode = { id: '__g2_cook_seed__', type: SEED_TYPE, position: { x: 0, y: 0 }, data: { nodeType: SEED_TYPE, widgetValues: {} } }
  const targetNode = {
    id: TARGET_ID,
    type: def.type,
    position: { x: 1, y: 0 },
    data: { nodeType: def.type, widgetValues: mergedWidgets },
  }
  const edges = Object.keys(inputs).map((port) => ({
    id: `${SEED_TYPE}->${TARGET_ID}:${port}`,
    source: SEED_TYPE,
    target: TARGET_ID,
    sourceHandle: port,
    targetHandle: port,
  }))
  const executors: Record<string, CookExecutor> = {
    ...extraExecutors,
    [SEED_TYPE]: () => ({ ...inputs }),
    [def.type]: (i, w, ctx) => def.execute?.(i || {}, w || {}, ctx),
  }
  const result = await executeGraph([seedNode, targetNode], edges, { executors, cache: false })
  const errors = (result.errors || []).map((e: { nodeId?: string; error?: string }) => `${e.nodeId || '?'}: ${e.error || 'unknown'}`)
  return { outputs: result.results.get(TARGET_ID) ?? null, errors }
}

export async function cookCompare(
  oldDefA: CookNodeDef,
  oldDefB: CookNodeDef,
  cases: CookCase[],
  options: CookCompareOptions = {},
): Promise<CookCompareResult> {
  const extra = options.executors || {}
  const items: CookCompareItem[] = []
  for (const c of cases) {
    const widgetsA = { ...(c.widgets || {}), ...(c.widgetsA || {}) }
    const widgetsB = { ...(c.widgets || {}), ...(c.widgetsB || {}) }
    const [a, b] = await Promise.all([
      cookOne(oldDefA, c.inputs, widgetsA, extra),
      cookOne(oldDefB, c.inputs, widgetsB, extra),
    ])
    const equal = a.errors.length === 0 && b.errors.length === 0 && isDeepStrictEqual(a.outputs, b.outputs)
    items.push({
      caseName: c.name,
      inputs: c.inputs,
      widgetsA: { ...(oldDefA.defaults || {}), ...widgetsA },
      widgetsB: { ...(oldDefB.defaults || {}), ...widgetsB },
      outputA: a.outputs,
      outputB: b.outputs,
      errorsA: a.errors,
      errorsB: b.errors,
      equal,
    })
  }
  return {
    family: options.family || 'unknown',
    nodeA: oldDefA.type,
    nodeB: oldDefB.type,
    signatureEqual: portSignature(oldDefA) === portSignature(oldDefB),
    inputSignatureEqual: inputPortSignature(oldDefA) === inputPortSignature(oldDefB),
    equivalent: items.length > 0 && items.every((i) => i.equal),
    errorsA: items.flatMap((i) => i.errorsA),
    errorsB: items.flatMap((i) => i.errorsB),
    items,
    firstDifference: items.find((i) => !i.equal) ?? null,
  }
}

export class MergeEquivalenceError extends Error {
  comparison: CookCompareResult
  constructor(comparison: CookCompareResult) {
    const first = comparison.firstDifference
    super(`合并等价性判红（不等价）: ${comparison.nodeA} vs ${comparison.nodeB} 在「${first?.caseName || '?'}」真 cook 输出不等`)
    this.name = 'MergeEquivalenceError'
    this.comparison = comparison
  }
}

export function assertComparisonEquivalent(comparison: CookCompareResult): CookCompareResult {
  if (!comparison.equivalent) throw new MergeEquivalenceError(comparison)
  return comparison
}

export async function assertMergeEquivalence(
  oldDefA: CookNodeDef,
  oldDefB: CookNodeDef,
  cases: CookCase[],
  options: CookCompareOptions = {},
): Promise<CookCompareResult> {
  return assertComparisonEquivalent(await cookCompare(oldDefA, oldDefB, cases, options))
}

export function makeForkTextCandidate(): CookNodeDef {
  let def: CookNodeDef | null = null
  const ctx = { registerNode: (d: CookNodeDef) => { def = d } }
  const register = (c: typeof ctx) => {
    c.registerNode({
      type: 'fork.text-merge-v1',
      title: '候选合并·文本变换（分叉包）',
      inputs: { TEXT: { type: 'STRING', label: '文本', required: false } },
      outputs: { TEXT: { type: 'STRING', label: '结果' } },
      widgets: { style: { type: 'select', default: 'upper' }, width: { type: 'text', default: '8' }, fill: { type: 'text', default: '0' } },
      defaults: { style: 'upper', width: '8', fill: '0' },
      execute(inputs, widgets) {
        const width = Math.max(0, Math.floor(Number(widgets.width ?? 8) || 0))
        const raw = String(inputs.TEXT ?? '').toUpperCase()
        let text = raw
        while (text.length < width) text += ' '
        return { TEXT: text.slice(0, width) }
      },
    })
  }
  register(ctx)
  if (!def) throw new Error('分叉包 register 未产出节点定义')
  return def
}

export const COUNTEREXAMPLE_SPECS: CounterexampleSpec[] = [
  {
    name: 'array-sort-vs-uniq',
    family: 'array',
    nodeA: 'util.array-sort',
    nodeB: 'util.array-uniq',
    cases: [
      { name: '含重复乱序整数', inputs: { ITEMS: [3, 1, 3, 2] } },
      { name: '空数组边界', inputs: { ITEMS: [] } },
    ],
  },
  {
    name: 'array-uniq-vs-flatten',
    family: 'array',
    nodeA: 'util.array-uniq',
    nodeB: 'util.array-flatten',
    cases: [
      { name: '嵌套重复数组', inputs: { ITEMS: [[1, 2], [1, 2]] } },
      { name: '单层含重复数组', inputs: { ITEMS: [1, 2, 1] } },
    ],
  },
  {
    name: 'text-case-vs-pad',
    family: 'text',
    nodeA: 'util.text-case',
    nodeB: 'util.text-pad',
    cases: [
      { name: '短文本默认参数', inputs: { TEXT: 'Ada' } },
      { name: '超宽文本截断边界', inputs: { TEXT: 'AdaLovelace' } },
    ],
  },
  {
    name: 'text-case-vs-base64',
    family: 'text',
    nodeA: 'util.text-case',
    nodeB: 'util.base64-codec',
    cases: [
      { name: 'ASCII 短文本', inputs: { TEXT: 'Ada' } },
      { name: '中文边界', inputs: { TEXT: '中文' } },
    ],
  },
  {
    name: 'num-clamp-vs-round',
    family: 'num',
    nodeA: 'util.num-clamp',
    nodeB: 'util.num-round',
    cases: [
      { name: '小数两位边界', inputs: { VALUE: 12.345 } },
      { name: '超上限边界', inputs: { VALUE: 120 } },
    ],
  },
  {
    name: 'json-flatten-vs-sort-keys',
    family: 'json',
    nodeA: 'util.json-flatten',
    nodeB: 'util.json-sort-keys',
    cases: [
      { name: '嵌套对象', inputs: { DATA: { b: 1, a: { c: 2 } } } },
      { name: 'JSON 字符串输入', inputs: { DATA: '{"b":1,"a":2}' } },
    ],
  },
  {
    name: 'json-diff-vs-merge',
    family: 'json',
    nodeA: 'util.json-diff',
    nodeB: 'util.json-merge',
    cases: [
      { name: '两不相交对象', inputs: { A: { a: 1 }, B: { b: 2 } } },
      { name: '同键异值对象', inputs: { A: { a: 1 }, B: { a: 2 } } },
    ],
  },
]
