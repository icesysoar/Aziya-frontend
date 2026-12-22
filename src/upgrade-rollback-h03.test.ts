// @vitest-environment node
/** H03 upgrade/rollback on temporary install root using local build artifacts only. */
import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  H03_PACKAGE_TARGET,
  H03_UPGRADE_SCHEMA,
  createInstallRoot,
  rollbackInstallRoot,
  runUpgradeRollback,
  snapshotPackages,
  upgradeInstallRoot,
} from './upgrade-rollback-h03.ts'

const ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const GAPS = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-gaps.json'), 'utf8'))
const usablePackages = MANIFEST.packages
  .filter((p: any) => p.usable === true && p.wip !== true)
  .map((p: any) => ({ id: p.id, path: p.path }))
const asarBin = path.join(ROOT, 'node_modules', '@electron', 'asar', 'bin', 'asar.js')
const tempRoot = path.join(os.tmpdir(), `aziya-h03-${process.pid}-${Date.now()}`)
const opts = { root: tempRoot, repoRoot: ROOT, asarBin, usablePackages, baseVersion: '0.1.20', upgradedVersion: '0.1.21-local' }

afterAll(() => { fs.rmSync(tempRoot, { recursive: true, force: true }) })

describe('H03 升级回滚（本地产物 + 临时安装根，不下载、不碰 8201）', () => {
  it('本地构建产物与 asar 工具就绪，样本只取 manifest 可用包', () => {
    expect(fs.existsSync(path.join(ROOT, 'dist', 'index.html'))).toBe(true)
    expect(fs.existsSync(path.join(ROOT, 'dist-electron', 'main.cjs'))).toBe(true)
    expect(fs.existsSync(asarBin)).toBe(true)
    expect(usablePackages.length).toBe(H03_PACKAGE_TARGET)
    expect(usablePackages.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([
      'core-nodes', 'example-node', 'pure-fn', 'sub-array-filter', 'sub-json-map', 'sub-text-clean',
    ]))
    expect(usablePackages.filter((p: { id: string }) => p.id.startsWith('util-')).length).toBe(24)
    expect(GAPS.gaps.some((g: any) => g.id === 'gap-target-packages')).toBe(false)
  })

  it('临时安装根升级 1 次 + 回滚 1 次：asar 字节可回退，30 个包零丢失', () => {
    const report = runUpgradeRollback(opts)
    expect(report.schema).toBe(H03_UPGRADE_SCHEMA)
    expect(report.ok, report.issues.join(' ; ')).toBe(true)
    expect(report.issues).toEqual([])
    expect(report.upgradedAsarSha256).not.toBe(report.baseAsarSha256)
    expect(report.rollbackAsarSha256).toBe(report.baseAsarSha256)
    expect(report.upgradedVersion).toBe('0.1.21-local')
    expect(report.restoredVersion).toBe('0.1.20')
    expect(report.packagesBefore.count).toBe(H03_PACKAGE_TARGET)
    expect(report.packagesAfterUpgrade.count).toBe(H03_PACKAGE_TARGET)
    expect(report.packagesAfterRollback.count).toBe(H03_PACKAGE_TARGET)
    expect(report.packagesAfterUpgrade.hash).toBe(report.packagesBefore.hash)
    expect(report.packagesAfterRollback.hash).toBe(report.packagesBefore.hash)
    expect(report.packagesBefore.files).toBeGreaterThan(10)
    expect(report.targetGap).toBeNull()
  })

  it('备份文件真实落盘，删除包时快照能判出丢失', () => {
    const first = createInstallRoot({ ...opts, version: opts.baseVersion })
    const up = upgradeInstallRoot({ root: tempRoot, repoRoot: ROOT, asarBin, version: opts.upgradedVersion })
    expect(fs.existsSync(path.join(tempRoot, 'resources', up.backupFile))).toBe(true)
    const rb = rollbackInstallRoot({ root: tempRoot, backupFile: up.backupFile, backupVersion: opts.upgradedVersion })
    expect(rb.version).toBe(opts.baseVersion)
    fs.rmSync(path.join(tempRoot, 'node-packages', 'pure-fn'), { recursive: true, force: true })
    const damaged = snapshotPackages(tempRoot, usablePackages.map((p: { id: string }) => p.id))
    expect(damaged.count).toBe(H03_PACKAGE_TARGET - 1)
    expect(damaged.hash).not.toBe(first.hash)
  })
})
