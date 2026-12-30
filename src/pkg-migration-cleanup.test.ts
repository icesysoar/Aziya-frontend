/**
 * pkg-migration-cleanup.test.ts —— S16 单票：删包同步清理与回滚路径守门。
 *
 * ① R4「删包即净」：删包时同步清除节点、预设工作流、package-data 与 S13 迁移产物，
 *    残留 0 项（residue=0 由独立 computePurgeResidue 再核一次）；用户改过的图与邻包数据不动；
 * ② 回滚路径：remove-migration-artifacts-only —— 只删迁移产物、不动原包与用户数据，
 *    可复原到迁移前基线；purge 本身亦可由显式 beforeState 快照复原；
 * ③ 显式入参 / 纯函数：拒绝 dryRun=false 与越界、非法、缺项入参；不真实删盘；
 * ④ 与 S5 扫描口径、S13 产物落点对齐；求值期零写盘 / 零联网 / 零定时 / 零随机。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanLegacyV2Packages } from './pkg-migration-scanner.ts'
import {
  computePurgeResidue,
  purgeMigratedPackage,
  restorePurgedPackage,
  rollbackMigrationArtifacts,
  type PurgeCategory,
  type PurgeEntry,
  type PurgeRoots,
  type PurgeState,
} from './pkg-migration-cleanup.ts'

const PACKAGE_ROOT = path.resolve(process.cwd(), 'node-packages')
const CATEGORIES: readonly PurgeCategory[] = ['packageDir', 'nodes', 'workflows', 'packageData', 'artifacts']
const tempDirs: string[] = []
afterEach(() => { for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const entry = (
  category: PurgeCategory,
  owner: string,
  fullPath: string,
  extra: { id?: string; userModified?: boolean } = {},
): PurgeEntry => ({
  id: extra.id ?? fullPath,
  category,
  owner,
  path: fullPath,
  ...(extra.userModified === undefined ? {} : { userModified: extra.userModified }),
})

function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      const rel = path.relative(root, full).split(path.sep).join('/')
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) {
        const buf = readFileSync(full)
        out[rel] = `${buf.length}:${buf.toString('base64').slice(0, 64)}`
      }
    }
  }
  walk(root)
  return out
}

interface Fixture {
  roots: PurgeRoots
  /** 迁移前基线（无 alpha 产物） */
  baseline: PurgeState
  /** 迁移后状态（含 alpha 产物） */
  migrated: PurgeState
  /** 删包后的期望状态（alpha 五类全清，用户改过的图与邻包不动） */
  purged: PurgeState
}

/** 用 S5 实扫合成夹具推导节点/工作流/私有数据路径，再加 S13 产物与用户数据 */
function fixture(): Fixture {
  const base = mkdtempSync(path.join(tmpdir(), 'pkg-cleanup-'))
  tempDirs.push(base)
  const roots: PurgeRoots = {
    packageRoot: path.join(base, 'node-packages'),
    workflowsRoot: path.join(base, 'data', 'workflows'),
    privateRoot: path.join(base, 'data', 'private'),
    artifactRoot: path.join(base, '.migration-artifacts'),
  }
  for (const id of ['alpha', 'beta']) {
    const pkg = path.join(roots.packageRoot, id)
    mkdirSync(path.join(pkg, 'workflows'), { recursive: true })
    writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({
      specVersion: 2, id, name: id, version: '1.0.0',
      types: [`${id}.node`], workflows: [`workflows/${id}-main.json`], permissions: [],
    }))
    writeFileSync(path.join(pkg, 'index.mjs'), `export const read = (ctx) => context.store.read('theme')\n`)
    writeFileSync(path.join(pkg, 'workflows', `${id}-main.json`), JSON.stringify({
      page: `${id}-main`, nodes: [{ id: 'n1', type: `${id}.node` }], edges: [],
    }))
  }
  const scanned = scanLegacyV2Packages(roots.packageRoot)
  expect(scanned.packages.map((p) => p.id)).toEqual(['alpha', 'beta'])

  const packages: PurgeEntry[] = []
  const nodes: PurgeEntry[] = []
  const workflows: PurgeEntry[] = []
  const packageData: PurgeEntry[] = []
  const artifacts: PurgeEntry[] = []
  for (const pkg of scanned.packages) {
    const dir = path.join(roots.packageRoot, pkg.id)
    packages.push(entry('packageDir', pkg.id, dir))
    for (const t of pkg.nodeTypes) {
      nodes.push(entry('nodes', pkg.id, t.type, { id: `${pkg.id}:${t.type}` }))
    }
    for (const wf of pkg.workflows) {
      workflows.push(entry('workflows', pkg.id, path.join(roots.workflowsRoot, `${wf.page}.json`)))
    }
    for (const rel of pkg.privateDataPaths) {
      packageData.push(entry('packageData', pkg.id, path.join(roots.privateRoot, ...rel.split('/'))))
    }
    artifacts.push(entry('artifacts', pkg.id, path.join(roots.artifactRoot, pkg.id, 'aziya.geo.v1.json')))
  }
  // 用户改过的图：归属 alpha 但按 bootstrap 口径保留，不算包残留
  workflows.push(entry('workflows', 'alpha', path.join(roots.workflowsRoot, 'alpha-custom.json'), { userModified: true }))
  // 与包无关的用户数据：清理与回滚均不得触碰
  const userData: PurgeEntry[] = [
    entry('packageData', 'user', path.join(roots.privateRoot, 'settings', 'package-workflows.json')),
    entry('workflows', 'user', path.join(roots.workflowsRoot, 'user-notes.json')),
  ]
  const state: PurgeState = { packages, nodes, workflows, packageData, artifacts, userData }
  const mine = (e: PurgeEntry): boolean => e.owner === 'alpha' && e.userModified !== true
  // alpha 的回滚基线：仅移除 alpha 的产物，邻包 beta 的产物与其它五栏保持原样
  const baseline: PurgeState = { ...state, artifacts: artifacts.filter((a) => a.owner !== 'alpha') }
  const purged: PurgeState = {
    packages: packages.filter((e) => !mine(e)),
    nodes: nodes.filter((e) => !mine(e)),
    workflows: workflows.filter((e) => !mine(e)),
    packageData: packageData.filter((e) => !mine(e)),
    artifacts: artifacts.filter((e) => !mine(e)),
    userData: [...userData],
  }
  return { roots, baseline, migrated: state, purged }
}

