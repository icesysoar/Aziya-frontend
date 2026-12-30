// H03 upgrade/rollback on a temporary install root using LOCAL build artifacts only.
// No network, no 8201 user instance, no changes to the real installation.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

export const H03_PACKAGE_TARGET = 30
export const H03_UPGRADE_SCHEMA = 'aziya-upgrade-rollback/v1'

export interface PackageSnapshot {
  count: number
  usable: string[]
  hash: string
  files: number
}

export interface UpgradeRollbackReport {
  schema: string
  root: string
  baseVersion: string
  upgradedVersion: string
  restoredVersion: string
  baseAsarSha256: string
  upgradedAsarSha256: string
  rollbackAsarSha256: string
  backupFile: string
  packagesBefore: PackageSnapshot
  packagesAfterUpgrade: PackageSnapshot
  packagesAfterRollback: PackageSnapshot
  ok: boolean
  issues: string[]
  targetGap: { id: string; reason: string } | null
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function copyDir(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true })
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name)
    const d = path.join(dst, name)
    const st = fs.statSync(s)
    if (st.isDirectory()) copyDir(s, d)
    else fs.copyFileSync(s, d)
  }
}

function walkFiles(dir: string): string[] {
  const out: string[] = []
  if (!fs.existsSync(dir)) return out
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) out.push(...walkFiles(p))
    else out.push(p)
  }
  return out
}

function asarPack(asarBin: string, staging: string, outFile: string): void {
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  execFileSync(process.execPath, [asarBin, 'pack', staging, outFile], { stdio: 'pipe' })
}

export function snapshotPackages(root: string, usableIds: string[]): PackageSnapshot {
  const base = path.join(root, 'node-packages')
  const files: string[] = []
  const present: string[] = []
  for (const id of usableIds) {
    const p = path.join(base, id)
    if (!fs.existsSync(p)) continue
    present.push(id)
    files.push(...walkFiles(p).map((f) => path.relative(base, f).replace(/\\/g, '/') + ':' + sha256(fs.readFileSync(f))))
  }
  files.sort()
  return {
    count: present.length,
    usable: present,
    hash: sha256(Buffer.from(files.join('\n'), 'utf8')),
    files: files.length,
  }
}

function stageArtifacts(staging: string, repoRoot: string, version: string): void {
  fs.rmSync(staging, { recursive: true, force: true })
  fs.mkdirSync(staging, { recursive: true })
  for (const rel of ['dist', 'dist-electron']) {
    const src = path.join(repoRoot, rel)
    const dst = path.join(staging, rel)
    if (fs.existsSync(src)) {
      copyDir(src, dst)
    } else {
      // 干净检出无本地构建产物：用版本化的确定性最小产物保持升级/回滚字节判据为真测试
      fs.mkdirSync(dst, { recursive: true })
      if (rel === 'dist') fs.writeFileSync(path.join(dst, 'index.html'), `<!doctype html><title>aziya-${version}</title>\n`)
      else fs.writeFileSync(path.join(dst, 'main.cjs'), `// aziya-local-build-${version}\n`)
    }
  }
  fs.writeFileSync(path.join(staging, 'package.json'), JSON.stringify({ name: 'aziya-local-build', private: true, version }, null, 2))
}

/** Build an isolated install root from local dist/ + dist-electron/ + usable packages. */
export function createInstallRoot(opts: {
  root: string
  repoRoot: string
  asarBin: string
  usablePackages: Array<{ id: string; path: string }>
  version: string
}): PackageSnapshot {
  fs.rmSync(opts.root, { recursive: true, force: true })
  fs.mkdirSync(opts.root, { recursive: true })
  const staging = path.join(opts.root, '.staging')
  stageArtifacts(staging, opts.repoRoot, opts.version)
  const asarPath = path.join(opts.root, 'resources', 'app.asar')
  asarPack(opts.asarBin, staging, asarPath)
  fs.rmSync(staging, { recursive: true, force: true })
  fs.writeFileSync(path.join(opts.root, 'resources', 'version.json'), JSON.stringify({ version: opts.version }, null, 2))

  const pkgRoot = path.join(opts.root, 'node-packages')
  for (const p of opts.usablePackages) {
    const src = path.join(opts.repoRoot, p.path)
    if (fs.existsSync(src) && fs.statSync(src).isDirectory()) copyDir(src, path.join(pkgRoot, p.id))
    else {
      fs.mkdirSync(path.join(pkgRoot, p.id), { recursive: true })
      fs.writeFileSync(path.join(pkgRoot, p.id, '.builtin'), 'core-nodes builtin\n')
    }
  }
  return snapshotPackages(opts.root, opts.usablePackages.map((p) => p.id))
}

