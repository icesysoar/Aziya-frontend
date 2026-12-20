/**
 * sys-release-update-meta.ts —— 发布元数据（latest.yml / latest-linux.yml）生成与校验。
 *
 * 为什么需要它：
 *   - Windows 的 electron-builder 会生成 latest.yml（exe + sha512 + size）；Linux 同时出 AppImage 和 deb 时，
 *     electron-builder 每个 target 各写一次 latest-linux.yml（后写覆盖先写），且此前 CI 根本没上传它。
 *   - 本脚本把 Linux 两个产物合并成一份 latest-linux.yml（AppImage 在前、deb 在后）：
 *       AppImageUpdater 取 .AppImage 条目，DebUpdater 取 .deb 条目，两者都能自动更新。
 *   - 上传前逐项校验：版本号等于 package.json、每个文件真实存在、size / sha512 对得上 —— 坏元数据不上 Release。
 *
 * 用法：
 *   node src/sys-release-update-meta.ts merge-linux  --version=0.1.19 --out=out
 *   node src/sys-release-update-meta.ts verify-win   --version=0.1.19 --out=out
 *   node src/sys-release-update-meta.ts verify-linux --version=0.1.19 --out=out
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export type MetaFile = { name: string; sha512: string; size: number }
export type UpdateYml = {
  version: string
  path: string
  sha512: string
  files: MetaFile[]
}

export function sha512Base64OfFile(file: string): string {
  const hash = crypto.createHash('sha512')
  hash.update(fs.readFileSync(file))
  return hash.digest('base64')
}

export function listReleaseArtifacts(outDir: string, version: string): { appImage?: string; deb?: string; exe?: string; blockmap?: string } {
  const entries = fs.existsSync(outDir) ? fs.readdirSync(outDir) : []
  const pick = (res: RegExp) => entries.find((n) => res.test(n))
  return {
    appImage: pick(new RegExp(`^Aziya-${version.replace(/\./g, '\\.')}-Linux-.*\\.AppImage$`)),
    deb: pick(new RegExp(`^Aziya-${version.replace(/\./g, '\\.')}-Linux-.*\\.deb$`)),
    exe: pick(new RegExp(`^Aziya-${version.replace(/\./g, '\\.')}-Windows-x64\\.exe$`)),
    blockmap: pick(new RegExp(`^Aziya-${version.replace(/\./g, '\\.')}-Windows-x64\\.exe\\.blockmap$`)),
  }
}

export function metaFileOf(outDir: string, name: string): MetaFile {
  const file = path.join(outDir, name)
  return { name, sha512: sha512Base64OfFile(file), size: fs.statSync(file).size }
}

/** 生成合并后的 latest-linux.yml：AppImage 为主 path，files 同时挂 AppImage 与 deb。 */
export function buildLatestLinuxYml(input: { version: string; appImage: MetaFile; deb: MetaFile; releaseDate?: string }): string {
  const date = (input.releaseDate || new Date().toISOString()).replace(/\.\d{3}Z$/, 'Z')
  return [
    `version: ${input.version}`,
    'files:',
    `  - url: ${input.appImage.name}`,
    `    sha512: ${input.appImage.sha512}`,
    `    size: ${input.appImage.size}`,
    `  - url: ${input.deb.name}`,
    `    sha512: ${input.deb.sha512}`,
    `    size: ${input.deb.size}`,
    `path: ${input.appImage.name}`,
    `sha512: ${input.appImage.sha512}`,
    `releaseDate: '${date}'`,
    '',
  ].join('\n')
}

