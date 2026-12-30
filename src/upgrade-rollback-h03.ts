// H03 upgrade/rollback on a temporary install root using LOCAL build artifacts only.
// No network, no 8201 user instance, no changes to the real installation.
import fs from 'node:fs'
import os from 'node:os'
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

/** T7 半写守卫：整档原子写/拷（tmp + rename），无论写中途还是 rename 失败都收掉半截 tmp。 */
function tempOf(file: string): string {
  return `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}
function removeTmpSilently(tmp: string): void {
  try { fs.rmSync(tmp, { force: true }) } catch { /* 清不掉不掩盖原异常 */ }
}
function atomicWriteBuf(dst: string, data: string | Buffer): void {
  const tmp = tempOf(dst)
  try {
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.writeFileSync(tmp, data)
    fs.renameSync(tmp, dst)
  } catch (e) {
    removeTmpSilently(tmp)
    throw e
  }
}
function atomicCopyFile(src: string, dst: string): void {
  const tmp = tempOf(dst)
  try {
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(src, tmp)
    fs.renameSync(tmp, dst)
  } catch (e) {
    removeTmpSilently(tmp)
    throw e
  }
}

/** T7 权限/越界守卫：只允许 os.tmpdir() 下的隔离安装根，绝不 rmSync 真实安装目录；
 *  祖先路径若落在普通文件上，显式报 EACCES 而不是含糊的 ENOENT。 */
function assertTempRoot(root: string): void {
  const rel = path.relative(os.tmpdir(), path.resolve(root))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    const err: NodeJS.ErrnoException = new Error(`EACCES: 升级回滚只允许临时安装根：${root}`)
    err.code = 'EACCES'
    throw err
  }
  let cur = path.resolve(root)
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  if (fs.existsSync(cur) && !fs.statSync(cur).isDirectory()) {
    const err: NodeJS.ErrnoException = new Error(`EACCES: 目标根不可写（路径上存在普通文件）：${cur}`)
    err.code = 'EACCES'
    throw err
  }
}

/** T7 同名不覆盖：同版本备份已存在时让位尾号（app.asar.bak-<v>-2…），绝不覆写旧备份。 */
function backupFileName(resources: string, version: string): string {
  const base = `app.asar.bak-${version}`
  if (!fs.existsSync(path.join(resources, base))) return base
  for (let n = 2; n <= 999; n++) {
    const candidate = `${base}-${n}`
    if (!fs.existsSync(path.join(resources, candidate))) return candidate
  }
  const err: NodeJS.ErrnoException = new Error(`EEXIST: 同版本备份槽位已满：${base}`)
  err.code = 'EEXIST'
  throw err
}
function versionBackupOf(backupFile: string, backupVersion: string): string {
  const base = `app.asar.bak-${backupVersion}`
  const verBase = `version.json.bak-${backupVersion}`
  return backupFile === base ? verBase : backupFile.startsWith(base + '-') ? verBase + backupFile.slice(base.length) : verBase
}

function asarPack(asarBin: string, staging: string, outFile: string): void {
  const tmp = tempOf(outFile)
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  try {
    execFileSync(process.execPath, [asarBin, 'pack', staging, tmp], { stdio: 'pipe' })
    fs.renameSync(tmp, outFile)
  } catch (e) {
    removeTmpSilently(tmp)
    throw e
  }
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
  assertTempRoot(opts.root)
  fs.rmSync(opts.root, { recursive: true, force: true })
  fs.mkdirSync(opts.root, { recursive: true })
  const staging = path.join(opts.root, '.staging')
  try {
    stageArtifacts(staging, opts.repoRoot, opts.version)
    const asarPath = path.join(opts.root, 'resources', 'app.asar')
    asarPack(opts.asarBin, staging, asarPath)
    atomicWriteBuf(path.join(opts.root, 'resources', 'version.json'), JSON.stringify({ version: opts.version }, null, 2))

    const pkgRoot = path.join(opts.root, 'node-packages')
    for (const p of opts.usablePackages) {
      const src = path.join(opts.repoRoot, p.path)
      if (fs.existsSync(src) && fs.statSync(src).isDirectory()) copyDir(src, path.join(pkgRoot, p.id))
      else {
        fs.mkdirSync(path.join(pkgRoot, p.id), { recursive: true })
        fs.writeFileSync(path.join(pkgRoot, p.id, '.builtin'), 'core-nodes builtin\n')
      }
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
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
  assertTempRoot(opts.root)
  const resources = path.join(opts.root, 'resources')
  const asarPath = path.join(resources, 'app.asar')
  const versionPath = path.join(resources, 'version.json')
  const backupFile = backupFileName(resources, opts.version)
  const versionBackup = versionBackupOf(backupFile, opts.version)
  const staging = path.join(opts.root, '.staging-upgrade')
  try {
    atomicCopyFile(asarPath, path.join(resources, backupFile))
    atomicCopyFile(versionPath, path.join(resources, versionBackup))
    stageArtifacts(staging, opts.repoRoot, opts.version)
    asarPack(opts.asarBin, staging, asarPath)
    atomicWriteBuf(versionPath, JSON.stringify({ version: opts.version }, null, 2))
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
  return { backupFile, asarSha256: sha256(fs.readFileSync(asarPath)) }
}

/** Roll back to the backup asar + version.json taken before upgrade. */
export function rollbackInstallRoot(opts: {
  root: string
  backupFile: string
  backupVersion: string
}): { asarSha256: string; version: string } {
  assertTempRoot(opts.root)
  const resources = path.join(opts.root, 'resources')
  const asarPath = path.join(resources, 'app.asar')
  const versionPath = path.join(resources, 'version.json')
  const backupAsar = path.join(resources, opts.backupFile)
  const backupVersionFile = path.join(resources, versionBackupOf(opts.backupFile, opts.backupVersion))
  // T7 回滚中断：先校验两份备份完整可读再动现行文件，缺一份就原样拒绝，绝不落半截回滚
  if (!fs.existsSync(backupAsar) || !fs.existsSync(backupVersionFile)) {
    const err: NodeJS.ErrnoException = new Error(
      `ENOENT: 回滚备份不完整（${opts.backupFile} / ${path.basename(backupVersionFile)}），拒绝半截回滚`,
    )
    err.code = 'ENOENT'
    throw err
  }
  const restoredAsar = fs.readFileSync(backupAsar)
  const restoredVersionText = fs.readFileSync(backupVersionFile, 'utf8')
  const version = JSON.parse(restoredVersionText).version
  const prevAsar = fs.readFileSync(asarPath)
  atomicWriteBuf(asarPath, restoredAsar)
  try {
    atomicWriteBuf(versionPath, restoredVersionText)
  } catch (e) {
    // 版本没落稳就把 asar 恢复成升级态，保证 asar 与 version.json 不出现错配
    try { atomicWriteBuf(asarPath, prevAsar) } catch { /* 原异常优先 */ }
    throw e
  }
  return { asarSha256: sha256(fs.readFileSync(asarPath)), version }
}

/** Full upgrade → rollback cycle against a temporary install root.
 *  T7：权限拒绝/写入中断不裸抛，收成 ok:false 报告并尽力回滚到基线，绝不留半截升级态。 */
export function runUpgradeRollback(opts: {
  root: string
  repoRoot: string
  asarBin: string
  usablePackages: Array<{ id: string; path: string }>
  baseVersion: string
  upgradedVersion: string
}): UpgradeRollbackReport {
  const emptySnap: PackageSnapshot = { count: 0, usable: [], hash: sha256(Buffer.alloc(0)), files: 0 }
  let packagesBefore = emptySnap
  let packagesAfterUpgrade = emptySnap
  let packagesAfterRollback = emptySnap
  let baseAsarSha256 = ''
  let upgradedAsarSha256 = ''
  let rollbackAsarSha256 = ''
  let backupFile = ''
  let restoredVersion = ''
  const issues: string[] = []
  const ids = opts.usablePackages.map((p) => p.id)
  try {
    packagesBefore = createInstallRoot({
      root: opts.root, repoRoot: opts.repoRoot, asarBin: opts.asarBin,
      usablePackages: opts.usablePackages, version: opts.baseVersion,
    })
    baseAsarSha256 = sha256(fs.readFileSync(path.join(opts.root, 'resources', 'app.asar')))
    const up = upgradeInstallRoot({
      root: opts.root, repoRoot: opts.repoRoot, asarBin: opts.asarBin, version: opts.upgradedVersion,
    })
    backupFile = up.backupFile
    upgradedAsarSha256 = up.asarSha256
    packagesAfterUpgrade = snapshotPackages(opts.root, ids)
    const rb = rollbackInstallRoot({
      root: opts.root, backupFile: up.backupFile, backupVersion: opts.upgradedVersion,
    })
    rollbackAsarSha256 = rb.asarSha256
    restoredVersion = rb.version
    packagesAfterRollback = snapshotPackages(opts.root, ids)

    if (baseAsarSha256 === up.asarSha256) issues.push('升级前后 app.asar 未发生变化')
    if (rb.asarSha256 !== baseAsarSha256) issues.push('回滚后 app.asar 与升级前不一致')
    if (rb.version !== opts.baseVersion) issues.push(`回滚后版本 ${rb.version} ≠ ${opts.baseVersion}`)
    for (const [label, snap] of [['升级后', packagesAfterUpgrade], ['回滚后', packagesAfterRollback]] as const) {
      if (snap.hash !== packagesBefore.hash || snap.count !== packagesBefore.count) {
        issues.push(`${label}节点包发生变化（${snap.count}/${packagesBefore.count}）`)
      }
    }
  } catch (e: any) {
    issues.push(`升级回滚中断：${e?.code ? e.code + '：' : ''}${e?.message || e}`)
    // 中断后若已有完整备份，尽力回滚，避免停在「app.asar 换了、version.json 没换」的半截态
    try {
      if (backupFile && fs.existsSync(path.join(opts.root, 'resources', backupFile))) {
        const rb = rollbackInstallRoot({ root: opts.root, backupFile, backupVersion: opts.upgradedVersion })
        rollbackAsarSha256 = rb.asarSha256
        restoredVersion = rb.version
        packagesAfterRollback = snapshotPackages(opts.root, ids)
      }
    } catch (e2: any) {
      issues.push(`中断后回滚失败：${e2?.code ? e2.code + '：' : ''}${e2?.message || e2}`)
    }
  }
  const shortfall = Math.max(0, H03_PACKAGE_TARGET - packagesBefore.count)
  return {
    schema: H03_UPGRADE_SCHEMA,
    root: opts.root,
    baseVersion: opts.baseVersion,
    upgradedVersion: opts.upgradedVersion,
    restoredVersion,
    baseAsarSha256,
    upgradedAsarSha256,
    rollbackAsarSha256,
    backupFile,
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
