/**
 * pkg-migration-map.ts —— S10：把作者数据流转映射编译为确定性字段映射表。
 *
 * 事实来源（唯一真相源，不复制规则）：
 *   · 作者极简清单与 dataFlow 白名单：src/author-metadata-schema.ts（S4）
 *   · 六个工作流旧字段分派口径：src/core-workflow-adapters.ts（T6）
 *   · aziya.geo.v1 point 属性与通用输入键：src/core-particle-schema.ts（T3）
 *
 * 编译结果：六个工作流各自的「旧字段路径 → point 属性」有序映射表，作者声明优先，
 * 其余属性由适配层键序与 T3 透传/派生口径补齐，保证 12 个 point 属性无缺项。
 * 纪律：求值期零 IO / 零 DOM / 零时钟 / 零随机；入参只读不改；输出深度冻结；
 * 缺工作流、重复工作流、未知旧字段或属性缺项一律显式判红，不静默降级。
 */
import {
  AUTHOR_DATA_FLOW_TARGETS,
  parseAuthorManifest,
  type AuthorManifest,
  type AuthorManifestInput,
} from './author-metadata-schema.ts'
import { WORKFLOW_EVENT_ADAPTERS } from './core-workflow-adapters.ts'
import {
  PARTICLE_WORKFLOWS,
  type ParticleEventKind,
  type ParticleWorkflow,
} from './core-particle-schema.ts'

/** aziya.geo.v1 point 必填属性（与 ParticlePointAttributes 同源，非可选 11 项） */
export const POINT_REQUIRED_ATTRIBUTES: readonly PointAttributeKey[] = Object.freeze([
  'id', 'age', 'v', 'Cd', 'name', 'P', 'kind', 'workflow', 'step', 'ts', 'weight',
])

/** aziya.geo.v1 point 可选属性 */
export const POINT_OPTIONAL_ATTRIBUTES: readonly PointAttributeKey[] = Object.freeze(['payload'])

/** aziya.geo.v1 point 属性闭表（与 S4 AUTHOR_DATA_FLOW_TARGETS 同一集合） */
export const POINT_ATTRIBUTE_KEYS: readonly PointAttributeKey[] = Object.freeze([
  ...POINT_REQUIRED_ATTRIBUTES,
  ...POINT_OPTIONAL_ATTRIBUTES,
])

export type PointAttributeKey = 'id' | 'age' | 'v' | 'Cd' | 'name' | 'P'
  | 'kind' | 'workflow' | 'step' | 'ts' | 'weight' | 'payload'

/** 来源优先级：作者声明 > 适配层键序 > T3 通用透传/派生 */
export type FieldMapOrigin = 'author' | 'adapter' | 'derived'

export interface FieldMapEntry {
  /** 旧字段路径（点分 / 数组下标） */
  readonly source: string
  /** aziya.geo.v1 point 属性名 */
  readonly target: PointAttributeKey
  /** 作者声明的事件类型；null 表示全六类事件通用 */
  readonly kind: ParticleEventKind | null
  readonly origin: FieldMapOrigin
  /** 数字越小优先级越高（同 target 按此顺序消费） */
  readonly priority: number
}

export interface WorkflowFieldMap {
  readonly workflow: ParticleWorkflow
  /** 按 point 属性分组的映射（属性键序与 POINT_ATTRIBUTE_KEYS 一致） */
  readonly byAttribute: Readonly<Record<PointAttributeKey, readonly FieldMapEntry[]>>
  /** 按旧字段路径分组的映射（路径按码位排序） */
  readonly bySource: Readonly<Record<string, readonly FieldMapEntry[]>>
  /** 全部条目（target → priority → source → kind 确定性排序） */
  readonly entries: readonly FieldMapEntry[]
  /** 编译期缺项清单；buildFieldMap 保证恒为空数组 */
  readonly missingAttributes: readonly PointAttributeKey[]
  /** 与适配层同源的事件类型别名表（旧类型值 → T3 六类闭表） */
  readonly kindAliases: Readonly<Record<string, ParticleEventKind>>
}

