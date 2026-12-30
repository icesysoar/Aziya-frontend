/**
 * A01 baseline verifier (independent recount from sources).
 * Usage: node scripts/aziya-baseline-verify.mjs
 * Exit 0 = PASS, 1 = FAIL.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const NP = path.join(ROOT, 'node-packages')
const DOCS = path.join(ROOT, 'docs')
const fails = []
const envAbsent = []
const ok = (cond, msg) => { if (!cond) fails.push(msg) }
// A01 历史清单里的本机可选夹具（gitignore 样包 / 用户工作流）只在开发机在场；
// 干净检出缺席时如实记账，在场时仍按原判据逐条复核，不弱化任何可验证断言。
const isEnvOnly = (p) => p === 'node-packages/example-node' || p.startsWith('node-packages/example-node/') || p.startsWith('~/.aziya/')
const resolveManifestPath = (p) => p.startsWith('~/.aziya/')
  ? path.join(os.homedir(), '.aziya', p.slice('~/.aziya/'.length))
  : path.join(ROOT, p)

const manifestPath = path.join(DOCS, 'aziya-baseline-manifest.json')
const gapsPath = path.join(DOCS, 'aziya-baseline-gaps.json')
const tplPath = path.join(DOCS, 'aziya-evidence-template.md')
for (const p of [manifestPath, gapsPath, tplPath]) ok(fs.existsSync(p), `missing file: ${path.relative(ROOT, p)}`)
if (fails.length) { console.log('FAIL\n' + fails.join('\n')); process.exit(1) }

const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
const g = JSON.parse(fs.readFileSync(gapsPath, 'utf8'))
const tpl = fs.readFileSync(tplPath, 'utf8')

// --- independent source recount ---
const execSrc = fs.readFileSync(path.join(ROOT, 'src', 'node-executors.ts'), 'utf8')
const execBlock = execSrc.slice(execSrc.indexOf('export const NODE_EXECUTORS'))
const execNames = []
{
  let inBody = false
  for (const line of execBlock.split(/\r?\n/)) {
    if (!inBody) { if (line.includes('{')) inBody = true; continue }
    if (line.startsWith('};')) break
    if (/^\s*(\/\*|\*|\/\/)/.test(line)) continue
    const mm = line.match(/^  (?:async\s+)?([^\s:(]+)\s*[:(]/)
    if (mm) execNames.push(mm[1].replace(/['"]/g, ''))
  }
}
const coreSrc = fs.readFileSync(path.join(ROOT, 'src', 'core-nodes.ts'), 'utf8')
const coreBlock = coreSrc.slice(coreSrc.indexOf('export const nodeDefs'), coreSrc.indexOf('export default'))
const coreDefs = [...coreBlock.matchAll(/^  ([^\s:'"{}]+):\s*\{/gm)].map((x) => x[1])
const overlap = coreDefs.filter((t) => execNames.includes(t))

// packages: dirs with markers + core-nodes + _template/* package dirs
const pkgDirs = fs.readdirSync(NP, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  .filter((d) => !d.startsWith('_'))
  .filter((d) => ['package.json', 'workflow.json', 'index.mjs', 'index.ts', 'node.json'].some((f) => fs.existsSync(path.join(NP, d, f))))
const tplDirs = fs.existsSync(path.join(NP, '_template'))
  ? fs.readdirSync(path.join(NP, '_template')).filter((d) => fs.existsSync(path.join(NP, '_template', d, 'package.json'))).map((d) => `_template/${d}`)
  : []
const expectedPkgPaths = new Set([...pkgDirs.map((d) => `node-packages/${d}`), 'src/core-nodes.ts', ...tplDirs.map((d) => `node-packages/${d}`)])

// workflows
const pkgWfFiles = []
for (const d of pkgDirs) {
  const wd = path.join(NP, d, 'workflows')
  if (!fs.existsSync(wd)) continue
  for (const f of fs.readdirSync(wd)) if (f.endsWith('.json')) pkgWfFiles.push(`node-packages/${d}/workflows/${f}`)
}
for (const td of tplDirs) {
  const wd = path.join(NP, td, 'workflows')
  if (!fs.existsSync(wd)) continue
  for (const f of fs.readdirSync(wd)) if (f.endsWith('.json')) pkgWfFiles.push(`node-packages/${td}/workflows/${f}`)
}
const userWfDir = path.join(os.homedir(), '.aziya', 'workflows')
const userWfFiles = fs.existsSync(userWfDir)
  ? fs.readdirSync(userWfDir).filter((f) => f.endsWith('.json') && !f.includes('.bak') && fs.statSync(path.join(userWfDir, f)).isFile()).map((f) => `~/.aziya/workflows/${f}`)
  : []
const baselineWfCount = 4

// --- assertions ---
ok(m.schema === 'aziya-baseline-manifest/v1', 'manifest schema mismatch')
ok(typeof m.generatedAt === 'string' && m.generatedAt.length > 10, 'manifest generatedAt missing')
ok(Array.isArray(m.wip) && m.wip.length === 5, `wip list should be 5, got ${m.wip?.length}`)
for (const p of ['node-packages/registry.json', 'node-packages/workbuddy-workflow/', '还原 Houdini 合并节点逻辑.miora', 'src/node-chip-progress.test.ts', 'src/node-alpha-node-layout-fix.css']) {
  ok(m.wip.some((w) => w.path === p), `wip missing protected path: ${p}`)
}

ok(Array.isArray(m.builtinExecutors) && m.builtinExecutors.length === execNames.length, `executors count mismatch: manifest=${m.builtinExecutors?.length} source=${execNames.length}`)
ok(m.builtinExecutors.every((e) => execNames.includes(e.name)), 'manifest executors contain name not in source')
ok(execNames.includes('循环'), 'source recount must include async 循环')
ok(execNames.includes('_passthrough'), 'source recount must include _passthrough')

const nodeById = new Map()
for (const n of m.nodes || []) {
  ok(!nodeById.has(n.id), `duplicate node id ${n.id}`)
  nodeById.set(n.id, n)
}
ok(m.nodes.length === coreDefs.length + (execNames.length - 1 - overlap.length) + (m.packages.flatMap((p) => p.types).filter((t, i, a) => a.indexOf(t) === i).length - coreDefs.length), `nodes count derivation mismatch: ${m.nodes.length}`)
ok(m.nodes.filter((n) => n.source === 'builtin-core-def').length === coreDefs.length, `core def count mismatch: ${m.nodes.filter((n) => n.source === 'builtin-core-def').length} vs ${coreDefs.length}`)
ok(new Set(m.nodes.map((n) => n.type)).size === m.nodes.length, 'duplicate node types in nodes[]')

// 基线清单是 A01 历史快照：清单项必须全部仍在源码中，后续新增包/工作流记为漂移而不判红
const manifestPkgPaths = new Set(m.packages.map((x) => x.path))
ok(m.packages.length === manifestPkgPaths.size, 'duplicate package path in manifest')
for (const p of m.packages) {
  if (isEnvOnly(p.path) && !fs.existsSync(resolveManifestPath(p.path))) {
    envAbsent.push(p.path)
    continue
  }
  ok(expectedPkgPaths.has(p.path), `package path not in scanned set: ${p.path}`)
}
const addedPkgPaths = [...expectedPkgPaths].filter((p) => !manifestPkgPaths.has(p))

const sourceWfPaths = new Set([...pkgWfFiles, ...userWfFiles])
const wfIds = new Set(m.workflows.map((w) => w.id))
ok(wfIds.size === m.workflows.length, 'duplicate workflow ids')
const baselineUserWfPaths = new Set(userWfFiles.map((p) => p.replace(/^.*?\.aziya[\\/]workflows[\\/]/, '~/.aziya/workflows/')))
for (const w of m.workflows) {
  if (isEnvOnly(w.path) && !fs.existsSync(resolveManifestPath(w.path))) {
    envAbsent.push(w.path)
    continue
  }
  if (w.path.startsWith('~/.aziya/workflows/')) ok(baselineUserWfPaths.has(w.path), `baseline user workflow path missing: ${w.path}`)
  else if (w.path.startsWith('node-packages/')) ok(sourceWfPaths.has(w.path), `baseline package workflow path missing: ${w.path}`)
}
ok(m.workflows.filter((w) => w.source === 'a00-baseline').length === baselineWfCount, 'a00 baseline workflow count mismatch')
const addedWfCount = Math.max(0, sourceWfPaths.size - m.workflows.filter((w) => w.source !== 'a00-baseline').length)

const allItems = [...m.nodes, ...m.packages, ...m.workflows, ...m.semanticCases, ...m.cancelCases, ...m.progressCases, ...m.errorCases, ...m.layoutCases]
for (const it of allItems) {
  ok(typeof it.wip === 'boolean', `item missing wip boolean: ${it.id}`)
  ok(typeof it.usable === 'boolean', `item missing usable boolean: ${it.id}`)
  ok(typeof it.gapReason === 'string', `item missing gapReason string: ${it.id}`)
  if (it.usable) ok(it.gapReason === '', `usable item has gapReason: ${it.id}: ${it.gapReason}`)
  else ok(it.gapReason.length > 0, `unusable item missing gapReason: ${it.id}`)
  ok(!(it.usable && it.wip), `wip item must not be usable: ${it.id}`)
}

// cases
const bySem = {}
for (const c of m.semanticCases) (bySem[c.semantic] ||= []).push(c)
for (const s of ['cache', 'bypass', 'mute', 'freeze', 'required', 'errorStop', 'partial']) ok((bySem[s] || []).length >= 2, `semantic ${s} needs >=2 cases, got ${(bySem[s] || []).length}`)
ok(m.semanticCases.length >= 14, `semanticCases >=14 expected, got ${m.semanticCases.length}`)
ok(m.cancelCases.length >= 2, 'cancelCases >=2')
ok(m.progressCases.length >= 2, 'progressCases >=2')
ok(m.errorCases.length >= 3, 'errorCases >=3')
ok(m.layoutCases.length >= 2, 'layoutCases >=2')
for (const c of [...m.semanticCases, ...m.cancelCases, ...m.progressCases, ...m.errorCases, ...m.layoutCases]) {
  ok(typeof c.id === 'string' && c.id.length > 0, 'case missing id')
  ok(typeof c.title === 'string' && c.title.length > 0, `case missing title: ${c.id}`)
  ok(c.expect && typeof c.expect === 'object', `case missing expect: ${c.id}`)
}

// gaps coverage
ok(g.schema === 'aziya-baseline-gaps/v1', 'gaps schema mismatch')
ok(Array.isArray(g.gaps) && g.gaps.length === g.summary.total, 'gaps summary.total mismatch')
for (const n of m.nodes.filter((x) => !x.usable)) ok(g.gaps.some((x) => x.target === `node:${n.type}`), `gaps missing unusable node target: node:${n.type}`)
for (const p of m.packages.filter((x) => !x.usable)) ok(g.gaps.some((x) => x.target === `package:${p.id}`), `gaps missing unusable package target: package:${p.id}`)
const TARGET_COUNT = { nodes: 20, workflows: 10, packages: 30 }
for (const t of ['nodes', 'workflows', 'packages']) {
  const cur = t === 'nodes' ? m.nodes.filter((n) => n.usable && !n.wip).length
    : t === 'workflows' ? m.workflows.filter((w) => w.usable && !w.wip).length
      : m.packages.filter((p) => p.usable && !p.wip && p.kind !== 'template').length
  if (cur < TARGET_COUNT[t]) {
    ok(g.gaps.some((x) => x.id === `gap-target-${t}`), `missing target gap gap-target-${t} (current=${cur})`)
  }
}

// summary consistency
ok(m.summary.nodes === m.nodes.length, 'summary.nodes mismatch')
ok(m.summary.nodesUsable === m.nodes.filter((n) => n.usable && !n.wip).length, 'summary.nodesUsable mismatch')
ok(m.summary.packages === m.packages.length, 'summary.packages mismatch')
ok(m.summary.workflows === m.workflows.length, 'summary.workflows mismatch')
ok(m.summary.workflowsUsable === m.workflows.filter((w) => w.usable && !w.wip).length, 'summary.workflowsUsable mismatch')
ok(m.summary.builtinExecutors === m.builtinExecutors.length, 'summary.builtinExecutors mismatch')
ok(m.summary.semanticCases === m.semanticCases.length, 'summary.semanticCases mismatch')

// evidence template sections
for (const key of ['before 失败证据', 'after 通过证据', '8201 PID', '未验证项', '子任务返回 JSON']) ok(tpl.includes(key), `evidence template missing section: ${key}`)

// WIP untouched (git working tree) —— 包内契约副本不在保护范围内：R7 要求每份包内 PACKAGE-CONTRACT.md 与主契约逐字一致，改主契约必然要刷新它们（否则仓内副本陈旧，contract-template-packaging 判红）；用户的 WIP 业务文件仍然一个字节都不许动。
try {
  const out = execFileSync('git', ['status', '--porcelain', '--', 'node-packages/registry.json', 'node-packages/workbuddy-workflow/index.mjs', 'node-packages/workbuddy-workflow/package.json', 'node-packages/workbuddy-workflow/workflows', 'src/node-chip-progress.test.ts', 'src/node-alpha-node-layout-fix.css'], { cwd: ROOT, encoding: 'utf8' }).trim()
  ok(out === '', `WIP path modified:\n${out}`)
} catch (e) {
  fails.push(`git status check failed: ${e.message}`)
}

if (fails.length) {
  console.log('FAIL\n' + fails.join('\n'))
  process.exit(1)
}
console.log('PASS')
console.log(`nodes=${m.nodes.length} (usable=${m.summary.nodesUsable}) executors=${m.builtinExecutors.length} coreDefs=${coreDefs.length}`)
console.log(`packages=${m.packages.length} (registered=${m.packages.filter((p) => p.registered).length}, usable=${m.summary.packagesUsable})`)
console.log(`workflows=${m.workflows.length} (user=${userWfFiles.length}, userUsable=${m.summary.userWorkflowsUsable}, usable=${m.summary.workflowsUsable})`)
console.log(`cases semantic=${m.semanticCases.length} cancel=${m.cancelCases.length} progress=${m.progressCases.length} error=${m.errorCases.length} layout=${m.layoutCases.length}`)
console.log(`gaps=${g.gaps.length} wip=${m.wip.length}`)
console.log(`envAbsent=${envAbsent.length}${envAbsent.length ? '（本机可选夹具未在场：node-packages/example-node 与 ~/.aziya/workflows/*；在场时逐条复核）' : ''}`)
console.log(`drift added packages=${addedPkgPaths.length}${addedPkgPaths.length ? ' (' + addedPkgPaths.join(', ') + ')' : ''} workflows>=${addedWfCount}`)
