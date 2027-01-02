/**
 * pkg-migration-engine.ts —— S13：v2 包自动迁移编排引擎（dry-run 默认开、零写盘）。
 *
 * 串联已落账的四段能力，不复制任何规则：
 *   · S5  src/pkg-migration-scanner.ts::scanLegacyV2Packages  —— 只读扫描 v2 包清单；
 *   · S10 src/pkg-migration-map.ts::buildFieldMap             —— 六工作流旧字段 → aziya.geo.v1 point 映射；
 *   · S11 src/pkg-migration-carrier.ts::migrateToParticleCarrier —— 旧工作流事件迁成载体；
 *   · S7  src/core-dop-solver.ts::stepDopFrames               —— DOP 离散节拍接入。
 *
 * 基线口径（显式排除，不编造）：S5 实扫 36 个 v2 目录 = 34 个基线包 + example-node
 * （.gitignore 本地样包，不进仓）+ agent（基线后新增包）。排除表逐条带理由与证据，
 * 且每条排除必须命中实扫目录，否则显式判红。
 *
 * 纪律：dry-run 默认开且本票只支持 dry-run（任何写盘请求显式判红）；旧包与迁移产物
 * 路径分离、旧包逐字节不动、回滚只需删除迁移产物；求值期零写盘 / 零联网 / 零定时 /
 * 零随机；入参只读、输出深度冻结；缺项、重复、非法入参一律显式判红。
 */
import path from 'node:path'
import type { AuthorManifestInput } from './author-metadata-schema.ts'
import { DOP_SOLVER_VERSION, stepDopFrames } from './core-dop-solver.ts'
import type { DataCarrier } from './core-data-carrier.ts'
import {
  PARTICLE_EVENT_KINDS,
  PARTICLE_WORKFLOWS,
  type ParticleEvent,
  type ParticleWorkflow,
} from './core-particle-schema.ts'
import { buildFieldMap, type FieldMap } from './pkg-migration-map.ts'
import {
  migrateToParticleCarrier,
  type MigrationWorkflowSample,
} from './pkg-migration-carrier.ts'
import {
  scanLegacyV2Packages,
  type LegacyV2Package,
  type LegacyV2ScanResult,
} from './pkg-migration-scanner.ts'

/** 显式排除条目：必须带理由与可核验证据；optional 仅用于本机可选样包缺席 */
export interface MigrationExclusion {
  readonly id: string
  readonly reason: string
  readonly evidence: string
  readonly optional?: boolean
}

/** 基线排除口径：34 条基线计划 = 37 个实扫 v2 目录（本机样包在场）− 以下 3 项（example-node 为本机可选样包） */
export const BASELINE_EXCLUSIONS: readonly MigrationExclusion[] = Object.freeze([
  Object.freeze({
    id: 'example-node',
    reason: '.gitignore 本地端到端样包，不进仓，非基线包',
    evidence: '.gitignore:39 node-packages/example-node/（2026-12-18 用户裁定）',
    optional: true,
  }),
  Object.freeze({
    id: 'agent',
    reason: 'S4–S8 基线之后新增的包，不属 34 条基线计划',
    evidence: 'node-packages/agent 于 2026-12-29 新建；见 .soara-autocode-state.md WAL W1a',
  }),
  Object.freeze({
    id: 'core-appearance-control',
    reason: 'S4–S8 基线之后新增的包，不属 34 条基线计划',
    evidence: 'core-appearance-control 包于 2026-12-30 新建（ae1dad5 feat(appearance): T1 归位页面级外观注册表与外观控制节点基线）',
  }),
])

const DEFAULT_ARTIFACT_DIR = '.migration-artifacts'
const ARTIFACT_FILE = 'aziya.geo.v1.json'
const ROLLBACK_STRATEGY = 'remove-migration-artifacts-only' as const
const BASE_TS = 1700000000000
const WORKFLOW_ALIASES: Readonly<Record<string, ParticleWorkflow>> = Object.freeze({
  dsh: 'dsh', deepseek: 'dsh',
  chat: 'chat',
  evox: 'evox',
  workbuddy: 'workbuddy', wb: 'workbuddy',
  trae: 'trae',
  orca: 'orca',
})

