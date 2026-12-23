// az iya-gates.mjs — 本地一键常驻闸：契约 / 外观 / 端口 / 槽位积木判据（正反样本单测）+ 指定包契约扫描
// 用法：node scripts/aziya-gates.mjs [--pkg=<包目录>]（无 --pkg 只跑判据套件）
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const filters = [
  'contract-template-packaging',
  'shell-builtin-seam-t7',
  'sys-check-contributions',
  'shell-contributions-runtime',
  'node-block-catalog',
  'node-mode-slots',
  'appearance-c05a',
  'appearance-c05b',
  'sys-check-port-rules',
  'design-token-contract',
  'shell-asset-version',
  'contract-r15-asset-version',
  'm2c-widget-meta-render',
  'm3a-asset-version-audit',
  'm4b-asset-variants',
  'm4c-svg-dom-slim',
  'm4d-blueprint-hda',
  'm4d2-unified-asset-def',
  'm4d-history-menu',
  'm4d3-blueprint-azpkg',
  'doc-contract-version-consistency',
]
let failed = false
console.log(`[gate:aziya] 判据套件：${filters.length} 组（含正反样本）`)
const run = spawnSync(process.execPath, [path.join(ROOT, 'src', 'dev-vitest-run.ts'), ...filters, '--cache=false'], { cwd: ROOT, stdio: 'inherit' })
if (run.status !== 0) { failed = true; console.log('[gate:aziya] 判据套件 FAIL') } else console.log('[gate:aziya] 判据套件 PASS')

const pkgArg = process.argv.find((a) => a.startsWith('--pkg='))
if (pkgArg) {
  const pkgDir = path.resolve(ROOT, pkgArg.slice('--pkg='.length))
  const mod = await import(new URL('../src/shell-package-contract.ts', import.meta.url).href)
  const res = mod.checkPackageContract(pkgDir)
  if (!res.ok) {
    failed = true
    console.log(`[gate:aziya] 包契约 FAIL ${pkgDir}`)
    for (const e of res.errors) console.log(`  - ${e}`)
  } else {
    console.log(`[gate:aziya] 包契约 PASS ${pkgDir}（types=${res.types.length} workflows=${res.workflows.length}）`)
  }
}
process.exit(failed ? 1 : 0)
