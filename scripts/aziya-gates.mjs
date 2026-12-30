// aziya-gates.mjs — 本地一键常驻闸：契约 / 外观 / 端口 / 槽位积木判据（正反样本单测）+ 指定包契约扫描 + 通用性判红
// 用法：node scripts/aziya-gates.mjs [--pkg=<包目录>] [--genericity[=fork|alias]]
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_URL = new URL('../src/package-genericity-cook-fixture.ts', import.meta.url).href
const ALLOWED_ALIAS_DIFF = new Set(['type', 'title', 'description', 'help'])

export const GENERICITY_GATE_FILTERS = [
  'package-genericity-scan',
  'package-genericity-cook',
  'package-genericity-gate',
]

const filters = [
  'contract-template-packaging',
  'shell-builtin-seam-t7',
  'sys-check-contributions',
  'shell-contributions-runtime',
  'node-block-catalog',
  'node-mode-slots',
  'appearance-c05a',
  'appearance-c05b',
  'ui-debt-ratchet',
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
  'hda-1to1-core',
  'hda-1to1-lock',
  'hda-1to1-params',
  'hda-1to1-typeprops',
  'hda-1to1-discovery',
  'hda-1to1-source',
  'ui-overlay-manager',
  'ui-overlay-layer',
  'houdini-parm-interface',
  'houdini-parm-interface-ui',
  'hda-parm-interface-store',
  'hda-parm-interface-route',
  'node-page-parm-unify',
  'chat-tristate-converge',
  'chat-tristate-rule',
  'chat-contract',
  'chat-migration',
  'chat-shell-asset-alias',
  'chat-adapter-workbuddy',
  'chat-adapter-deepseek',
  'chat-adapter-trae',
  'chat-adapter-evox',
  'chat-action-port',
  'scene-migration-g02',
  'chat-four-family-matrix',
  'chat-workbuddy-four-tristate',
  'chat-workbuddy-cook',
  'doc-contract-version-consistency',
  'h6-v5-drift-gate',
  'dependency-lock-guard',
  'core-file-write-guard-edge',
  'workspace-hygiene-guard',
  ...GENERICITY_GATE_FILTERS,
]

export function aliasMetadataDiff(candidate, oldDef) {
  const keys = new Set([...Object.keys(candidate), ...Object.keys(oldDef)])
  return [...keys].filter((k) => !isDeepStrictEqual(candidate[k], oldDef[k]))
}

export function makeAliasTextCandidate(oldDef) {
  return {
    ...oldDef,
    type: 'alias.text-pad-v1',
    title: '别名·文本补位（仅文案）',
    description: '与 util.text-pad 端口与执行语义完全一致的合法别名',
    help: `${oldDef.help || ''}\n\n[别名] 仅展示文案不同，真 cook 输出一致。`,
  }
}

export async function judgeGenericityCandidate(candidate, oldDef, cases, options = {}) {
  const fixture = await import(FIXTURE_URL)
  const comparison = await fixture.cookCompare(candidate, oldDef, cases, {
    family: options.family || 'text',
    executors: options.executors || {},
  })
  const metaDiff = aliasMetadataDiff(candidate, oldDef)
  const base = { ...comparison, comparison, metaDiff }
  if (!comparison.signatureEqual) {
    return { ...base, ok: false, kind: 'signature-mismatch', reason: '端口签名不同，不构成别名或分叉候选' }
  }
  if (!comparison.equivalent) {
    return { ...base, ok: false, kind: 'fork', reason: `合并等价性判红（不等价）: ${comparison.nodeA} vs ${comparison.nodeB} 真 cook 输出不等` }
  }
  const illegal = metaDiff.filter((k) => !ALLOWED_ALIAS_DIFF.has(k))
  if (illegal.length > 0) {
    return { ...base, ok: false, kind: 'semantic-drift', reason: `别名包存在非文案字段差异: ${illegal.join(',')}` }
  }
  return { ...base, ok: true, kind: 'alias', reason: '同签名且真 cook 输出一致，仅文案不同，放行' }
}

