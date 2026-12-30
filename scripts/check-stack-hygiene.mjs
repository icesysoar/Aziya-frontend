/**
 * check-stack-hygiene.mjs —— 依赖与主栈指纹闸门（无第三方依赖）。
 *
 * 锁定口径（基线值均从 797ee0f 当前仓库真实文件读取并核验，来源见下方注释）：
 *   1. package.json dependencies + devDependencies 全部精确语义化版本（无 ^ ~ > < * x latest）
 *   2. package-lock.json 与 package.json 依赖声明同源（lockfileVersion=3、name/根包 deps 逐键逐值一致）
 *   3. esbuild/electron/vite/vue 主栈版本指纹固定，且与 release.config.json、README.md 已声明处一致
 *   4. dist 构建产物中不出现指向仓内源码的说明符（../src/*.ts 等）
 *
 * 用法：
 *   node scripts/check-stack-hygiene.mjs [--root <dir>]
 *   import { verifyStackFingerprint } from './check-stack-hygiene.mjs'
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..')

/** 实测自 package.json（14 dependencies + 22 devDependencies = 36） */
const BASELINE_COUNTS = Object.freeze({ dependencies: 14, devDependencies: 22, total: 36 })
/** 实测自 package.json + package-lock.json 根包；electron 另见 release.config.json toolchain */
const MAIN_STACK = Object.freeze({
  esbuild: '0.28.2',
  electron: '45.5.0',
  vite: '5.4.21',
  vue: '3.5.40',
})
/** 实测自 release.config.json toolchain.electronBuilder 与 package.json devDependencies */
const RELEASE_TOOLCHAIN_EXTRA = Object.freeze({ 'electron-builder': '26.8.1' })
/** 实测自 package-lock.json lockfileVersion */
const BASELINE_LOCKFILE_VERSION = 3

/** 精确语义化版本：与 src/dependency-lock-guard.test.ts 同尺，另允许 +build 元数据 */
const EXACT_SEMVER = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/
/** import/export/require 的模块说明符（兼容压缩后 `}from"..."` 形态） */
const SPECIFIER_RE = /(?:\b(?:import|export)(?:[^'"\n;]*?\bfrom)?\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g
/** 构建产物允许的源码/资源扩展名 */
const ARTIFACT_EXT = new Set(['.js', '.mjs', '.cjs', '.html', '.css'])
const MAX_SCAN_BYTES = 20 * 1024 * 1024

function readJson(root, rel) {
  return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'))
}

function exactMaps(pkg) {
  return {
    dependencies: pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {},
    devDependencies: pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {},
  }
}

function sameMap(a, b) {
  const ka = Object.keys(a).sort()
  const kb = Object.keys(b).sort()
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k])
}

/** 判断模块说明符是否指向仓内源码（打包后应被解析内联，不得残留） */
export function isRepoSourceSpecifier(spec) {
  const s = String(spec).trim()
  if (!s || s.startsWith('node:') || /^[a-z]+:/i.test(s)) return false
  const relative = /^(?:\.{1,2}\/|src\/|node-packages\/)/.test(s)
  if (!relative) return false
  return /(?:^|\/)(?:src|node-packages)\//.test(s) && /\.(?:ts|tsx|vue|mjs|cjs|js)(?:\?.*)?$/.test(s)
}

function collectArtifactFiles(root) {
  const files = []
  // vite.config.ts build.outDir = <root>/dist；dist-electron 只扫编译后的 JS
  const roots = [
    { dir: path.join(root, 'dist'), exts: ARTIFACT_EXT },
    { dir: path.join(root, 'dist-electron'), exts: new Set(['.js', '.mjs', '.cjs']) },
  ]
  for (const { dir, exts } of roots) {
    if (!fs.existsSync(dir)) continue
    const stack = [dir]
    while (stack.length) {
      const cur = stack.pop()
      let entries
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        const full = path.join(cur, entry.name)
        if (entry.isDirectory()) {
          stack.push(full)
        } else if (entry.isFile() && exts.has(path.extname(entry.name).toLowerCase())) {
          files.push(full)
        }
      }
    }
  }
  return files.sort()
}