export interface FieldMap {
  readonly schema: 'aziya.geo.v1'
  readonly workflowOrder: readonly ParticleWorkflow[]
  readonly attributes: readonly PointAttributeKey[]
  readonly workflows: Readonly<Record<ParticleWorkflow, WorkflowFieldMap>>
}

const ATTRIBUTE_ORDER: ReadonlyMap<PointAttributeKey, number> = new Map(
  POINT_ATTRIBUTE_KEYS.map((key, i) => [key, i]),
)
const ATTRIBUTE_SET: ReadonlySet<string> = new Set(POINT_ATTRIBUTE_KEYS)
const WORKFLOW_SET: ReadonlySet<string> = new Set(PARTICLE_WORKFLOWS)
const ORIGIN_PRIORITY: Readonly<Record<FieldMapOrigin, number>> = {
  author: 0, adapter: 1, derived: 2,
}

/** 与 T3 normalize_event_to_point / normalizeWorkflow 同源的通用输入键 */
const T3_DERIVED_SOURCES: Readonly<Record<string, readonly string[]>> = {
  id: ['id'],
  age: ['age'],
  v: ['v', 'velocity'],
  Cd: ['Cd', 'color'],
  P: ['P', 'position'],
  step: ['step'],
  workflow: ['workflow', 'family', 'origin'],
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

function canonicalCompare(a: FieldMapEntry, b: FieldMapEntry): number {
  return (ATTRIBUTE_ORDER.get(a.target)! - ATTRIBUTE_ORDER.get(b.target)!)
    || (a.priority - b.priority)
    || cmp(a.source, b.source)
    || cmp(a.kind ?? '', b.kind ?? '')
}

function knownRoots(workflow: ParticleWorkflow): ReadonlySet<string> {
  const adapter = WORKFLOW_EVENT_ADAPTERS[workflow]
  return new Set([
    ...adapter.kindKeys,
    ...adapter.nameKeys,
    ...adapter.tsKeys,
    ...adapter.weightKeys,
    ...adapter.payloadKeys,
    ...Object.keys(adapter.kindAliases),
    ...new Set(Object.values(T3_DERIVED_SOURCES).flat()),
    'kind', 'name', 'ts', 'weight', 'payload',
  ])
}

/** 适配层键序 + T3 派生键补齐作者未声明的属性来源 */
function candidateEntries(workflow: ParticleWorkflow): FieldMapEntry[] {
  const adapter = WORKFLOW_EVENT_ADAPTERS[workflow]
  const byAdapter: Readonly<Array<[PointAttributeKey, readonly string[]]>> = [
    ['kind', adapter.kindKeys],
    ['name', adapter.nameKeys],
    ['ts', adapter.tsKeys],
    ['weight', adapter.weightKeys],
    ['payload', adapter.payloadKeys],
  ]
  const out: FieldMapEntry[] = []
  for (const [target, sources] of byAdapter) {
    for (const source of sources) {
      out.push({ source, target, kind: null, origin: 'adapter', priority: ORIGIN_PRIORITY.adapter })
    }
  }
  for (const [target, sources] of Object.entries(T3_DERIVED_SOURCES)) {
    for (const source of sources) {
      out.push({ source, target: target as PointAttributeKey, kind: null, origin: 'derived', priority: ORIGIN_PRIORITY.derived })
    }
  }
  return out
}

function compileWorkflow(workflow: ParticleWorkflow, manifest: AuthorManifest): WorkflowFieldMap {
  const roots = knownRoots(workflow)
  const seen = new Set<string>()
  const entries: FieldMapEntry[] = []
  const push = (source: string, target: PointAttributeKey, kind: ParticleEventKind | null, origin: FieldMapOrigin): void => {
    const dedupKey = `${source}\u0000${target}`
    if (seen.has(dedupKey)) return
    seen.add(dedupKey)
    entries.push({ source, target, kind, origin, priority: ORIGIN_PRIORITY[origin] })
  }

  // 作者声明优先，逐条保真
  for (const f of manifest.dataFlow) {
    if (!ATTRIBUTE_SET.has(f.target)) {
      throw new Error(`buildFieldMap: point 属性越权「${f.target}」（工作流 ${workflow}）`)
    }
    const root = f.source.split(/[.[]/)[0] ?? ''
    if (!roots.has(root)) {
      throw new Error(`buildFieldMap: 未知旧字段「${f.source}」（工作流 ${workflow}）`)
    }
    push(f.source, f.target as PointAttributeKey, f.kind, 'author')
  }
  // 适配层与 T3 口径补齐其余属性
  for (const c of candidateEntries(workflow)) push(c.source, c.target, c.kind, c.origin)

  entries.sort(canonicalCompare)

  const byAttribute = {} as Record<PointAttributeKey, FieldMapEntry[]>
  for (const attr of POINT_ATTRIBUTE_KEYS) byAttribute[attr] = []
  for (const e of entries) byAttribute[e.target].push(e)

  const bySourceMap = new Map<string, FieldMapEntry[]>()
  for (const e of entries) {
    const list = bySourceMap.get(e.source)
    if (list) list.push(e)
    else bySourceMap.set(e.source, [e])
  }
  const bySource: Record<string, readonly FieldMapEntry[]> = {}
  for (const key of [...bySourceMap.keys()].sort(cmp)) bySource[key] = bySourceMap.get(key)!

  const missingAttributes = POINT_REQUIRED_ATTRIBUTES.filter((attr) => byAttribute[attr].length === 0)
  if (missingAttributes.length) {
    throw new Error(`buildFieldMap: 缺项——工作流 ${workflow} 缺 point 属性 ${missingAttributes.join(', ')}`)
  }

  const sourceAliases = WORKFLOW_EVENT_ADAPTERS[workflow].kindAliases
  const kindAliases: Record<string, ParticleEventKind> = {}
  for (const key of Object.keys(sourceAliases).sort(cmp)) kindAliases[key] = sourceAliases[key]

  return deepFreeze({
    workflow,
    byAttribute,
    bySource,
    entries,
    missingAttributes,
    kindAliases,
  })
}

/**
 * 把六个工作流的作者极简清单编译为确定性「旧字段 → aziya.geo.v1 point 属性」映射表。
 * 输入必须恰好覆盖六个工作流闭表各一次；任一缺项、重复、越权或非法清单均显式抛错。
 */
export function buildFieldMap(manifests: readonly AuthorManifestInput[]): FieldMap {
  if (!Array.isArray(manifests) || manifests.length === 0) {
    throw new Error('buildFieldMap: 缺项——必须提供六个工作流的作者清单')
  }
  const parsed = new Map<ParticleWorkflow, AuthorManifest>()
  for (const raw of manifests) {
    if (!isPlainObject(raw) || typeof raw.workflow !== 'string' || !WORKFLOW_SET.has(raw.workflow)) {
      throw new Error(`buildFieldMap: 未知工作流「${String(isPlainObject(raw) ? raw.workflow : raw)}」`)
    }
    const workflow = raw.workflow as ParticleWorkflow
    if (parsed.has(workflow)) throw new Error(`buildFieldMap: 工作流重复「${workflow}」`)
    parsed.set(workflow, parseAuthorManifest(raw as unknown as AuthorManifestInput))
  }
  const missing = PARTICLE_WORKFLOWS.filter((wf) => !parsed.has(wf))
  if (missing.length) throw new Error(`buildFieldMap: 缺项——缺工作流 ${missing.join(', ')}`)

  const workflows = {} as Record<ParticleWorkflow, WorkflowFieldMap>
  for (const wf of PARTICLE_WORKFLOWS) workflows[wf] = compileWorkflow(wf, parsed.get(wf)!)

  return deepFreeze({
    schema: 'aziya.geo.v1',
    workflowOrder: PARTICLE_WORKFLOWS,
    attributes: POINT_ATTRIBUTE_KEYS,
    workflows,
  })
}