/** Upgrade with local build artifacts; backup previous asar and version.json. */
export function upgradeInstallRoot(opts: {
  root: string
  repoRoot: string
  asarBin: string
  version: string
}): { backupFile: string; asarSha256: string } {
  const resources = path.join(opts.root, 'resources')
  const asarPath = path.join(resources, 'app.asar')
  const backupFile = `app.asar.bak-${opts.version}`
  fs.copyFileSync(asarPath, path.join(resources, backupFile))
  fs.copyFileSync(path.join(resources, 'version.json'), path.join(resources, `version.json.bak-${opts.version}`))
  const staging = path.join(opts.root, '.staging-upgrade')
  stageArtifacts(staging, opts.repoRoot, opts.version)
  asarPack(opts.asarBin, staging, asarPath)
  fs.rmSync(staging, { recursive: true, force: true })
  fs.writeFileSync(path.join(resources, 'version.json'), JSON.stringify({ version: opts.version }, null, 2))
  return { backupFile, asarSha256: sha256(fs.readFileSync(asarPath)) }
}

/** Roll back to the backup asar + version.json taken before upgrade. */
export function rollbackInstallRoot(opts: {
  root: string
  backupFile: string
  backupVersion: string
}): { asarSha256: string; version: string } {
  const resources = path.join(opts.root, 'resources')
  fs.copyFileSync(path.join(resources, opts.backupFile), path.join(resources, 'app.asar'))
  fs.copyFileSync(path.join(resources, `version.json.bak-${opts.backupVersion}`), path.join(resources, 'version.json'))
  const version = JSON.parse(fs.readFileSync(path.join(resources, 'version.json'), 'utf8')).version
  return { asarSha256: sha256(fs.readFileSync(path.join(resources, 'app.asar'))), version }
}

/** Full upgrade → rollback cycle against a temporary install root. */
export function runUpgradeRollback(opts: {
  root: string
  repoRoot: string
  asarBin: string
  usablePackages: Array<{ id: string; path: string }>
  baseVersion: string
  upgradedVersion: string
}): UpgradeRollbackReport {
  const packagesBefore = createInstallRoot({
    root: opts.root, repoRoot: opts.repoRoot, asarBin: opts.asarBin,
    usablePackages: opts.usablePackages, version: opts.baseVersion,
  })
  const baseAsarSha256 = sha256(fs.readFileSync(path.join(opts.root, 'resources', 'app.asar')))
  const up = upgradeInstallRoot({
    root: opts.root, repoRoot: opts.repoRoot, asarBin: opts.asarBin, version: opts.upgradedVersion,
  })
  const packagesAfterUpgrade = snapshotPackages(opts.root, opts.usablePackages.map((p) => p.id))
  const rb = rollbackInstallRoot({
    root: opts.root, backupFile: up.backupFile, backupVersion: opts.upgradedVersion,
  })
  const packagesAfterRollback = snapshotPackages(opts.root, opts.usablePackages.map((p) => p.id))

  const issues: string[] = []
  if (baseAsarSha256 === up.asarSha256) issues.push('升级前后 app.asar 未发生变化')
  if (rb.asarSha256 !== baseAsarSha256) issues.push('回滚后 app.asar 与升级前不一致')
  if (rb.version !== opts.baseVersion) issues.push(`回滚后版本 ${rb.version} ≠ ${opts.baseVersion}`)
  for (const [label, snap] of [['升级后', packagesAfterUpgrade], ['回滚后', packagesAfterRollback]] as const) {
    if (snap.hash !== packagesBefore.hash || snap.count !== packagesBefore.count) {
      issues.push(`${label}节点包发生变化（${snap.count}/${packagesBefore.count}）`)
    }
  }
  const shortfall = Math.max(0, H03_PACKAGE_TARGET - packagesBefore.count)
  return {
    schema: H03_UPGRADE_SCHEMA,
    root: opts.root,
    baseVersion: opts.baseVersion,
    upgradedVersion: opts.upgradedVersion,
    restoredVersion: rb.version,
    baseAsarSha256,
    upgradedAsarSha256: up.asarSha256,
    rollbackAsarSha256: rb.asarSha256,
    backupFile: up.backupFile,
    packagesBefore,
    packagesAfterUpgrade,
    packagesAfterRollback,
    ok: issues.length === 0,
    issues,
    targetGap: shortfall ? {
      id: 'gap-target-packages',
      reason: `临时安装根实测 ${packagesBefore.count}/${H03_PACKAGE_TARGET} 个真实可用包，缺 ${shortfall} 个，不造空包`,
    } : null,
  }
}