function sampleInputs(def) {
  const inputs = {}
  for (const [name, spec] of Object.entries(def.inputs || {})) {
    const type = typeof spec === 'string' ? spec : (spec?.type || 'ANY')
    if (type === 'NUMBER') inputs[name] = 12.345
    else if (type === 'JSON') inputs[name] = /ITEMS/.test(name) ? [3, 1, 3, 2] : { b: 1, a: { c: 2 } }
    else if (/DATE|^FROM$|^TO$/.test(name)) inputs[name] = '2026-01-02'
    else inputs[name] = 'Ada'
  }
  return inputs
}

export async function checkLegacyPackagesNotFlagged(catalog, options = {}) {
  const executors = options.executors || catalog.executors
  const results = []
  for (const def of Object.values(catalog.defs)) {
    const cases = [{ name: '老包自身真 cook', inputs: sampleInputs(def) }]
    const verdict = await judgeGenericityCandidate(def, def, cases, { family: 'legacy', executors })
    const errors = [...verdict.comparison.errorsA, ...verdict.comparison.errorsB]
    results.push({ type: def.type, ok: verdict.ok, errors })
  }
  return { ok: results.every((r) => r.ok && r.errors.length === 0), checked: results.length, results }
}

async function loadGenericityScenario() {
  const fixture = await import(FIXTURE_URL)
  const catalog = await fixture.loadUtilCookCatalog(path.join(ROOT, 'node-packages'))
  const oldDef = catalog.defs['util.text-pad']
  const spec = fixture.COUNTEREXAMPLE_SPECS.find((s) => s.name === 'text-case-vs-pad')
  if (!oldDef || !spec) throw new Error('通用性判红场景夹具缺失')
  return {
    catalog,
    oldDef,
    spec,
    cases: spec.cases,
    fork: fixture.makeForkTextCandidate(),
    alias: makeAliasTextCandidate(oldDef),
  }
}

export async function checkGenericitySelfCheck() {
  const { catalog, oldDef, fork, alias, cases } = await loadGenericityScenario()
  const options = { family: 'text', executors: catalog.executors }
  const forkVerdict = await judgeGenericityCandidate(fork, oldDef, cases, options)
  const aliasVerdict = await judgeGenericityCandidate(alias, oldDef, cases, options)
  const legacy = await checkLegacyPackagesNotFlagged(catalog)
  const ok = !forkVerdict.ok && forkVerdict.kind === 'fork'
    && aliasVerdict.ok && aliasVerdict.kind === 'alias'
    && legacy.ok && legacy.checked === 24
  return { ok, fork: forkVerdict, alias: aliasVerdict, legacy }
}

async function runGenericityMode(mode) {
  const { catalog, oldDef, fork, alias, cases } = await loadGenericityScenario()
  const options = { family: 'text', executors: catalog.executors }
  if (mode === 'fork' || mode === 'alias') {
    const candidate = mode === 'fork' ? fork : alias
    const verdict = await judgeGenericityCandidate(candidate, oldDef, cases, options)
    console.log(`[gate:genericity] ${verdict.ok ? '放行' : '判红'} ${verdict.kind} ${candidate.type} vs ${oldDef.type}（${verdict.reason}）`)
    return verdict.ok ? 0 : 1
  }
  const summary = await checkGenericitySelfCheck()
  console.log(`[gate:genericity] 通用性判红自检 ${summary.ok ? 'PASS' : 'FAIL'}（分叉=${summary.fork.ok ? '放行' : '判红'} 别名=${summary.alias.ok ? '放行' : '判红'} 老包=${summary.legacy.checked}/24 ${summary.legacy.ok ? '不误伤' : '误伤'}）`)
  return summary.ok ? 0 : 1
}

// ---- H5：HDA 外观档闸已迁至 src/hda-appearance-gate.ts（浏览器/Node 共用同一判定，避免渲染层引入 Node-only 脚本）----
export { checkHdaAppearanceGate, checkHdaAppearanceGateSelfCheck } from '../src/hda-appearance-gate.ts'
import { checkHdaAppearanceGateSelfCheck } from '../src/hda-appearance-gate.ts'

