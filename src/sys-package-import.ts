/* sys-package-import.ts — 节点包 .azpkg 导入与卸载（2026-12-07 分发标准落地）：- 导入：解压 → 同一套契约闸（与手动放置/check:package 共用一份判据）→ 落 `<包根>/<manifest.id>/` → bootstrap 物化预设工作流 + 重建 registry.json；任何一步失败不留半截目录（落盘前失败=零副作用）；- 卸载：删包目录 → 清私有数据（prunePackageData）→ 从开启状态摘除 → bootstrap 重建登记表并回收它种下的图；解压工具：Windows 自带 tar.exe（bsdtar 按内容识别 zip，零新依赖） */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { NODE_PACKAGES_ROOT, NODE_PACKAGES_STATE_FILE, PRIVATE_ROOT, WORKFLOWS_ROOT, resolveUnder } from './core-runtime-data.ts'
import { checkPackageContract } from './shell-package-contract.ts'
import { prunePackageData } from './sys-shell-package-server.ts'
import { bootstrapNodePackages } from './sys-node-package-bootstrap.ts'
import { writeJsonAtomic } from './core-atomic-write.ts'
import { semverCompare } from './sys-version-source.ts'
import { tarBinary } from './core-tar.ts'
import { validateDistributedBlueprint, mergeDistributedBlueprints, type BlueprintMergeReport } from './blueprint-azpkg.ts'

export interface ImportResult { ok: boolean; id?: string; version?: string; files?: number; workflows?: number; needsForce?: boolean; oldVersion?: string; newVersion?: string; downgrade?: boolean; blueprints?: Record<string, unknown>[]; blueprintReport?: BlueprintMergeReport[]; blueprintErrors?: string[]; error?: string }

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

function versionCmp(a: string, b: string): 'lt' | 'eq' | 'gt' {
  const d = semverCompare(a, b)
  return d < 0 ? 'lt' : d > 0 ? 'gt' : 'eq'
}

function readManifestOf(dir: string): Record<string, any> | null {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, any>
    return (m && typeof m === 'object') ? m : null
  } catch { return null }
}

/** 包根定位（宽容处理）：manifest 在解压根层就直接用；不在则找「唯一一个含 package.json 的子目录」（接收方常把整目录当文件夹压缩） */
function locatePackageRoot(extractDir: string): string | null {
  if (fs.existsSync(path.join(extractDir, 'package.json'))) return extractDir
  const hits: string[] = []
  for (const entry of fs.readdirSync(extractDir, { withFileTypes: true })) {
    if (entry.isDirectory() && fs.existsSync(path.join(extractDir, entry.name, 'package.json'))) hits.push(path.join(extractDir, entry.name))
  }
  return hits.length === 1 ? hits[0] : null
}

export interface ImportOpts { file: string; force?: boolean; root?: string; privateRoot?: string; workflowsRoot?: string; existingBlueprints?: Record<string, unknown>; forceBlueprints?: boolean; allowBlueprintDowngrade?: boolean; availableTypes?: readonly string[] }

