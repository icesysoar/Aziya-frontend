// @vitest-environment node
/** H03 upgrade/rollback on temporary install root using local build artifacts only. */
import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  H03_PACKAGE_TARGET,
  H03_UPGRADE_SCHEMA,
  createInstallRoot,
  rollbackInstallRoot,
  runUpgradeRollback,
  snapshotPackages,
  upgradeInstallRoot,
} from './upgrade-rollback-h03.ts'
import { hasLocalSampleNode } from './test-env-fixtures.ts'

const ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const GAPS = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-gaps.json'), 'utf8'))
const expectedManifestPackages = MANIFEST.packages
  .filter((p: any) => p.usable === true && p.wip !== true)
  .map((p: any) => ({ id: p.id, path: p.path }))
// 只取仓内真实存在的包：example-node 是 gitignore 的本机样包，缺席时不造空包占位
const usablePackages = expectedManifestPackages.filter((p: { path: string }) => fs.existsSync(path.join(ROOT, p.path)))
const presentCount = usablePackages.length
const asarBin = path.join(ROOT, 'node_modules', '@electron', 'asar', 'bin', 'asar.js')
const tempRoot = path.join(os.tmpdir(), `aziya-h03-${process.pid}-${Date.now()}`)
const opts = { root: tempRoot, repoRoot: ROOT, asarBin, usablePackages, baseVersion: '0.1.20', upgradedVersion: '0.1.21-local' }

afterAll(() => { fs.rmSync(tempRoot, { recursive: true, force: true }) })

describe('H03 升级回滚（本地产物 + 临时安装根，不下载、不碰 8201）', () => {
  it('构建产物（或确定性最小产物）与 asar 工具就绪，样本只取仓内真实存在的 manifest 可用包', () => {
    const hasBuiltDist = fs.existsSync(path.join(ROOT, 'dist', 'index.html'))
    expect(!hasBuiltDist || fs.existsSync(path.join(ROOT, 'dist-electron', 'main.cjs'))).toBe(true)
    expect(fs.existsSync(asarBin)).toBe(true)
    expect(presentCount).toBe(H03_PACKAGE_TARGET - (hasLocalSampleNode() ? 0 : 1))
    expect(usablePackages.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([
      'core-nodes', 'pure-fn', 'sub-array-filter', 'sub-json-map', 'sub-text-clean',
      ...(hasLocalSampleNode() ? ['example-node'] : []),
    ]))
    expect(usablePackages.filter((p: { id: string }) => p.id.startsWith('util-')).length).toBe(24)
    expect(GAPS.gaps.some((g: any) => g.id === 'gap-target-packages')).toBe(false)
  })

  it('临时安装根升级 1 次 + 回滚 1 次：asar 字节可回退，在场包零丢失', () => {
    const report = runUpgradeRollback(opts)
    expect(report.schema).toBe(H03_UPGRADE_SCHEMA)
    expect(report.ok, report.issues.join(' ; ')).toBe(true)
    expect(report.issues).toEqual([])
    expect(report.upgradedAsarSha256).not.toBe(report.baseAsarSha256)
    expect(report.rollbackAsarSha256).toBe(report.baseAsarSha256)
    expect(report.upgradedVersion).toBe('0.1.21-local')
    expect(report.restoredVersion).toBe('0.1.20')
    expect(report.packagesBefore.count).toBe(presentCount)
    expect(report.packagesAfterUpgrade.count).toBe(presentCount)
    expect(report.packagesAfterRollback.count).toBe(presentCount)
    expect(report.packagesAfterUpgrade.hash).toBe(report.packagesBefore.hash)
    expect(report.packagesAfterRollback.hash).toBe(report.packagesBefore.hash)
    expect(report.packagesBefore.files).toBeGreaterThan(10)
    if (hasLocalSampleNode()) {
      expect(presentCount).toBe(H03_PACKAGE_TARGET)
      expect(report.targetGap).toBeNull()
    } else {
      expect(report.targetGap?.id).toBe('gap-target-packages')
    }
  })

  it('备份文件真实落盘，删除包时快照能判出丢失', () => {
    const first = createInstallRoot({ ...opts, version: opts.baseVersion })
    const up = upgradeInstallRoot({ root: tempRoot, repoRoot: ROOT, asarBin, version: opts.upgradedVersion })
    expect(fs.existsSync(path.join(tempRoot, 'resources', up.backupFile))).toBe(true)
    const rb = rollbackInstallRoot({ root: tempRoot, backupFile: up.backupFile, backupVersion: opts.upgradedVersion })
    expect(rb.version).toBe(opts.baseVersion)
    fs.rmSync(path.join(tempRoot, 'node-packages', 'pure-fn'), { recursive: true, force: true })
    const damaged = snapshotPackages(tempRoot, usablePackages.map((p: { id: string }) => p.id))
    expect(damaged.count).toBe(presentCount - 1)
    expect(damaged.hash).not.toBe(first.hash)
  })
})