/** 解析 electron-builder / 本脚本产出的扁平 update yml（只读 version / path / sha512 / files[]）。 */
export function parseUpdateYml(text: string): UpdateYml {
  const lines = text.split(/\r?\n/)
  const out: UpdateYml = { version: '', path: '', sha512: '', files: [] }
  let inFiles = false
  let cur: Partial<MetaFile> | null = null
  const unquote = (v: string) => v.trim().replace(/^['"]|['"]$/g, '')
  const pushCur = () => {
    if (cur && cur.name && cur.sha512 && cur.size != null) out.files.push({ name: cur.name, sha512: cur.sha512, size: cur.size })
    cur = null
  }
  for (const raw of lines) {
    if (!raw.trim()) continue
    if (/^files:\s*$/.test(raw)) { inFiles = true; continue }
    if (/^\S/.test(raw)) {
      pushCur()
      inFiles = false
      const m = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(raw)
      if (!m) continue
      const [, k, v0] = m
      const v = unquote(v0)
      if (k === 'version') out.version = v
      else if (k === 'path') out.path = v
      else if (k === 'sha512') out.sha512 = v
      continue
    }
    if (!inFiles) continue
    const item = raw.match(/^\s*-\s*url:\s*(.+)$/)
    if (item) { pushCur(); cur = { name: unquote(item[1]) }; continue }
    const f = raw.match(/^\s+(sha512|size):\s*(.+)$/)
    if (f && cur) {
      if (f[1] === 'sha512') cur.sha512 = unquote(f[2])
      else cur.size = Number(f[2].trim())
    }
  }
  pushCur()
  return out
}

/** 校验一份 update yml 与磁盘产物是否一致；返回问题列表（空 = 通过）。 */
export function verifyUpdateMeta(opts: { platform: 'win' | 'linux'; outDir: string; version: string; ymlText?: string }): string[] {
  const issues: string[] = []
  const ymlFile = path.join(opts.outDir, opts.platform === 'win' ? 'latest.yml' : 'latest-linux.yml')
  const text = opts.ymlText ?? (fs.existsSync(ymlFile) ? fs.readFileSync(ymlFile, 'utf8') : '')
  if (!text.trim()) return [`缺少 ${path.basename(ymlFile)}`]
  const meta = parseUpdateYml(text)
  if (meta.version !== opts.version) issues.push(`${path.basename(ymlFile)} version=${meta.version || '(空)'} ≠ ${opts.version}`)
  if (!meta.files.length) issues.push(`${path.basename(ymlFile)} 里没有 files 条目`)
  if (!meta.path) issues.push(`${path.basename(ymlFile)} 缺少 path`)
  const names = new Set(meta.files.map((f) => f.name))
  if (meta.path && !names.has(meta.path)) issues.push(`path=${meta.path} 不在 files 列表里`)
  for (const f of meta.files) {
    const abs = path.join(opts.outDir, f.name)
    if (!fs.existsSync(abs)) { issues.push(`引用的文件不存在：${f.name}`); continue }
    const stat = fs.statSync(abs)
    if (stat.size !== f.size) issues.push(`${f.name} 大小不符：yml=${f.size} 实际=${stat.size}`)
    const sha = sha512Base64OfFile(abs)
    if (sha !== f.sha512) issues.push(`${f.name} sha512 不符`)
  }
  if (opts.platform === 'win') {
    const arts = listReleaseArtifacts(opts.outDir, opts.version)
    if (!arts.exe) issues.push(`缺少 Windows 安装包 Aziya-${opts.version}-Windows-x64.exe`)
    if (!arts.blockmap) issues.push(`缺少 Windows blockmap`)
    if ((arts.exe && !names.has(arts.exe)) || !meta.files.some((f) => /\.exe$/i.test(f.name))) issues.push('latest.yml 未指向 Windows exe')
  } else {
    const hasAppImage = meta.files.some((f) => /\.AppImage$/i.test(f.name))
    const hasDeb = meta.files.some((f) => /\.deb$/i.test(f.name))
    if (!hasAppImage) issues.push('latest-linux.yml 缺少 AppImage 条目（AppImageUpdater 需要）')
    if (!hasDeb) issues.push('latest-linux.yml 缺少 deb 条目（DebUpdater 需要）')
    if (!/\.AppImage$/i.test(meta.path)) issues.push(`latest-linux.yml 主 path 应为 AppImage（实际 ${meta.path || '(空)'}）`)
  }
  return issues
}

function argVal(argv: string[], key: string, fallback = ''): string {
  const hit = argv.find((a) => a.startsWith(`--${key}=`))
  return hit ? hit.slice(key.length + 3) : fallback
}

function main(argv: string[]): number {
  const mode = argv[0] || ''
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const outDir = path.resolve(root, argVal(argv, 'out', 'out'))
  const version = argVal(argv, 'version', JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version)
  if (mode === 'merge-linux') {
    const arts = listReleaseArtifacts(outDir, version)
    if (!arts.appImage || !arts.deb) {
      console.error(`[release-meta] 缺少产物：AppImage=${arts.appImage || '缺'} deb=${arts.deb || '缺'}（out=${outDir}）`)
      return 1
    }
    const yml = buildLatestLinuxYml({
      version,
      appImage: metaFileOf(outDir, arts.appImage),
      deb: metaFileOf(outDir, arts.deb),
    })
    fs.writeFileSync(path.join(outDir, 'latest-linux.yml'), yml, 'utf8')
    console.log(`[release-meta] 写入 ${path.join(outDir, 'latest-linux.yml')}（AppImage + deb）`)
    console.log(yml.trim())
    return 0
  }
  if (mode === 'verify-win' || mode === 'verify-linux') {
    const platform = mode === 'verify-win' ? 'win' : 'linux'
    const issues = verifyUpdateMeta({ platform, outDir, version })
    if (issues.length) {
      console.error(`[release-meta] ${platform} 校验失败：`)
      for (const i of issues) console.error('  - ' + i)
      return 1
    }
    console.log(`[release-meta] ${platform} 更新元数据校验通过（version=${version}）`)
    return 0
  }
  console.error('用法：node src/sys-release-update-meta.ts <merge-linux|verify-win|verify-linux> --version=X --out=out')
  return 1
}

if ((process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/sys-release-update-meta.ts')) {
  process.exit(main(process.argv.slice(2)))
}
