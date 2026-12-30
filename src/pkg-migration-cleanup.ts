/**
 * pkg-migration-cleanup.ts —— S16：删包同步清理与回滚路径（纯函数 / 显式入参 / 不真实删盘）。
 *
 * 口径来源（不复制规则）：
 *   · CLAUDE.md §2 R4「删包即净（节点、工作流、私有数据一起消失）」；
 *   · S5 src/pkg-migration-scanner.ts：节点类型、预设工作流、package-data/<id>/ 与 store 键落点；
 *   · S13 src/pkg-migration-engine.ts：迁移产物独立落点 <artifactRoot>/<id>/aziya.geo.v1.json
 *     与回滚策略 remove-migration-artifacts-only（旧包与用户数据不动）；
 *   · src/sys-node-package-bootstrap.ts：物化工作流记账，用户改过的图只补不覆盖、删包时保留。
 *
 * 本模块只做状态迁移计算：不读盘、不写盘、不删盘、不联网、不读时钟、不随机；入参只读，
 * 输出深度冻结；缺项、重复、非法入参与越界路径一律显式判红。dryRun=false 显式判红。
 */
import path from 'node:path'

const ROLLBACK_STRATEGY = 'remove-migration-artifacts-only' as const
const CATEGORIES: readonly PurgeCategory[] = ['packageDir', 'nodes', 'workflows', 'packageData', 'artifacts']
const SLICE_CATEGORY: Readonly<Record<SliceKey, PurgeCategory | readonly PurgeCategory[]>> = {
  packages: 'packageDir',
  nodes: 'nodes',
  workflows: 'workflows',
  packageData: 'packageData',
  artifacts: 'artifacts',
  userData: ['workflows', 'packageData'],
}
const PACKAGE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const TYPE_RE = /^[A-Za-z0-9_.:/-]+$/

export type PurgeCategory = 'packageDir' | 'nodes' | 'workflows' | 'packageData' | 'artifacts'
export type SliceKey = 'packages' | 'nodes' | 'workflows' | 'packageData' | 'artifacts' | 'userData'

/** 状态中的一条归属记录；节点 path 为类型名，其余为绝对路径 */
export interface PurgeEntry {
  readonly id: string
  readonly category: PurgeCategory
  readonly owner: string
  readonly path: string
  /** 仅工作流：用户改过的图按 bootstrap「只补不覆盖」口径保留，不算包残留 */
  readonly userModified?: boolean
}

/** 显式快照：五个清理域 + 永不动的用户数据 */
export interface PurgeState {
  readonly packages: readonly PurgeEntry[]
  readonly nodes: readonly PurgeEntry[]
  readonly workflows: readonly PurgeEntry[]
  readonly packageData: readonly PurgeEntry[]
  readonly artifacts: readonly PurgeEntry[]
  readonly userData: readonly PurgeEntry[]
}

/** 显式根目录；路径隔离由断言保证 */
export interface PurgeRoots {
  readonly packageRoot: string
  readonly workflowsRoot: string
  readonly privateRoot: string
  readonly artifactRoot: string
}

export interface PurgeOptions {
  readonly state: PurgeState
  readonly packageId: string
  readonly roots: PurgeRoots
  /** 默认 true；本票纯函数不真实删盘，显式 false 判红 */
  readonly dryRun?: boolean
}

export interface RollbackOptions {
  readonly state: PurgeState
  readonly packageId: string
  readonly roots: PurgeRoots
  /** 默认 true；显式 false 判红 */
  readonly dryRun?: boolean
}

export interface PurgeAction {
  readonly category: PurgeCategory
  readonly id: string
  readonly path: string
  readonly reason: string
}

export interface PurgeResidue {
  readonly total: number
  readonly byCategory: Readonly<Record<PurgeCategory, number>>
  readonly items: readonly PurgeAction[]
}