function scanDist(root) {
  const files = collectArtifactFiles(root)
  const hits = []
  for (const file of files) {
    let stat
    try {
      stat = fs.statSync(file)
    } catch {
      continue
    }
    if (stat.size > MAX_SCAN_BYTES) continue
    const text = fs.readFileSync(file, 'utf8')
    SPECIFIER_RE.lastIndex = 0
    for (const match of text.matchAll(SPECIFIER_RE)) {
      const spec = match[2]
      if (isRepoSourceSpecifier(spec)) {
        hits.push({ file: path.relative(root, file).replace(/\\/g, '/'), spec })
      }
    }
  }
  return { files: files.length, hits }
}

function readReadmeRequirements(root) {
  const file = path.join(root, 'README.md')
  if (!fs.existsSync(file)) return {}
  const text = fs.readFileSync(file, 'utf8')
  const versions = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\|\s*([A-Za-z0-9 .+-]+?)\s*\|\s*`([^`]+)`\s*\|/)
    if (m) versions[m[1].trim()] = m[2].trim()
  }
  return versions
}

/**
 * 校验栈指纹。
 * @param {string} root 待校验仓根
 * @returns {{ok: boolean, loose: number, totalDeps: number, mainStack: Record<string,string>, distFiles: number, issues: string[], checks: Record<string,boolean>}}
 */
export function verifyStackFingerprint(root = REPO_ROOT) {
  const issues = []
  const checks = {
    exactVersions: false,
    lockSameSource: false,
    depCounts: false,
    mainStack: false,
    distClean: false,
  }
  const absRoot = path.resolve(root)

  let pkg
  let lock
  let releaseCfg
  try {
    pkg = readJson(absRoot, 'package.json')
    lock = readJson(absRoot, 'package-lock.json')
    releaseCfg = readJson(absRoot, 'release.config.json')
  } catch (err) {
    return {
      ok: false,
      loose: 0,
      totalDeps: 0,
      mainStack: {},
      distFiles: 0,
      issues: [`基线文件读取失败：${err.message}`],
      checks,
    }
  }

  const maps = exactMaps(pkg)
  const allDeps = { ...maps.dependencies, ...maps.devDependencies }
  const totalDeps = Object.keys(allDeps).length
  const loose = []

  // 1) 精确版本
  for (const [section, map] of Object.entries(maps)) {
    for (const [name, version] of Object.entries(map)) {
      if (typeof version !== 'string' || !EXACT_SEMVER.test(version)) {
        loose.push(`${section}.${name}@${version}`)
      }
    }
  }
  if (loose.length) {
    issues.push(`package.json 存在 ${loose.length} 个非精确版本（禁止 ^ ~ > < * x latest）：${loose.join(', ')}`)
  }
  checks.exactVersions = loose.length === 0

  // 2) 依赖数量基线（实测自当前仓库 package.json）
  if (
    Object.keys(maps.dependencies).length !== BASELINE_COUNTS.dependencies ||
    Object.keys(maps.devDependencies).length !== BASELINE_COUNTS.devDependencies ||
    totalDeps !== BASELINE_COUNTS.total
  ) {
    issues.push(
      `依赖总数漂移：实测 dependencies=${Object.keys(maps.dependencies).length} devDependencies=${Object.keys(maps.devDependencies).length} 合计=${totalDeps}，基线=${BASELINE_COUNTS.dependencies}+${BASELINE_COUNTS.devDependencies}=${BASELINE_COUNTS.total}`,
    )
  }
  checks.depCounts = totalDeps === BASELINE_COUNTS.total

  // 3) lock 与 package.json 同源（根包依赖声明逐键逐值一致，不把 pkg.version 与 lock 根 version 混为同源）
  const lockRoot = lock?.packages?.['']
  if (lock?.lockfileVersion !== BASELINE_LOCKFILE_VERSION) {
    issues.push(`package-lock.json lockfileVersion=${lock?.lockfileVersion}，基线=${BASELINE_LOCKFILE_VERSION}`)
  }
  if (lock?.name !== pkg.name) {
    issues.push(`package-lock.json name=${lock?.name}，与 package.json name=${pkg.name} 不同源`)
  }
  if (!lockRoot || typeof lockRoot !== 'object') {
    issues.push('package-lock.json 缺少 packages[""] 根包条目')
  } else {
    const lockMaps = exactMaps(lockRoot)
    for (const section of ['dependencies', 'devDependencies']) {
      if (!sameMap(lockMaps[section], maps[section])) {
        issues.push(`package-lock.json 根包 ${section} 与 package.json 不同源（需 npm install --package-lock-only 同步）`)
      }
    }
    if (pkg.engines?.node !== lockRoot.engines?.node) {
      issues.push(`package-lock.json engines.node=${lockRoot.engines?.node}，与 package.json=${pkg.engines?.node} 不同源`)
    }
  }
  checks.lockSameSource = !issues.some((i) => /package-lock\.json/.test(i))

  // 4) 主栈版本指纹 + release.config.json / README.md 交叉核验
  const readmeVersions = readReadmeRequirements(absRoot)
  const allExpected = { ...MAIN_STACK, ...RELEASE_TOOLCHAIN_EXTRA }
  const mainStackActual = {}
  for (const [name, expected] of Object.entries(allExpected)) {
    const actual = allDeps[name]
    mainStackActual[name] = actual
    if (actual !== expected) {
      issues.push(`主栈版本漂移：${name} 实测=${actual ?? '(缺失)'}，指纹基线=${expected}`)
    }
    if (lockRoot && (lockRoot.dependencies?.[name] ?? lockRoot.devDependencies?.[name]) !== actual) {
      issues.push(`package-lock.json 主栈 ${name} 与 package.json 不同源`)
    }
    const cfgVersion =
      releaseCfg?.toolchain?.[name] ??
      releaseCfg?.toolchain?.[name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
    if (cfgVersion !== undefined && cfgVersion !== actual) {
      issues.push(`release.config.json 主栈漂移：${name} 实测=${actual}，release.config.json=${cfgVersion}`)
    }
    const readmeName = Object.keys(readmeVersions).find((k) => k.toLowerCase() === name.toLowerCase())
    if (readmeName && readmeVersions[readmeName] !== actual) {
      issues.push(`README.md 主栈漂移：${name} 实测=${actual}，README.md=${readmeVersions[readmeName]}`)
    }
  }
  // release.config.json 声明的 toolchain 键必须全部被本指纹覆盖（兼容 electronBuilder 驼峰）
  const coveredToolchainKeys = new Set([...Object.keys(allExpected), 'electronBuilder'])
  for (const [key, version] of Object.entries(releaseCfg?.toolchain ?? {})) {
    if (!coveredToolchainKeys.has(key)) {
      issues.push(`release.config.json toolchain.${key}=${version} 未纳入主栈指纹`)
    }
  }
  checks.mainStack = !issues.some((i) => /主栈版本漂移|release\.config\.json 主栈|README\.md 主栈/.test(i))

  // 5) dist 构建产物不得残留仓内源码说明符
  const dist = scanDist(absRoot)
  for (const hit of dist.hits.slice(0, 10)) {
    issues.push(`dist 构建产物残留仓内源码说明符：${hit.file} -> ${hit.spec}`)
  }
  if (dist.hits.length > 10) issues.push(`dist 源码说明符另有 ${dist.hits.length - 10} 处`)
  checks.distClean = dist.hits.length === 0

  return {
    ok: issues.length === 0,
    loose: loose.length,
    totalDeps,
    mainStack: Object.fromEntries(Object.keys(MAIN_STACK).map((k) => [k, mainStackActual[k]])),
    distFiles: dist.files,
    issues,
    checks,
  }
}

function parseRoot(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) return argv[i + 1]
    if (argv[i].startsWith('--root=')) return argv[i].slice('--root='.length)
  }
  return REPO_ROOT
}

function main() {
  const result = verifyStackFingerprint(parseRoot(process.argv.slice(2)))
  const mainStr = Object.entries(result.mainStack)
    .map(([k, v]) => `${k}@${v ?? 'MISSING'}`)
    .join(',')
  if (!result.ok) {
    console.log(`STACK=RED loose=${result.loose} deps=${result.totalDeps} distFiles=${result.distFiles} issues=${result.issues.length}`)
    for (const issue of result.issues) console.error('  - ' + issue)
    return 1
  }
  console.log(
    `STACK=OK loose=${result.loose} deps=${result.totalDeps} main=${mainStr} lock=same distFiles=${result.distFiles} distSourceSpecifiers=0`,
  )
  return 0
}

if ((process.argv[1] ?? '').replace(/\\/g, '/') === fileURLToPath(import.meta.url).replace(/\\/g, '/')) {
  process.exit(main())
}