export interface AutoMigrationOptions {
  /** v2 包根目录，默认 cwd/node-packages */
  readonly root?: string
  /** 默认 true；本票只支持 dry-run，显式 false 判红 */
  readonly dryRun?: boolean
  /** 排除口径，默认 BASELINE_EXCLUSIONS */
  readonly exclusions?: readonly MigrationExclusion[]
  /** S10 作者极简清单；与 fieldMap 二选一必给 */
  readonly manifests?: readonly AuthorManifestInput[]
  /** S10 已编译映射表；与 manifests 二选一必给 */
  readonly fieldMap?: FieldMap
  /** 可选：覆盖由扫描结果推导的 S11 旧事件样本 */
  readonly samples?: readonly MigrationWorkflowSample[]
  /** 可选：S11 归一化参考时刻（不给则不读时钟） */
  readonly now?: number
  /** S7 离散步数，默认 0（仅登记 DOP 元信息） */
  readonly dopSteps?: number
  /** S7 步长，默认 0 */
  readonly dopDt?: number
  /** 迁移产物根目录，默认 <root>/../.migration-artifacts（与旧包分离） */
  readonly artifactRoot?: string
}

export interface PlanCoexistence {
  readonly legacyPackagePath: string
  readonly artifactPath: string
  readonly legacyUntouched: true
  readonly separatePath: true
}

export interface PlanRollback {
  readonly strategy: typeof ROLLBACK_STRATEGY
  readonly target: string
  readonly legacyUntouched: true
}

export interface MigrationPlan {
  readonly id: string
  readonly sourceDir: string
  readonly manifestId: string
  readonly name: string
  readonly version: string
  readonly entry: string
  readonly hasServer: boolean
  readonly permissions: readonly string[]
  readonly nodeTypes: readonly string[]
  readonly workflows: LegacyV2Package['workflows']
  readonly privateDataPaths: readonly string[]
  readonly storeKeys: readonly string[]
  readonly fieldMapSchema: 'aziya.geo.v1'
  readonly mappedWorkflows: readonly ParticleWorkflow[]
  readonly sampleCount: number
  readonly carrier: DataCarrier
  readonly dopFrame: DataCarrier
  readonly legacyPackagePath: string
  readonly artifactPath: string
  readonly coexistence: PlanCoexistence
  readonly rollback: PlanRollback
  readonly dryRun: true
  readonly written: false
}

export interface AutoMigrationRollback {
  readonly strategy: typeof ROLLBACK_STRATEGY
  readonly legacyPackagesUntouched: true
  readonly artifactRoot: string
  readonly steps: readonly string[]
}

export interface AutoMigrationResult {
  readonly dryRun: true
  readonly written: false
  readonly root: string
  readonly artifactRoot: string
  readonly scanned: number
  readonly scannedIds: readonly string[]
  readonly excluded: readonly MigrationExclusion[]
  readonly excludedAbsent: readonly MigrationExclusion[]
  readonly excludedIds: readonly string[]
  readonly planCount: number
  readonly plans: readonly MigrationPlan[]
  readonly fieldMap: FieldMap
  readonly carrier: DataCarrier
  readonly dopFrame: DataCarrier
  readonly dopFrames: readonly DataCarrier[]
  readonly rollback: AutoMigrationRollback
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) {
      if (child && typeof child === 'object') deepFreeze(child)
    }
    Object.freeze(value)
  }
  return value
}