const isMain = process.argv[1]
  && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (isMain) {
  const genericityArg = process.argv.find((a) => a === '--genericity' || a.startsWith('--genericity='))
  if (genericityArg) {
    const mode = genericityArg.includes('=') ? genericityArg.slice('--genericity='.length) : 'selfcheck'
    process.exit(await runGenericityMode(mode))
  }
  if (process.argv.includes('--h6-v5')) {
    // 四个规范节点已迁 HDA（包内 code-specs.mjs 退役）：自检前用测试夹具（由包内子图派生的旧轨 spec）登记，壳不内置定义
    const fixtures = await import(new URL('../src/h6-test-fixtures.ts', import.meta.url).href)
    fixtures.registerH6FixtureCodeSpecs()
    const mod = await import(new URL('../src/h6-v5-drift-gate.ts', import.meta.url).href)
    const base = mod.auditH6V5Drift()
    const cases = [
      ['第5份实现', { defs: { 'acme.alt-conversation': { type: 'acme.alt-conversation', h6Canonical: 'canonical::conversation::1' } } }, 'fifth-implementation:acme.alt-conversation'],
      ['私有色值', { docs: [{ nodes: [{ id: 'n1', data: { h6Style: { color: '#abc123' } } }] }] }, 'doc-style:n1:private-color:#abc123'],
      ['实例级越权', { docs: [{ nodes: [{ id: 'n1', data: { parmInterface: { entries: { show_attach: { label: '改名' } } } } }] }] }, 'instance-parm-override:n1:entries.show_attach.label'],
      ['贝塞尔连线', { pathSamples: [{ d: 'M0,0C10,10 20,20 30,30' }] }, 'bezier-path:M0,0C10,10 20,20 30,30'],
    ]
    const verdicts = cases.map(([name, opts, expectIssue]) => {
      const issues = mod.auditH6V5Drift(opts).issues
      return { name, ok: issues.length === 1 && issues[0] === expectIssue, issues }
    })
    const ok = base.ok && verdicts.every((v) => v.ok)
    console.log(`[gate:h6-v5] 防漂移自检 ${ok ? 'PASS' : 'FAIL'}（基线 issues=${base.issues.length}；注入各判红 1=${verdicts.filter((v) => v.ok).length}/${verdicts.length}）`)
    for (const v of verdicts) console.log(`  - ${v.ok ? '判红' : '漏判'} ${v.name}: ${v.issues.join(',') || '无'}`)
    process.exit(ok ? 0 : 1)
  }
  let failed = false
  console.log(`[gate:aziya] 判据套件：${filters.length} 组（含正反样本）`)
  const run = spawnSync(process.execPath, [path.join(ROOT, 'src', 'dev-vitest-run.ts'), ...filters, '--cache=false'], { cwd: ROOT, stdio: 'inherit' })
  if (run.status !== 0) { failed = true; console.log('[gate:aziya] 判据套件 FAIL') } else console.log('[gate:aziya] 判据套件 PASS')

  // T12 防再生：单包外观红线 + 六类欠债棘轮（全仓 / 指定包），对新增违例永久判红
  const pkgArg = process.argv.find((a) => a.startsWith('--pkg='))
  const appearanceArgs = [path.join(ROOT, 'scripts', 'check-appearance.mjs')]
  if (pkgArg) appearanceArgs.push(pkgArg)
  const appearance = spawnSync(process.execPath, appearanceArgs, { cwd: ROOT, stdio: 'inherit' })
  if (appearance.status !== 0) { failed = true; console.log('[gate:aziya] appearance 防再生 FAIL') } else console.log('[gate:aziya] appearance 防再生 PASS')

  // H5：HDA 四档外观闸按档白名单判定（档内已登记放行，档外硬编码色/未登记档名/私有 CSS 变量判红）
  const hdaGate = checkHdaAppearanceGateSelfCheck()
  if (!hdaGate.ok) {
    failed = true
    console.log('[gate:hda-appearance] FAIL')
    for (const r of hdaGate.results.filter((x) => !x.ok)) console.log(`  - 漏判/误判 ${r.name}: ${r.codes.join(',') || '(空)'}`)
  } else {
    console.log(`[gate:hda-appearance] PASS（档内放行=${hdaGate.results.filter((r) => r.ok && !r.codes.length).length}；档外判红=${hdaGate.results.filter((r) => r.ok && r.codes.length).length}/${hdaGate.results.length - hdaGate.results.filter((r) => r.ok && !r.codes.length).length}）`)
  }

  const sop = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-sop.mjs')], { cwd: ROOT, stdio: 'inherit' })
  if (sop.status !== 0) { failed = true; console.log('[gate:aziya] sop 治理 FAIL') }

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
}
