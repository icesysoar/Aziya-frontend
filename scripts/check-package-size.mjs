// T9 · 安装包进包体积与白名单闸门（零业务依赖，仅复用 electron-updater 闭包自带的 js-yaml/minimatch）。
// 唯一配置真源：dist-electron/electron-builder.yml 的 files / extraResources / extraFiles 及平台段。
// 度量口径：**按打包配置逐项解析的进包源文件字节数**（去重后的源文件实测总和），
//   不是 NSIS 安装包文件（*.exe）大小，也不是压缩后体积；两者不可混为一谈。
// 基线来源：主仓全物料齐备态实测（`node scripts/check-package-size.mjs --root <主仓> --emit-baseline`），
//   干净检出缺物料时 bytes=0/ABSENT 自然 <= 上界，故两种环境均判绿。
//   缺失舞台物料（干净检出缺 build/、dist/；主仓缺 linux node）如实标 absent，bytes=null，绝不编造大小。
//   上界 = 主仓全物料实测值 × (1 + 5%)，5% 余量仅吸收 npm 依赖闭包与构建产物补丁级字节波动；
//   进包条目白名单精确锁死（新增/缺失条目一律判红，不因余量放行）。
//   absent 条目 cap=0：若该物料在其它环境出现，须重定基线。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const { Minimatch } = require('minimatch')

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CONFIG_REL = path.join('dist-electron', 'electron-builder.yml')
const LIST_SECTIONS = ['files', 'extraResources', 'extraFiles']
const PLATFORM_SECTIONS = ['win', 'linux', 'mac']
const GLOB_CHARS = /[*?[{]/
const MATCH_OPTIONS = { dot: true }

// 由 `node scripts/check-package-size.mjs --root <主仓全物料> --emit-baseline` 实测生成，
// 值为逐项进包源文件字节；null 表示该条目在基线环境 absent / exclude（cap=0）。
const BASELINE = Object.freeze({
  marginPercent: 5,
  totalBytes: 114872005,
  entries: Object.freeze({
    'files::dist/**': 5264556,
    'files::dist-electron/**': 4186038,
    'files::package.json': 4276,
    'files::node_modules/electron-updater/**': 0,
    'files::node_modules/builder-util-runtime/**': 0,
    'files::node_modules/fs-extra/**': 0,
    'files::node_modules/js-yaml/**': 0,
    'files::node_modules/lazy-val/**': 0,
    'files::node_modules/lodash.escaperegexp/**': 0,
    'files::node_modules/lodash.isequal/**': 0,
    'files::node_modules/semver/**': 0,
    'files::node_modules/tiny-typed-emitter/**': 0,
    'files::node_modules/argparse/**': 0,
    'files::node_modules/debug/**': 0,
    'files::node_modules/graceful-fs/**': 0,
    'files::node_modules/jsonfile/**': 0,
    'files::node_modules/ms/**': 0,
    'files::node_modules/sax/**': 0,
    'files::node_modules/universalify/**': 0,
    'files::!dist-electron/builder-*.yml': 0,
    'files::!**/*.map': 0,
    'files::!node_modules/**': 0,
    'files::!dist/pet.html': 0,
    'files::!dist/assets/pet-*': 0,
    'extraResources::build/mock-server.js -> mock-server.js': 12400659,
    'extraResources::build/voice-local-worker.js -> voice-local-worker.js': 5478,
    'extraResources::build/voice-tts-worker.js -> voice-tts-worker.js': 1607,
    'extraResources::build/llama-inproc-worker.js -> llama-inproc-worker.js': 13865,
    'extraResources::node_modules/electron-updater -> node_modules/electron-updater': 869901,
    'extraResources::node_modules/builder-util-runtime -> node_modules/builder-util-runtime': 173884,
    'extraResources::node_modules/fs-extra -> node_modules/fs-extra': 63278,
    'extraResources::node_modules/js-yaml -> node_modules/js-yaml': 1131728,
    'extraResources::node_modules/lazy-val -> node_modules/lazy-val': 2583,
    'extraResources::node_modules/lodash.escaperegexp -> node_modules/lodash.escaperegexp': 7605,
    'extraResources::node_modules/lodash.isequal -> node_modules/lodash.isequal': 52677,
    'extraResources::node_modules/semver -> node_modules/semver': 101065,
    'extraResources::node_modules/tiny-typed-emitter -> node_modules/tiny-typed-emitter': 5302,
    'extraResources::node_modules/argparse -> node_modules/argparse': 177250,
    'extraResources::node_modules/debug -> node_modules/debug': 42793,
    'extraResources::node_modules/graceful-fs -> node_modules/graceful-fs': 32535,
    'extraResources::node_modules/jsonfile -> node_modules/jsonfile': 10943,
    'extraResources::node_modules/ms -> node_modules/ms': 6721,
    'extraResources::node_modules/sax -> node_modules/sax': 61678,
    'extraResources::node_modules/universalify -> node_modules/universalify': 4675,
    'extraResources::node-packages/PACKAGE-CONTRACT.md -> node-packages/PACKAGE-CONTRACT.md': 123464,
    'extraResources::node-packages/README.md -> node-packages/README.md': 26174,
    'extraResources::node-packages/AGENTS.md -> node-packages/AGENTS.md': 17358,
    'extraResources::node-packages/aziya-agent-launch.ps1 -> node-packages/aziya-agent-launch.ps1': 8517,
    'extraResources::node-packages/aziya-agent-launch.cmd -> node-packages/aziya-agent-launch.cmd': 405,
    'extraResources::node-packages/aziya.package.schema.json -> node-packages/aziya.package.schema.json': 2645,
    'extraResources::node-packages/_template -> node-packages/_template': 136473,
    'extraFiles::node-packages/PACKAGE-CONTRACT.md -> node-packages/PACKAGE-CONTRACT.md': 123464,
    'extraFiles::node-packages/README.md -> node-packages/README.md': 26174,
    'extraFiles::node-packages/AGENTS.md -> node-packages/AGENTS.md': 17358,
    'extraFiles::node-packages/aziya-agent-launch.ps1 -> node-packages/aziya-agent-launch.ps1': 8517,
    'extraFiles::node-packages/aziya-agent-launch.cmd -> node-packages/aziya-agent-launch.cmd': 405,
    'extraFiles::node-packages/aziya.package.schema.json -> node-packages/aziya.package.schema.json': 2645,
    'extraFiles::node-packages/_template -> node-packages/_template': 136473,
    'win.extraResources::build/node/node.exe -> node.exe': 89935872,
    'linux.extraResources::build/node/node -> node': null,
  }),
})

function normalizePosix(raw) {
  return String(raw).replace(/\\/g, '/').replace(/^\.\//, '')
}

function literalPrefix(pattern) {
  const posix = normalizePosix(pattern)
  const m = GLOB_CHARS.exec(posix)
  return m ? posix.slice(0, m.index) : posix
}

function stripTrailingSlash(p) {
  return p.length > 1 && p.endsWith('/') ? p.replace(/\/+$/, '') : p
}

function walkFiles(absPath, baseDir, out) {
  let st
  try {
    st = fs.lstatSync(absPath)
  } catch {
    return
  }
  if (st.isSymbolicLink()) return
  if (st.isDirectory()) {
    if (path.basename(absPath) === '.git') return
    for (const name of fs.readdirSync(absPath)) {
      walkFiles(path.join(absPath, name), baseDir, out)
    }
    return
  }
  if (!st.isFile()) return
  const rel = path.relative(baseDir, absPath).split(path.sep).join('/')
  out.push({ abs: absPath, rel, bytes: st.size })
}

function collectBaseFiles(root, baseRel) {
  const base = stripTrailingSlash(normalizePosix(baseRel))
  if (!base || base === '.' || base === '/') return { exists: false, files: [] }
  const absBase = path.resolve(root, base)
  if (!fs.existsSync(absBase)) return { exists: false, files: [] }
  const files = []
  walkFiles(absBase, root, files)
  return { exists: true, files }
}

function minimatchAll(rel, parsedPatterns) {
  let match = false
  for (const pattern of parsedPatterns) {
    if (match !== pattern.negate) continue
    match = pattern.match(rel)
  }
  return match
}

function parseEntries(config) {
  const entries = []
  const orderedFilesPatterns = []
  const addSection = (sectionName, list) => {
    if (list == null) return
    const items = Array.isArray(list) ? list : [list]
    for (const item of items) {
      if (typeof item === 'string') {
        const spec = normalizePosix(item.trim())
        if (!spec) continue
        const key = `${sectionName}::${spec}`
        entries.push({ key, section: sectionName, spec, from: spec, to: null, filter: null, isNegation: spec.startsWith('!') })
        if (sectionName === 'files' || sectionName.endsWith('.files')) orderedFilesPatterns.push(spec)
      } else if (item && typeof item === 'object') {
        const from = normalizePosix(String(item.from ?? '').trim())
        if (!from) continue
        const to = item.to == null ? null : normalizePosix(String(item.to).trim())
        const filter = item.filter == null
          ? null
          : (Array.isArray(item.filter) ? item.filter : [item.filter]).map((x) => normalizePosix(String(x))).join(',')
        const key = `${sectionName}::${from}${to ? ` -> ${to}` : ''}${filter ? ` [filter=${filter}]` : ''}`
        entries.push({ key, section: sectionName, spec: from, from, to, filter, isNegation: false })
      }
    }
  }
  for (const name of LIST_SECTIONS) addSection(name, config[name])
  for (const platform of PLATFORM_SECTIONS) {
    const block = config[platform]
    if (!block || typeof block !== 'object') continue
    for (const name of LIST_SECTIONS) addSection(`${platform}.${name}`, block[name])
  }
  return { entries, orderedFilesPatterns }
}

function measureFilesSection(entry, root, filesPatterns, parsedPatterns, positivePatterns, attributed) {
  const base = stripTrailingSlash(literalPrefix(entry.from))
  const found = collectBaseFiles(root, base)
  if (!found.exists) {
    return { status: 'absent', bytes: null, fileCount: 0, files: [], note: 'unstaged' }
  }
  const matcher = new Minimatch(entry.from, MATCH_OPTIONS)
  const files = []
  for (const f of found.files) {
    const relFromBase = base === '.' ? f.rel : path.relative(stripTrailingSlash(base), f.rel).split(path.sep).join('/')
    if (!matcher.match(f.rel) && !matcher.match(relFromBase)) continue
    if (!minimatchAll(f.rel, parsedPatterns)) continue
    // 归属到首个命中此文件的正向 files 条目，避免跨条目重复计数
    if (attributed.has(f.abs)) continue
    attributed.add(f.abs)
    files.push(f)
  }
  const bytes = files.reduce((acc, f) => acc + f.bytes, 0)
  const excluded = files.length === 0 && positivePatterns.length > 0 && found.files.length > 0
  return {
    status: 'present',
    bytes,
    fileCount: files.length,
    files,
    note: excluded ? 'excluded by files negation' : '',
  }
}

function measureResourceSection(entry, root) {
  const base = stripTrailingSlash(literalPrefix(entry.from))
  const found = collectBaseFiles(root, base)
  if (!found.exists) {
    return { status: 'absent', bytes: null, fileCount: 0, files: [], note: 'unstaged' }
  }
  const matcher = GLOB_CHARS.test(entry.from) ? new Minimatch(entry.from, MATCH_OPTIONS) : null
  const filters = entry.filter ? entry.filter.split(',').map((p) => new Minimatch(p, MATCH_OPTIONS)) : null
  const files = found.files.filter((f) => {
    if (matcher) {
      const relFromBase = base === '.' ? f.rel : path.relative(base, f.rel).split(path.sep).join('/')
      if (!matcher.match(f.rel) && !matcher.match(relFromBase)) return false
    }
    if (filters) {
      const relFromFrom = path.relative(stripTrailingSlash(entry.from), f.rel).split(path.sep).join('/')
      if (!minimatchAll(relFromFrom, filters)) return false
    }
    return true
  })
  const bytes = files.reduce((acc, f) => acc + f.bytes, 0)
  return {
    status: files.length ? 'present' : 'empty',
    bytes,
    fileCount: files.length,
    files,
    note: '',
  }
}

function capFor(key, margin) {
  const baseline = BASELINE.entries[key]
  if (baseline === undefined || baseline === null) return 0
  return Math.ceil(baseline * margin)
}

export function measurePackageFootprint(root = REPO_ROOT) {
  const absRoot = path.resolve(root)
  const configPath = path.join(absRoot, CONFIG_REL)
  const config = yaml.load(fs.readFileSync(configPath, 'utf8'))
  if (!config || typeof config !== 'object') throw new Error(`无效 electron-builder 配置：${configPath}`)

  const { entries, orderedFilesPatterns } = parseEntries(config)
  const parsedPatterns = orderedFilesPatterns.map((p) => new Minimatch(p, MATCH_OPTIONS))
  const positivePatterns = orderedFilesPatterns.filter((p) => !p.startsWith('!'))
  const attributed = new Set()
  const uniqueFiles = new Map()
  const margin = 1 + BASELINE.marginPercent / 100

  const measured = entries.map((entry) => {
    let m
    if (entry.isNegation) {
      m = { status: 'exclude', bytes: 0, fileCount: 0, files: [], note: 'files negation' }
    } else if (entry.section === 'files' || entry.section.endsWith('.files')) {
      m = measureFilesSection(entry, absRoot, orderedFilesPatterns, parsedPatterns, positivePatterns, attributed)
    } else {
      m = measureResourceSection(entry, absRoot)
    }
    for (const f of m.files) uniqueFiles.set(f.abs, f.bytes)
    return {
      ...entry,
      status: m.status,
      bytes: m.bytes,
      fileCount: m.fileCount,
      capBytes: entry.isNegation ? 0 : capFor(entry.key, margin),
      note: m.note,
    }
  })

  const totalBytes = [...uniqueFiles.values()].reduce((acc, b) => acc + b, 0)
  const sumEntryBytes = measured.reduce((acc, e) => acc + (e.bytes ?? 0), 0)
  const totalCap = Math.ceil(BASELINE.totalBytes * margin)
  const baselineKeys = new Set(Object.keys(BASELINE.entries))
  const currentKeys = new Set(measured.map((e) => e.key))
  const added = measured.filter((e) => !baselineKeys.has(e.key)).map((e) => e.key)
  const missing = [...baselineKeys].filter((k) => !currentKeys.has(k))
  const violations = []

  for (const e of measured) {
    if (!baselineKeys.has(e.key)) {
      violations.push(`NEW_ENTRY ${e.key} bytes=${e.bytes ?? 0}`)
    } else {
      const used = e.bytes ?? 0
      if (used > e.capBytes) {
        violations.push(`OVER_CAP ${e.key} bytes=${used} > cap=${e.capBytes}${e.status === 'absent' ? ' (unstaged material appeared; re-baseline required)' : ''}`)
      }
    }
  }
  for (const k of missing) violations.push(`MISSING_ENTRY ${k}`)
  if (totalBytes > totalCap) violations.push(`TOTAL_OVER_CAP bytes=${totalBytes} > cap=${totalCap}`)

  return {
    root: absRoot,
    configPath: CONFIG_REL,
    marginPercent: BASELINE.marginPercent,
    totalBytes,
    totalCap,
    sumEntryBytes,
    uniqueFileCount: uniqueFiles.size,
    entries: measured,
    absent: measured.filter((e) => e.status === 'absent').map((e) => e.key),
    added,
    missing,
    violations,
    ok: violations.length === 0,
  }
}

function formatBytes(n) {
  return `${n} (${(n / (1024 * 1024)).toFixed(2)} MiB)`
}

function main(argv) {
  const args = new Map()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--root=')) args.set('root', a.slice('--root='.length))
    else if (a === '--root') args.set('root', argv[++i])
    else args.set(a, true)
  }
  if (args.has('--help') || args.has('-h')) {
    console.log('usage: node scripts/check-package-size.mjs [--root <dir>] [--json] [--quiet] [--emit-baseline]')
    return 0
  }
  const report = measurePackageFootprint(args.get('root') ?? REPO_ROOT)

  if (args.has('--emit-baseline')) {
    const baseline = {
      marginPercent: report.marginPercent,
      totalBytes: report.totalBytes,
      entries: Object.fromEntries(report.entries.map((e) => [e.key, e.status === 'absent' ? null : e.bytes])),
    }
    console.log(JSON.stringify(baseline, null, 2))
    return 0
  }

  if (args.has('--json')) {
    console.log(JSON.stringify(report, null, 2))
    return report.ok ? 0 : 1
  }

  const verdict = report.ok ? 'SIZE=OK' : 'SIZE=FAIL'
  console.log(`${verdict} TOTAL_BYTES=${report.totalBytes} CAP=${report.totalCap} margin=${report.marginPercent}% entries=${report.entries.length} absent=${report.absent.length} added=${report.added.length} violations=${report.violations.length}`)
  console.log(`TOTAL_HUMAN=${formatBytes(report.totalBytes)} uniqueFiles=${report.uniqueFileCount} sumEntryBytes=${report.sumEntryBytes}`)
  console.log('METRIC=按打包配置逐项解析的进包源文件字节数（非 NSIS *.exe 安装包文件大小）')
  console.log('PACKAGE_ENTRIES:')
  for (const e of report.entries) {
    const size = e.bytes === null ? 'ABSENT' : String(e.bytes)
    const note = e.note ? ` (${e.note})` : ''
    console.log(`  [${e.section}] ${e.spec}${e.to ? ` -> ${e.to}` : ''} | status=${e.status} bytes=${size} cap=${e.capBytes} files=${e.fileCount}${note}`)
  }
  console.log(`ABSENT (${report.absent.length}):`)
  for (const k of report.absent) console.log(`  - ${k}`)
  if (report.added.length) {
    console.log(`NEW_ENTRY (${report.added.length}):`)
    for (const k of report.added) console.log(`  - ${k}`)
  }
  if (report.missing.length) {
    console.log(`MISSING_ENTRY (${report.missing.length}):`)
    for (const k of report.missing) console.log(`  - ${k}`)
  }
  if (report.violations.length) {
    console.log(`VIOLATIONS (${report.violations.length}):`)
    for (const v of report.violations) console.log(`  - ${v}`)
  }
  return report.ok ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