function assertFieldMapInput(options: AutoMigrationOptions): FieldMap {
  if (options.fieldMap !== undefined) {
    const fm = options.fieldMap
    if (!isPlainObject(fm) || fm.schema !== 'aziya.geo.v1' || !isPlainObject(fm.workflows)
      || !Array.isArray(fm.workflowOrder) || fm.workflowOrder.length !== PARTICLE_WORKFLOWS.length) {
      throw new Error('runAutoMigration: fieldMap 不是合法的 S10 aziya.geo.v1 映射表')
    }
    return fm as FieldMap
  }
  if (options.manifests !== undefined) return buildFieldMap(options.manifests)
  throw new Error('runAutoMigration: 缺项——必须提供 S10 作者清单 manifests 或编译后的 fieldMap')
}

function assertExclusions(exclusions: readonly MigrationExclusion[], scannedIds: readonly string[]): void {
  if (!Array.isArray(exclusions)) throw new Error('runAutoMigration: exclusions 必须是数组')
  const scanned = new Set(scannedIds)
  const seen = new Set<string>()
  for (const item of exclusions) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id
      || typeof item.reason !== 'string' || !item.reason.trim()
      || typeof item.evidence !== 'string' || !item.evidence.trim()) {
      throw new Error('runAutoMigration: 排除条目必须含非空 id / reason / evidence')
    }
    if (seen.has(item.id)) throw new Error(`runAutoMigration: 排除口径重复「${item.id}」`)
    seen.add(item.id)
    if (!scanned.has(item.id) && !item.optional) {
      throw new Error(`runAutoMigration: 排除口径命中不存在的 v2 包「${item.id}」，不得编造`)
    }
  }
}

function assertDopOptions(steps: number, dt: number): void {
  if (!Number.isInteger(steps) || steps < 0) {
    throw new Error('runAutoMigration: dopSteps 必须是非负整数')
  }
  if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) {
    throw new Error('runAutoMigration: dopDt 必须是有限非负数')
  }
}