describe('T7 升级回滚异常分支（半写 / 权限拒绝 / 同名不覆盖 / 回滚中断，全临时根）', () => {
  const t7Dirs: string[] = []
  const freshRoot = (tag: string): string => {
    const box = fs.mkdtempSync(path.join(os.tmpdir(), `aziya-t7-h03-${tag}-`))
    t7Dirs.push(box)
    return path.join(box, 'install')
  }
  const fileSha = (file: string): string =>
    createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const tmpArtifacts = (dir: string): string[] =>
    fs.existsSync(dir) && fs.statSync(dir).isDirectory()
      ? fs.readdirSync(dir).filter((f) => f.includes('.tmp-'))
      : []
  afterAll(() => { for (const d of t7Dirs) fs.rmSync(d, { recursive: true, force: true }) })

  it('半写：升级中断（asarBin 缺失）不落 .staging-upgrade 半截，不破坏升级前 asar/version', () => {
    const root = freshRoot('half')
    createInstallRoot({ root, repoRoot: ROOT, asarBin, usablePackages, version: '0.1.20' })
    const resources = path.join(root, 'resources')
    const asarPath = path.join(resources, 'app.asar')
    const beforeSha = fileSha(asarPath)
    expect(() => upgradeInstallRoot({
      root, repoRoot: ROOT, asarBin: path.join(root, 'no-asar.js'), version: '0.1.21-local',
    })).toThrow()
    expect(fs.existsSync(path.join(root, '.staging-upgrade'))).toBe(false)
    expect(tmpArtifacts(root)).toEqual([])
    expect(tmpArtifacts(resources)).toEqual([])
    expect(fileSha(asarPath)).toBe(beforeSha)
    expect(JSON.parse(fs.readFileSync(path.join(resources, 'version.json'), 'utf8')).version).toBe('0.1.20')
  })

  it('权限拒绝：app.asar 只读时升级报 EPERM，不留半截暂存/临时文件', () => {
    const root = freshRoot('perm')
    createInstallRoot({ root, repoRoot: ROOT, asarBin, usablePackages, version: '0.1.20' })
    const resources = path.join(root, 'resources')
    const asarPath = path.join(resources, 'app.asar')
    const beforeSha = fileSha(asarPath)
    fs.chmodSync(asarPath, 0o444)
    try {
      expect(() => upgradeInstallRoot({ root, repoRoot: ROOT, asarBin, version: '0.1.21-local' }))
        .toThrow(/EPERM|EACCES/)
    } finally {
      fs.chmodSync(asarPath, 0o644)
    }
    expect(fs.existsSync(path.join(root, '.staging-upgrade'))).toBe(false)
    expect(tmpArtifacts(root)).toEqual([])
    expect(tmpArtifacts(resources)).toEqual([])
    expect(fileSha(asarPath)).toBe(beforeSha)
    expect(JSON.parse(fs.readFileSync(path.join(resources, 'version.json'), 'utf8')).version).toBe('0.1.20')
  })

  it('同名不覆盖：已存在的同版本备份文件不被覆写，让位新尾号且回滚仍回基线', () => {
    const root = freshRoot('backup')
    createInstallRoot({ root, repoRoot: ROOT, asarBin, usablePackages, version: '0.1.20' })
    const resources = path.join(root, 'resources')
    const sentinel = 'PRIOR-BACKUP-SENTINEL'
    fs.writeFileSync(path.join(resources, 'app.asar.bak-0.1.21-local'), sentinel)
    const up = upgradeInstallRoot({ root, repoRoot: ROOT, asarBin, version: '0.1.21-local' })
    expect(up.backupFile).toBe('app.asar.bak-0.1.21-local-2')
    expect(fs.readFileSync(path.join(resources, 'app.asar.bak-0.1.21-local'), 'utf8')).toBe(sentinel)
    const rb = rollbackInstallRoot({ root, backupFile: up.backupFile, backupVersion: '0.1.21-local' })
    expect(rb.asarSha256).toBe(fileSha(path.join(resources, 'app.asar.bak-0.1.21-local-2')))
    expect(rb.version).toBe('0.1.20')
    expect(tmpArtifacts(resources)).toEqual([])
  })

  it('回滚中断：版本备份缺失时回滚不落半截，app.asar 与 version.json 保持升级态一致', () => {
    const root = freshRoot('rollback')
    createInstallRoot({ root, repoRoot: ROOT, asarBin, usablePackages, version: '0.1.20' })
    const up = upgradeInstallRoot({ root, repoRoot: ROOT, asarBin, version: '0.1.21-local' })
    const resources = path.join(root, 'resources')
    fs.unlinkSync(path.join(resources, 'version.json.bak-0.1.21-local'))
    expect(() => rollbackInstallRoot({ root, backupFile: up.backupFile, backupVersion: '0.1.21-local' }))
      .toThrow()
    expect(fileSha(path.join(resources, 'app.asar'))).toBe(up.asarSha256)
    expect(JSON.parse(fs.readFileSync(path.join(resources, 'version.json'), 'utf8')).version).toBe('0.1.21-local')
    expect(tmpArtifacts(resources)).toEqual([])
  })

  it('权限拒绝：runUpgradeRollback 遇到不可写根返回 ok:false 报告而非裸抛', () => {
    const box = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-t7-h03-denied-'))
    t7Dirs.push(box)
    fs.writeFileSync(path.join(box, 'blocker'), 'file')
    const report = runUpgradeRollback({
      root: path.join(box, 'blocker', 'install'), repoRoot: ROOT, asarBin, usablePackages,
      baseVersion: '0.1.20', upgradedVersion: '0.1.21-local',
    })
    expect(report.ok).toBe(false)
    expect(report.issues.join(' ; ')).toMatch(/EACCES|EPERM|ENOTDIR|EEXIST/)
  })
})