export interface PurgeRollback {
  readonly strategy: typeof ROLLBACK_STRATEGY
  readonly legacyPackagesUntouched: true
  readonly userDataUntouched: true
  /** 显式入参快照：purge 可逆的来源，不读盘 */
  readonly beforeState: PurgeState
  readonly artifactPaths: readonly string[]
  readonly steps: readonly string[]
}

export interface PurgeResult {
  readonly dryRun: true
  readonly written: false
  readonly packageId: string
  readonly roots: PurgeRoots
  readonly deletions: readonly PurgeAction[]
  readonly preserved: readonly PurgeAction[]
  readonly nextState: PurgeState
  readonly residue: PurgeResidue
  readonly rollback: PurgeRollback
}

export interface RollbackResult {
  readonly dryRun: true
  readonly written: false
  readonly strategy: typeof ROLLBACK_STRATEGY
  readonly packageId: string
  readonly removedArtifacts: readonly PurgeAction[]
  readonly preservedSlicesUntouched: true
  readonly restored: boolean
  readonly nextState: PurgeState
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

function cloneState(state: PurgeState): PurgeState {
  const cloneSlice = (items: readonly PurgeEntry[]): PurgeEntry[] =>
    items.map((e) => ({
      id: e.id,
      category: e.category,
      owner: e.owner,
      path: e.path,
      ...(e.userModified === undefined ? {} : { userModified: e.userModified }),
    }))
  return {
    packages: cloneSlice(state.packages),
    nodes: cloneSlice(state.nodes),
    workflows: cloneSlice(state.workflows),
    packageData: cloneSlice(state.packageData),
    artifacts: cloneSlice(state.artifacts),
    userData: cloneSlice(state.userData),
  }
}

function isUnder(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function isUnderOrEqual(root: string, target: string): boolean {
  return path.resolve(root) === path.resolve(target) || isUnder(root, target)
}

function assertDryRun(dryRun: boolean | undefined, fn: string): void {
  if (dryRun === false) throw new Error(`${fn}: 本票为纯函数，不真实删盘；dryRun=false 显式判红`)
}

function assertPackageId(packageId: string, fn: string): void {
  if (typeof packageId !== 'string' || !PACKAGE_ID_RE.test(packageId)) {
    throw new Error(`${fn}: packageId 必须是安全单段目录名（字母/数字起首，禁路径分隔符与 . / _ 起首）`)
  }
}

function assertRoots(roots: PurgeRoots, fn: string): PurgeRoots {
  if (!isPlainObject(roots)) throw new Error(`${fn}: roots 必须是显式对象`)
  const keys = ['packageRoot', 'workflowsRoot', 'privateRoot', 'artifactRoot'] as const
  const out = {} as Record<(typeof keys)[number], string>
  for (const key of keys) {
    const v = roots[key]
    if (typeof v !== 'string' || !v.trim() || !path.isAbsolute(v)) {
      throw new Error(`${fn}: roots.${key} 必须是绝对目录路径`)
    }
    out[key] = path.resolve(v)
  }
  const { packageRoot, workflowsRoot, privateRoot, artifactRoot } = out
  if (artifactRoot === packageRoot || isUnder(packageRoot, artifactRoot) || isUnder(artifactRoot, packageRoot)) {
    throw new Error(`${fn}: 迁移产物根目录与旧包目录不得重合或嵌套（路径隔离）`)
  }
  for (const userRoot of [workflowsRoot, privateRoot]) {
    if (isUnder(packageRoot, userRoot) || isUnder(artifactRoot, userRoot)) {
      throw new Error(`${fn}: 用户数据根目录不得落在旧包或迁移产物目录内（路径隔离）`)
    }
    if (isUnder(userRoot, artifactRoot)) {
      throw new Error(`${fn}: 迁移产物根目录不得落在用户数据根目录内（路径隔离）`)
    }
  }
  return out as unknown as PurgeRoots
}

function assertState(state: PurgeState, fn: string): void {
  if (!isPlainObject(state)) throw new Error(`${fn}: state 必须是显式快照对象`)
  for (const key of Object.keys(SLICE_CATEGORY) as SliceKey[]) {
    if (!Array.isArray(state[key])) throw new Error(`${fn}: state.${key} 必须是数组`)
  }
  for (const key of Object.keys(SLICE_CATEGORY) as SliceKey[]) {
    const seen = new Set<string>()
    const allowed = SLICE_CATEGORY[key]
    for (const e of state[key]) {
      if (!isPlainObject(e) || typeof e.id !== 'string' || !e.id
        || typeof e.owner !== 'string' || !e.owner
        || typeof e.path !== 'string' || !e.path
        || typeof e.category !== 'string'
        || !CATEGORIES.includes(e.category as PurgeCategory)
        || (e.userModified !== undefined && typeof e.userModified !== 'boolean')) {
        throw new Error(`${fn}: state.${key} 条目必须含非空 id / owner / path 与合法 category`)
      }
      const okCategory = Array.isArray(allowed) ? allowed.includes(e.category as PurgeCategory) : allowed === e.category
      if (!okCategory) throw new Error(`${fn}: state.${key} 条目的 category「${e.category}」与所在栏不符`)
      if (seen.has(e.id)) throw new Error(`${fn}: state.${key} 出现重复 id「${e.id}」`)
      seen.add(e.id)
    }
  }
}

/** 校验路径归属边界：目标包只允许在各自根下被清理，杜绝越界删除 */
function assertEntryPaths(state: PurgeState, packageId: string, roots: PurgeRoots, fn: string): void {
  const check = (slice: SliceKey, e: PurgeEntry): void => {
    const isAbs = path.isAbsolute(e.path)
    if (slice === 'nodes') {
      if (isAbs || !TYPE_RE.test(e.path) || e.id !== `${e.owner}:${e.path}`) {
        throw new Error(`${fn}: state.nodes 条目「${e.id}」不是合法类型键（${e.owner}:<type>）`)
      }
      return
    }
    if (!isAbs) throw new Error(`${fn}: state.${slice} 条目「${e.id}」的 path 必须是绝对路径`)
    const p = path.resolve(e.path)
    if (e.id !== e.path) throw new Error(`${fn}: state.${slice} 条目 id 必须等于 path`)
    if (slice === 'packages') {
      if (p !== path.resolve(roots.packageRoot, e.owner)) {
        throw new Error(`${fn}: state.packages 条目「${e.id}」不在旧包根对应目录内（越界）`)
      }
    } else if (slice === 'workflows') {
      if (!isUnder(roots.workflowsRoot, p)) {
        throw new Error(`${fn}: 工作流「${e.id}」不在工作流根内（越界）`)
      }
    } else if (slice === 'packageData') {
      if (!isUnder(roots.privateRoot, p)) {
        throw new Error(`${fn}: 私有数据「${e.id}」不在隐私根内（越界）`)
      }
      if (e.owner === packageId && !isUnderOrEqual(path.join(roots.privateRoot, 'package-data', packageId), p)) {
        throw new Error(`${fn}: 目标包私有数据「${e.id}」越出 package-data/${packageId}/（越界）`)
      }
    } else if (slice === 'artifacts') {
      if (!isUnder(roots.artifactRoot, p)) {
        throw new Error(`${fn}: 迁移产物「${e.id}」不在产物根内（越界）`)
      }
      if (e.owner === packageId && !isUnderOrEqual(path.join(roots.artifactRoot, packageId), p)) {
        throw new Error(`${fn}: 目标包迁移产物「${e.id}」越出产物子目录（越界）`)
      }
    } else if (slice === 'userData') {
      if (e.owner === packageId) throw new Error(`${fn}: userData「${e.id}」不得标记为目标包归属`)
      if ((e.category === 'workflows' && !isUnder(roots.workflowsRoot, p))
        || (e.category === 'packageData' && !isUnder(roots.privateRoot, p))) {
        throw new Error(`${fn}: userData「${e.id}」不在用户数据根内（越界）`)
      }
    }
  }
  for (const key of Object.keys(SLICE_CATEGORY) as SliceKey[]) {
    for (const e of state[key]) check(key, e)
  }
}

function validate(fn: string, options: { state: PurgeState; packageId: string; roots: PurgeRoots; dryRun?: boolean }): PurgeRoots {
  assertDryRun(options.dryRun, fn)
  assertPackageId(options.packageId, fn)
  const roots = assertRoots(options.roots, fn)
  assertState(options.state, fn)
  assertEntryPaths(options.state, options.packageId, roots, fn)
  return roots
}

const isTarget =
  (packageId: string) =>
  (e: PurgeEntry): boolean => e.owner === packageId && e.userModified !== true

const deletionReason = (category: PurgeCategory): string => {
  switch (category) {
    case 'packageDir': return 'R4 删包即净：移除包目录'
    case 'nodes': return 'R4 节点类型由包清单声明，随包一起消失'
    case 'workflows': return 'R4 壳种下且未被用户改动的预设工作流，随包清理'
    case 'packageData': return 'R4 私有数据 package-data/<id>/ 随包清理'
    case 'artifacts': return 'S13 迁移产物独立落点，随包清理'
  }
}

const preservedReason = (e: PurgeEntry, inUserData: boolean): string => {
  if (e.userModified === true) return '用户改过的图按 bootstrap「只补不覆盖」口径保留，不算包残留'
  if (inUserData || e.owner === 'user') return '用户数据，清理与回滚均不动'
  return '非目标包归属，保留'
}

const toAction = (e: PurgeEntry, reason: string): PurgeAction => ({
  category: e.category, id: e.id, path: e.path, reason,
})

const emptyByCategory = (): Record<PurgeCategory, number> => ({
  packageDir: 0, nodes: 0, workflows: 0, packageData: 0, artifacts: 0,
})

function collectResidue(state: PurgeState, packageId: string): PurgeResidue {
  const byCategory = emptyByCategory()
  const items: PurgeAction[] = []
  for (const key of CATEGORIES) {
    const slice = key === 'packageDir' ? state.packages : state[key]
    for (const e of slice) {
      if (!isTarget(packageId)(e)) continue
      byCategory[key] += 1
      items.push(toAction(e, '残留：仍归属目标包且受清理范围约束'))
    }
  }
  // 显式核对边界：目标包残留不得躲在 userData 之外或根外
  for (const e of state.userData) {
    if (e.owner === packageId) throw new Error('computePurgeResidue: userData 不得归属目标包')
  }
  return { total: items.length, byCategory, items }
}

/** 独立复算目标包残留（用于验收 residue=0 的双闸断言） */
export function computePurgeResidue(state: PurgeState, packageId: string, roots: PurgeRoots): PurgeResidue {
  validate('computePurgeResidue', { state, packageId, roots })
  return deepFreeze(collectResidue(state, packageId))
}

/**
 * 删包同步清理：计算删包后应移除的五类对象与残留，并给出只删迁移产物的回滚路径。
 * 纯状态迁移，不执行任何真实删除；用户改过的图与用户数据不在清理范围内。
 */
export function purgeMigratedPackage(options: PurgeOptions): PurgeResult {
  const fn = 'purgeMigratedPackage'
  const roots = validate(fn, options)
  const { state, packageId } = options
  const target = isTarget(packageId)
  const owned = CATEGORIES.flatMap((category): PurgeEntry[] => {
    const slice = category === 'packageDir' ? state.packages : state[category]
    return slice.filter(target)
  })
  if (owned.length === 0) {
    throw new Error(`${fn}: 目标包「${packageId}」在状态中不存在，无可清理项`)
  }
  const ownedIds = new Set(owned.map((e) => e.id))
  const nextState: PurgeState = {
    packages: state.packages.filter((e) => !ownedIds.has(e.id)),
    nodes: state.nodes.filter((e) => !ownedIds.has(e.id)),
    workflows: state.workflows.filter((e) => !ownedIds.has(e.id)),
    packageData: state.packageData.filter((e) => !ownedIds.has(e.id)),
    artifacts: state.artifacts.filter((e) => !ownedIds.has(e.id)),
    userData: [...state.userData],
  }
  const deletions: PurgeAction[] = owned.map((e) => toAction(e, deletionReason(e.category)))
  const preserved: PurgeAction[] = (Object.keys(SLICE_CATEGORY) as SliceKey[])
    .flatMap((key) => state[key].map((e) => toAction(e, preservedReason(e, key === 'userData'))))

  const residue = collectResidue(nextState, packageId)
  if (residue.total !== 0) {
    throw new Error(`${fn}: 内部不变量失败——清理后仍有 ${residue.total} 项残留`)
  }

  return deepFreeze({
    dryRun: true,
    written: false,
    packageId,
    roots,
    deletions,
    preserved,
    nextState: cloneState(nextState),
    residue,
    rollback: {
      strategy: ROLLBACK_STRATEGY,
      legacyPackagesUntouched: true,
      userDataUntouched: true,
      beforeState: cloneState(state),
      artifactPaths: deletions.filter((d) => d.category === 'artifacts').map((d) => d.path),
      steps: [
        '迁移回滚路径只删 <artifactRoot>/<id>/ 下的迁移产物，不动原包与用户数据',
        '原包目录、节点类型、预设工作流与 package-data/<id>/ 保持逐项不变',
        '若需撤销删包清理，可由 beforeState 显式快照原样复原（见 restorePurgedPackage）',
      ],
    },
  }) as PurgeResult
}

/** 回滚路径（与 S13 同策略）：只删目标包的迁移产物，不动原包与用户数据，可复原迁移前基线 */
export function rollbackMigrationArtifacts(options: RollbackOptions): RollbackResult {
  const fn = 'rollbackMigrationArtifacts'
  const roots = validate(fn, options)
  const { state, packageId } = options
  const removed = state.artifacts.filter(isTarget(packageId))
  if (removed.length === 0) {
    throw new Error(`${fn}: 目标包「${packageId}」无迁移产物可回滚（缺项判红）`)
  }
  const removedIds = new Set(removed.map((e) => e.id))
  const artifacts = state.artifacts.filter((e) => !removedIds.has(e.id))
  const nextState = cloneState({ ...state, artifacts })
  const nonArtifactUnchanged = (Object.keys(SLICE_CATEGORY) as SliceKey[])
    .filter((key) => key !== 'artifacts')
    .every((key) => JSON.stringify(state[key]) === JSON.stringify(nextState[key]))
  if (!nonArtifactUnchanged) {
    throw new Error(`${fn}: 内部不变量失败——回滚不得触碰非产物栏`)
  }
  const restored = nonArtifactUnchanged && nextState.artifacts.every((e) => e.owner !== packageId)
  return deepFreeze({
    dryRun: true,
    written: false,
    strategy: ROLLBACK_STRATEGY,
    packageId,
    removedArtifacts: removed.map((e) => toAction(e, '只删迁移产物，原包与用户数据不动')),
    preservedSlicesUntouched: true,
    restored,
    nextState,
  }) as RollbackResult
}

/** 从 purge 返回的显式 beforeState 快照复原（纯函数，不读盘） */
export function restorePurgedPackage(result: PurgeResult): PurgeState {
  if (!isPlainObject(result) || result.dryRun !== true || result.residue?.total !== 0
    || !isPlainObject(result.rollback) || !isPlainObject(result.rollback.beforeState)) {
    throw new Error('restorePurgedPackage: 入参必须是 residue=0 的 purgeMigratedPackage 结果')
  }
  return result.rollback.beforeState
}