describe('S16 purgeMigratedPackage：删包即净（R4）+ 回滚路径', () => {
  it('1. 删包同步清除节点 / 工作流 / package-data / 迁移产物，残留 0 项', () => {
    const { roots, purged, migrated } = fixture()
    const inputCopy = JSON.parse(JSON.stringify(migrated)) as PurgeState
    const before = computePurgeResidue(migrated, 'alpha', roots)
    const result = purgeMigratedPackage({ state: migrated, packageId: 'alpha', roots })

    console.log(`BEFORE_RESIDUE=${before.total}`)
    console.log(`DELETIONS=${result.deletions.length}`)
    console.log(`RESIDUE=${result.residue.total}`)

    expect(before.total).toBeGreaterThan(0)
    expect(result.dryRun).toBe(true)
    expect(result.written).toBe(false)
    expect(new Set(result.deletions.map((d) => d.category))).toEqual(new Set(CATEGORIES))
    expect(result.deletions.map((d) => d.path).sort()).toEqual([
      path.join(roots.packageRoot, 'alpha'),
      'alpha.node',
      path.join(roots.artifactRoot, 'alpha', 'aziya.geo.v1.json'),
      path.join(roots.privateRoot, 'package-data', 'alpha', 'theme.json'),
      path.join(roots.privateRoot, 'package-data', 'alpha'),
      path.join(roots.workflowsRoot, 'alpha-main.json'),
    ].sort())

    // 明确断言 residue = 0（结果自带 + 独立复算双闸）
    expect(result.residue.total).toBe(0)
    expect(result.residue.items).toEqual([])
    expect(Object.values(result.residue.byCategory)).toEqual([0, 0, 0, 0, 0])
    const residue = computePurgeResidue(result.nextState, 'alpha', roots)
    expect(residue.total).toBe(0)
    expect(residue.items).toEqual([])
    expect(Object.values(residue.byCategory)).toEqual([0, 0, 0, 0, 0])

    // 邻包与用户数据、用户改过的图全部保留
    expect(result.preserved.map((p) => p.path)).toContain(path.join(roots.workflowsRoot, 'alpha-custom.json'))
    expect(result.preserved.map((p) => p.path)).toContain(path.join(roots.workflowsRoot, 'user-notes.json'))
    expect(result.preserved.map((p) => p.path)).toContain(path.join(roots.privateRoot, 'settings', 'package-workflows.json'))
    expect(result.nextState).toEqual(purged)
    // 纯函数：不修改入参
    expect(migrated).toEqual(inputCopy)
    // 零写盘：真实 node-packages 逐字节不变（见用例 5 快照）
  })

  it('2. 回滚路径：只删迁移产物、不动原包与用户数据，且可复原迁移前基线', () => {
    const { roots, baseline, migrated } = fixture()
    const purge = purgeMigratedPackage({ state: migrated, packageId: 'alpha', roots })
    expect(purge.rollback.strategy).toBe('remove-migration-artifacts-only')
    expect(purge.rollback.legacyPackagesUntouched).toBe(true)
    expect(purge.rollback.userDataUntouched).toBe(true)
    expect(purge.rollback.artifactPaths).toEqual([path.join(roots.artifactRoot, 'alpha', 'aziya.geo.v1.json')])

    const rollback = rollbackMigrationArtifacts({ state: migrated, packageId: 'alpha', roots })
    console.log(`ROLLBACK_STRATEGY=${rollback.strategy}`)
    console.log(`ROLLBACK_RESTORED=${rollback.restored}`)

    expect(rollback.dryRun).toBe(true)
    expect(rollback.written).toBe(false)
    expect(rollback.strategy).toBe('remove-migration-artifacts-only')
    expect(rollback.preservedSlicesUntouched).toBe(true)
    expect(rollback.restored).toBe(true)
    expect(rollback.removedArtifacts.map((a) => a.path)).toEqual([
      path.join(roots.artifactRoot, 'alpha', 'aziya.geo.v1.json'),
    ])
    // 非产物五栏逐项不变，仅产物栏少了目标包的那一条 ⇒ 正好复原到基线
    expect(rollback.nextState.packages).toEqual(migrated.packages)
    expect(rollback.nextState.nodes).toEqual(migrated.nodes)
    expect(rollback.nextState.workflows).toEqual(migrated.workflows)
    expect(rollback.nextState.packageData).toEqual(migrated.packageData)
    expect(rollback.nextState.userData).toEqual(migrated.userData)
    expect(rollback.nextState).toEqual(baseline)
  })

  it('3. purge 可复原：显式快照还原，重复执行确定性一致', () => {
    const { roots, migrated } = fixture()
    const first = purgeMigratedPackage({ state: migrated, packageId: 'alpha', roots })
    const restored = restorePurgedPackage(first)
    expect(restored).toEqual(migrated)
    expect(first.rollback.beforeState).toEqual(migrated)
    expect(computePurgeResidue(restored, 'alpha', roots)).toEqual(computePurgeResidue(migrated, 'alpha', roots))
    expect(purgeMigratedPackage({ state: restored, packageId: 'alpha', roots })).toEqual(first)
  })

  it('4. 显式入参 / 安全闸：非法入参与越界路径一律判红', () => {
    const { roots, migrated } = fixture()
    expect(() => purgeMigratedPackage({ state: migrated, packageId: 'alpha', roots, dryRun: false }))
      .toThrow(/不真实删盘|dryRun/)
    expect(() => purgeMigratedPackage({ state: migrated, packageId: '../alpha', roots })).toThrow(/packageId/)
    expect(() => purgeMigratedPackage({ state: migrated, packageId: '.hidden', roots })).toThrow(/packageId/)
    expect(() => purgeMigratedPackage({ state: migrated, packageId: 'missing', roots })).toThrow(/不存在/)
    expect(() => purgeMigratedPackage({ state: migrated, packageId: 'alpha', roots: { ...roots, artifactRoot: roots.packageRoot } }))
      .toThrow(/不得重合|隔离/)
    expect(() => rollbackMigrationArtifacts({ state: migrated, packageId: 'alpha', roots, dryRun: false }))
      .toThrow(/不真实删盘|dryRun/)

    // 越界私有数据 / 越界迁移产物不得被列入删除集
    const badData = {
      ...migrated,
      packageData: [
        ...migrated.packageData,
        entry('packageData', 'alpha', path.join(roots.privateRoot, 'package-data', 'beta', 'steal.json')),
      ],
    }
    expect(() => purgeMigratedPackage({ state: badData, packageId: 'alpha', roots })).toThrow(/越界|隔离/)
    const badArtifact = {
      ...migrated,
      artifacts: [...migrated.artifacts, entry('artifacts', 'alpha', path.join(roots.workflowsRoot, 'evil.json'))],
    }
    expect(() => purgeMigratedPackage({ state: badArtifact, packageId: 'alpha', roots })).toThrow(/越界|隔离/)
    expect(() => purgeMigratedPackage({ state: { ...migrated, userData: undefined as unknown as PurgeState['userData'] }, packageId: 'alpha', roots }))
      .toThrow(/userData/)
  })

  it('5. 真实目录零写盘 / 零联网 / 零定时 / 零随机的源码守卫', () => {
    const before = snapshot(PACKAGE_ROOT)
    const { roots, migrated } = fixture()
    purgeMigratedPackage({ state: migrated, packageId: 'alpha', roots })
    rollbackMigrationArtifacts({ state: migrated, packageId: 'alpha', roots })
    expect(snapshot(PACKAGE_ROOT)).toEqual(before)

    const src = readFileSync(path.resolve(process.cwd(), 'src/pkg-migration-cleanup.ts'), 'utf8')
    expect(src).not.toMatch(/from\s+['"]node:fs|require\(['"]fs/)
    expect(src).not.toMatch(/\b(?:writeFileSync|writeFile|appendFile|appendFileSync|mkdirSync|mkdir|rmSync|unlinkSync|renameSync|copyFileSync|createWriteStream|existsSync|readFileSync)\s*\(/)
    expect(src).not.toMatch(/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|Math\.random|\bsetTimeout\b|\bsetInterval\b|\bDate\.now\b|\bnew Date\b/)
    expect(existsSync(path.join(roots.artifactRoot, 'alpha', 'aziya.geo.v1.json'))).toBe(false)
  })
})