export function importAzpkg(opts: ImportOpts): ImportResult {
  const file = String(opts.file || '')
  if (!file.toLowerCase().endsWith('.azpkg')) return { ok: false, error: '只接受 .azpkg 文件' }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { ok: false, error: `文件不存在：${file}` }
  const root = opts.root ?? NODE_PACKAGES_ROOT
  const privateRoot = opts.privateRoot ?? PRIVATE_ROOT
  const workflowsRoot = opts.workflowsRoot ?? WORKFLOWS_ROOT
  if (!root || !fs.existsSync(root)) return { ok: false, error: `节点包根不存在：${root}` }
  try { fs.accessSync(root, fs.constants.W_OK) } catch { return { ok: false, error: '节点包根不可写（安装目录只读？）' } }

  const tmpDir = path.join(os.tmpdir(), `azpkg-import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  try {
    fs.mkdirSync(tmpDir, { recursive: true })
    try {
      execFileSync(tarBinary(), ['-xf', file, '-C', tmpDir], { stdio: 'pipe', shell: false })
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
      return { ok: false, error: missing ? '系统缺少 tar.exe（Windows 10+ 自带），无法解压导入' : `tar 解压失败：${(error as Error).message}` }
    }
    const pkgRoot = locatePackageRoot(tmpDir)
    if (!pkgRoot) return { ok: false, error: '压缩包里找不到 package.json（应在根层，或唯一的包子目录里）' }
    const manifest = readManifestOf(pkgRoot)
    if (!manifest) return { ok: false, error: 'package.json 解析失败' }
    if (manifest.specVersion !== 2) return { ok: false, error: '只接受 specVersion: 2 的节点包（旧版包已停用）' }
    const id = String(manifest.id || '')
    const version = String(manifest.version || '0.0.0')
    if (!SLUG_RE.test(id)) return { ok: false, error: `manifest.id 不合法（字母数字点下划线连字符，≤64，字母开头）：${id}` }
    // R5 校验目录名=id：临时解压目录名是随机的，先搬进 `<tmp>/<id>` 再过闸（落盘目标名也是 id，两头一致）
    const staged = path.join(tmpDir, id)
    if (staged !== pkgRoot) {
      if (pkgRoot === tmpDir) {
        // 包内容在压缩根层：把根层所有条目（除暂存目录自己）搬进暂存目录
        fs.mkdirSync(staged, { recursive: true })
        for (const entry of fs.readdirSync(tmpDir, { withFileTypes: true })) {
          if (path.join(tmpDir, entry.name) === staged) continue
          fs.renameSync(path.join(tmpDir, entry.name), path.join(staged, entry.name))
        }
      } else {
        fs.renameSync(pkgRoot, staged)
      }
    }
    const check = checkPackageContract(staged)
    if (!check.ok) return { ok: false, error: `契约未通过（R1–R7），未落盘：\n  ${check.errors.join('\n  ')}` }

    const blueprintFiles = Array.isArray(manifest.blueprints) ? manifest.blueprints : []
    const incomingBlueprints: Record<string, unknown>[] = []
    const blueprintValidationErrors: string[] = []
    for (const rel of blueprintFiles) {
      const full = path.join(staged, ...String(rel).split('/'))
      let raw: unknown
      try { raw = JSON.parse(fs.readFileSync(full, 'utf8')) }
      catch (error) { blueprintValidationErrors.push('R16 蓝图 JSON 解析失败 ' + rel + '：' + (error instanceof Error ? error.message : String(error))); continue }
      const v = validateDistributedBlueprint(raw, { availableTypes: opts.availableTypes, idHint: path.basename(String(rel), '.json') })
      blueprintValidationErrors.push(...v.errors)
      if (v.def) incomingBlueprints.push(v.def)
    }
    if (blueprintValidationErrors.length) return { ok: false, blueprintErrors: blueprintValidationErrors, error: blueprintValidationErrors.join('\n') }
    const bpMerge = mergeDistributedBlueprints(opts.existingBlueprints || {}, incomingBlueprints, { force: opts.forceBlueprints === true, allowDowngrade: opts.allowBlueprintDowngrade === true })
    if (bpMerge.errors.length) return { ok: false, needsForce: bpMerge.needsForce, blueprintErrors: bpMerge.errors, blueprintReport: bpMerge.report, error: bpMerge.errors.join('\n') }
    const dest = resolveUnder(root, id)
    if (!dest) return { ok: false, error: `目标路径越出包根：${id}` }
    let copied = 0
    if (fs.existsSync(dest)) {
      const oldVersion = String(readManifestOf(dest)?.version || '')
      if (!opts.force) {
        return { ok: false, needsForce: true, id, oldVersion, newVersion: version, downgrade: versionCmp(version, oldVersion) === 'lt' }
      }
      try { fs.rmSync(dest, { recursive: true, force: true }) } catch { return { ok: false, error: `旧包目录删不掉（被占用？）：${dest}` } }
    }
    try {
      fs.cpSync(staged, dest, { recursive: true })
      for (const e of fs.readdirSync(dest, { withFileTypes: true })) if (e.isFile() || e.isDirectory()) copied++
      if (!fs.existsSync(path.join(dest, 'package.json'))) throw new Error('落盘后 package.json 不见')
    } catch (error) {
      try { fs.rmSync(dest, { recursive: true, force: true }) } catch { /* 清理失败也要报原错误 */ }
      return { ok: false, error: `落盘失败（包根可能只读）：${(error as Error).message}` }
    }
    // 登记表 + 预设工作流物化（与启动播种同一份实现；只补不覆盖，用户改过的图不动）
    const boot = bootstrapNodePackages({ root, workflowsRoot, privateRoot })
    return { ok: true, id, version, files: copied, workflows: check.workflows.length, blueprints: incomingBlueprints.length ? incomingBlueprints : undefined, blueprintReport: bpMerge.report.length ? bpMerge.report : undefined, error: boot.error || undefined }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* 临时目录清不掉系统会收 */ }
  }
}

export interface UninstallOpts { slug: string; root?: string; privateRoot?: string; workflowsRoot?: string; stateFile?: string; /** 明确 force 才允许删还被依赖的包（默认拦截） */ force?: boolean }
export interface UninstallResult { ok: boolean; id?: string; removedData?: boolean; error?: string }

export function uninstallPackage(opts: UninstallOpts): UninstallResult {
  const slug = String(opts.slug || '')
  const root = opts.root ?? NODE_PACKAGES_ROOT
  const privateRoot = opts.privateRoot ?? PRIVATE_ROOT
  const workflowsRoot = opts.workflowsRoot ?? WORKFLOWS_ROOT
  if (!SLUG_RE.test(slug)) return { ok: false, error: `slug 不合法：${slug}` }
  // 删除闸门（T6）：先查反向依赖 —— 有包声明依赖它就拦下，除非显式 force
  if (!opts.force) {
    const consumers: string[] = []
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_') || entry.name === 'node_modules' || entry.name === slug) continue
        try {
          const m = JSON.parse(fs.readFileSync(path.join(root, entry.name, 'package.json'), 'utf8'))
          if (m?.specVersion === 2 && Array.isArray(m.dependencies) && m.dependencies.some((d: { id?: unknown }) => d?.id === slug)) consumers.push(entry.name)
        } catch { /* 邻居包 manifest 坏了不拦卸载 */ }
      }
    } catch { /* 包根读不了交给后面的删除逻辑报错 */ }
    if (consumers.length) return { ok: false, error: `包 ${slug} 被以下包依赖：${consumers.join('、')} —— 先迁移它们的引用（或在依赖方移除 dependencies 声明），确要强删带 force` }
  }
  const dir = resolveUnder(root, slug)
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: '包不在节点包根里（可能已卸载）' }
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { return { ok: false, error: `包目录删不掉（被占用？）：${dir}` } }
  let removedData = false
  try { removedData = prunePackageData(root, privateRoot).includes(slug) } catch { /* 清不掉下次 bootstrap 再试 */ }
  // 开启状态摘除：不摘的话装载器会把「已开但盘上没了」当成陈旧开关残留
  try {
    const stateFile = opts.stateFile ?? NODE_PACKAGES_STATE_FILE
    if (fs.existsSync(stateFile)) {
      const cur = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as { opened?: unknown[]; seen?: unknown[] }
      const pick = (v: unknown) => String(v) !== slug
      writeJsonAtomic(stateFile, { opened: (cur.opened || []).filter(pick), seen: (cur.seen || []).filter(pick) })
    }
  } catch { /* 状态文档写不进去不影响删除本体 */ }
  const boot = bootstrapNodePackages({ root, workflowsRoot, privateRoot })
  return { ok: true, id: slug, removedData, error: boot.error || undefined }
}
