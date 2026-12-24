// check-appearance.mjs — 单包/全仓外观红线自检（T12 防再生固化）
// 用法：
//   npm run check:appearance -- --pkg=node-packages/tool
//   node scripts/check-appearance.mjs                     # 全仓扫描（防再生入闸）
// 判据复用：DS-01 裸色值 / DS-02 自带 css / DS-03 私有 token / R13 自绘控件
//           + T04 六类欠债棘轮（存量包只许减不许增，已归零项必须恒 0；新包六类全 0）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPackageContract } from '../src/shell-package-contract.ts'
import { DEBT_METRICS, scanPackageDebt } from './audit-app-controls.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE_FILE = path.join(ROOT, 'scripts', 'fixtures', 'ui-debt-baseline.json')
const REDLINE = /^(DS-0[123]|R13) /
const EXEMPT = new Set(['common']) // v1 共享板组件，见 docs/common-v1-retirement.md

function arg(argv, name) {
  const hit = argv.find((a) => a === name || a.startsWith(`${name}=`))
  return hit && hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : null
}

function measure(pkgDir) {
  const name = path.basename(pkgDir)
  const contract = checkPackageContract(pkgDir)
  const redlines = contract.errors.filter((e) => REDLINE.test(e))
  const baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')).baseline[name]
  const hits = scanPackageDebt(name, pkgDir)
  const counts = Object.fromEntries(DEBT_METRICS.map((m) => [m, 0]))
  for (const h of hits) if (h.metric !== 'cssFiles' && h.metric !== 'cssLines') counts[h.metric]++
  // cssLines 按文件行数计；cssFiles 即 .css 文件数
  const cFiles = hits.filter((h) => h.metric === 'cssFiles')
  const cLines = hits.filter((h) => h.metric === 'cssLines')
  counts.cssFiles = cFiles.length
  counts.cssLines = cLines.length
  const debtViolations = []
  for (const m of DEBT_METRICS) {
    const base = baseline?.[m]?.count ?? 0
    const now = counts[m]
    if (now > base || (base === 0 && now > 0)) {
      const first = hits.find((h) => h.metric === m)
      debtViolations.push(`${name} / ${m}：基线 ${base} → 当前 ${now}${first ? `（${first.file}:${first.line}）` : ''}`)
    }
  }
  return { name, dir: pkgDir, ok: redlines.length === 0 && debtViolations.length === 0, redlines, debtViolations, counts, exempt: EXEMPT.has(name) }
}

function printResult(r) {
  const tag = r.exempt ? '（豁免-随v1退役）' : ''
  console.log(`[appearance] ${r.ok ? 'PASS' : 'FAIL'} ${r.name}${tag}  六类=${DEBT_METRICS.map((m) => `${m}:${r.counts[m]}`).join(' ')}`)
  for (const e of r.redlines) console.log(`  红线  ${e}`)
  for (const e of r.debtViolations) console.log(`  欠债  ${e}`)
}

const argv = process.argv.slice(2)
const pkgArg = arg(argv, '--pkg')
let results = []
if (pkgArg) {
  const dir = path.resolve(ROOT, pkgArg)
  if (!fs.existsSync(dir)) { console.error(`[appearance] 包目录不存在: ${dir}`); process.exit(2) }
  results = [measure(dir)]
} else {
  const root = path.join(ROOT, 'node-packages')
  const dirs = fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && d.name !== 'node_modules')
    .map((d) => path.join(root, d.name))
  // 只检查有 package.json 的正式包目录；样板包 _template/my-node 也纳入永久合规校验
  const template = path.join(ROOT, 'node-packages', '_template', 'my-node')
  if (fs.existsSync(path.join(template, 'package.json'))) dirs.push(template)
  results = dirs.filter((d) => fs.existsSync(path.join(d, 'package.json'))).map(measure)
}
for (const r of results) printResult(r)
const failed = results.filter((r) => !r.ok)
console.log(`[appearance] ${results.length - failed.length}/${results.length} PASS`)
if (arg(argv, '--json')) console.log(JSON.stringify(results, null, 2))
process.exit(failed.length ? 1 : 0)