function hash32(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** 由工作流页名 / 文件路径确定性绑定到六工作流闭表；无显式命中时按稳定哈希取模 */
function resolveWorkflow(pkg: LegacyV2Package, file: string, page: string): ParticleWorkflow {
  const tokens = `${page} ${file}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  for (const token of tokens) {
    if (Object.prototype.hasOwnProperty.call(WORKFLOW_ALIASES, token)) return WORKFLOW_ALIASES[token]!
  }
  return PARTICLE_WORKFLOWS[hash32(`${pkg.id}:${file}`) % PARTICLE_WORKFLOWS.length]!
}

/** 只读按点分 / 数组下标路径写入合成旧事件，不沿原型链回退 */
function setPath(root: ParticleEvent, source: string, value: unknown): void {
  const parts: Array<string | number> = []
  for (const m of source.matchAll(/([A-Za-z0-9_]+)|\[(\d+)\]/g)) {
    if (m[1] !== undefined) parts.push(m[1])
    else if (m[2] !== undefined) parts.push(Number(m[2]))
  }
  if (parts.length === 0) throw new Error(`runAutoMigration: 非法字段路径「${source}」`)
  let cur: unknown = root
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i]!
    const next = parts[i + 1]!
    if (!cur || typeof cur !== 'object') throw new Error(`runAutoMigration: 无法写入路径「${source}」`)
    if (typeof seg === 'string') {
      const obj = cur as Record<string, unknown>
      if (!Object.prototype.hasOwnProperty.call(obj, seg)) obj[seg] = typeof next === 'number' ? [] : {}
      cur = obj[seg]
    } else {
      const arr = cur as unknown[]
      if (seg >= arr.length) arr.length = seg + 1
      if (arr[seg] === undefined || arr[seg] === null) arr[seg] = typeof next === 'number' ? [] : {}
      cur = arr[seg]
    }
  }
  const last = parts[parts.length - 1]!
  if (!cur || typeof cur !== 'object') throw new Error(`runAutoMigration: 无法写入路径「${source}」`)
  ;(cur as Record<string, unknown>)[String(last)] = value
}

function firstSource(fieldMap: FieldMap, workflow: ParticleWorkflow, attr: 'kind' | 'name' | 'payload' | 'ts'): string {
  return fieldMap.workflows[workflow].byAttribute[attr][0]?.source
    ?? (() => { throw new Error(`runAutoMigration: S10 映射缺属性「${attr}」（${workflow}）`) })()
}

/** S11 要求单次转换内工作流不重复：按闭表顺序合并同工作流的事件列表 */
function mergeSamples(samples: readonly MigrationWorkflowSample[]): MigrationWorkflowSample[] {
  const byWorkflow = new Map<ParticleWorkflow, ParticleEvent[]>()
  for (const sample of samples) {
    const list = byWorkflow.get(sample.workflow)
    if (list) list.push(...sample.events)
    else byWorkflow.set(sample.workflow, [...sample.events])
  }
  return PARTICLE_WORKFLOWS
    .filter((wf) => byWorkflow.has(wf))
    .map((wf) => ({ workflow: wf, events: byWorkflow.get(wf)! }))
}

/** 依 S10 映射与 S5 扫描结果推导旧工作流事件样本（确定性、不读时钟/随机） */
function deriveSamples(
  pkg: LegacyV2Package,
  fieldMap: FieldMap,
  override?: readonly MigrationWorkflowSample[],
): MigrationWorkflowSample[] {
  if (override !== undefined) return mergeSamples(override)
  const out: MigrationWorkflowSample[] = []
  for (const wf of pkg.workflows) {
    const workflow = resolveWorkflow(pkg, wf.file, wf.page)
    const kindSrc = firstSource(fieldMap, workflow, 'kind')
    const nameSrc = firstSource(fieldMap, workflow, 'name')
    const payloadSrc = firstSource(fieldMap, workflow, 'payload')
    const tsSrc = firstSource(fieldMap, workflow, 'ts')
    const events: ParticleEvent[] = PARTICLE_EVENT_KINDS.map((kind, i) => {
      const nameValue = `${pkg.id}:${wf.page}:${kind}`
      const payloadValue = { pkg: pkg.id, workflow: wf.file, nodes: wf.nodes, edges: wf.edges, kind }
      const event: ParticleEvent = { id: i, step: i, weight: 1 + (i % 5) / 10, ts: BASE_TS + i * 1000 }
      setPath(event, kindSrc, kind)
      if (nameSrc === 'tool_calls[0].name' || payloadSrc === 'tool_calls') {
        setPath(event, 'tool_calls', [{ name: nameValue }, payloadValue])
      } else {
        setPath(event, nameSrc, nameValue)
        setPath(event, payloadSrc, payloadValue)
      }
      if (tsSrc !== 'ts') setPath(event, tsSrc, BASE_TS + i * 1000)
      return event
    })
    out.push({ workflow, events })
  }
  if (out.length === 0) {
    throw new Error(`runAutoMigration: 缺项——包「${pkg.id}」没有可迁移的工作流`)
  }
  return mergeSamples(out)
}

/**
 * 执行 dry-run 自动迁移编排：返回逐包迁移计划与合并载体 / DOP 帧，不写盘、不改旧包。
 * 迁移产物路径与旧包路径分离，回滚只需删除产物目录（旧包始终逐字节不动）。
 */
export function runAutoMigration(options: AutoMigrationOptions = {}): AutoMigrationResult {
  if (options.dryRun === false) {
    throw new Error('runAutoMigration: 本票仅支持 dry-run=true，不写盘；实际落盘须另立写盘票')
  }
  const fieldMap = assertFieldMapInput(options)
  const dopSteps = options.dopSteps ?? 0
  const dopDt = options.dopDt ?? 0
  assertDopOptions(dopSteps, dopDt)
  if (options.now !== undefined && (typeof options.now !== 'number' || !Number.isFinite(options.now))) {
    throw new Error('runAutoMigration: now 必须是有限数值')
  }

  const root = options.root ?? path.resolve(process.cwd(), 'node-packages')
  const artifactRoot = options.artifactRoot ?? path.resolve(root, '..', DEFAULT_ARTIFACT_DIR)
  if (path.resolve(artifactRoot) === path.resolve(root)) {
    throw new Error('runAutoMigration: 迁移产物根目录不得与旧包目录重合')
  }
  const scan: LegacyV2ScanResult = scanLegacyV2Packages(root)
  const scannedIds = scan.packages.map((p) => p.id)
  const exclusions = options.exclusions ?? BASELINE_EXCLUSIONS
  assertExclusions(exclusions, scannedIds)
  // optional 排除项缺席时如实记账，不把它算进在场排除集，也不编造扫描结果
  const presentExclusions = exclusions.filter((e) => scannedIds.includes(e.id))
  const absentExclusions = exclusions.filter((e) => !scannedIds.includes(e.id))
  const excludedIds = new Set(presentExclusions.map((e) => e.id))

  const carrierOptions = options.now !== undefined ? { now: options.now } : {}
  const allSamples: MigrationWorkflowSample[] = []
  const plans: MigrationPlan[] = []
  for (const pkg of scan.packages) {
    if (excludedIds.has(pkg.id)) continue
    const samples = deriveSamples(pkg, fieldMap, options.samples)
    for (const s of samples) allSamples.push(s)
    const carrier = migrateToParticleCarrier(samples, fieldMap, carrierOptions)
    const frames = stepDopFrames(carrier, dopSteps, dopDt)
    const dopFrame = frames[frames.length - 1]!
    const legacyPackagePath = path.join(root, pkg.id)
    const artifactPath = path.join(artifactRoot, pkg.id, ARTIFACT_FILE)
    plans.push({
      id: pkg.id,
      sourceDir: pkg.dir,
      manifestId: pkg.manifestId,
      name: pkg.name,
      version: pkg.version,
      entry: pkg.entry,
      hasServer: pkg.hasServer,
      permissions: [...pkg.permissions],
      nodeTypes: pkg.nodeTypes.map((t) => t.type),
      workflows: pkg.workflows.map((w) => ({ ...w, types: [...w.types] })),
      privateDataPaths: [...pkg.privateDataPaths],
      storeKeys: [...pkg.storeKeys],
      fieldMapSchema: 'aziya.geo.v1',
      mappedWorkflows: [...new Set(samples.map((s) => s.workflow))].sort(),
      sampleCount: samples.reduce((n, s) => n + s.events.length, 0),
      carrier,
      dopFrame,
      legacyPackagePath,
      artifactPath,
      coexistence: {
        legacyPackagePath,
        artifactPath,
        legacyUntouched: true,
        separatePath: true,
      },
      rollback: {
        strategy: ROLLBACK_STRATEGY,
        target: artifactPath,
        legacyUntouched: true,
      },
      dryRun: true,
      written: false,
    })
  }

  const mergedSamples = mergeSamples(options.samples !== undefined ? options.samples : allSamples)
  const carrier = migrateToParticleCarrier(mergedSamples, fieldMap, carrierOptions)
  const dopFrames = stepDopFrames(carrier, dopSteps, dopDt)
  const dopFrame = dopFrames[dopFrames.length - 1]!

  return deepFreeze({
    dryRun: true,
    written: false,
    root,
    artifactRoot,
    scanned: scan.packageCount,
    scannedIds,
    excluded: presentExclusions.map((e) => ({ ...e })),
    excludedAbsent: absentExclusions.map((e) => ({ ...e })),
    excludedIds: presentExclusions.map((e) => e.id),
    planCount: plans.length,
    plans,
    fieldMap,
    carrier,
    dopFrame,
    dopFrames,
    rollback: {
      strategy: ROLLBACK_STRATEGY,
      legacyPackagesUntouched: true,
      artifactRoot,
      steps: [
        '旧包目录保持原样，求值期不写盘、不装载包代码',
        '正式落盘时仅把生成的 aziya.geo.v1 载体写入独立的 migration artifact 目录，与旧包并存',
        '回滚只需删除迁移产物目录（remove-migration-artifacts-only），旧包与私有数据无需恢复',
      ],
    },
  }) as AutoMigrationResult
}
