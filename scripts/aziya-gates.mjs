// aziya-gates.mjs — 本地一键常驻闸：契约 / 外观 / 端口 / 槽位积木判据（正反样本单测）+ 指定包契约扫描 + 通用性判红
// 用法：node scripts/aziya-gates.mjs [--pkg=<包目录>] [--genericity[=fork|alias]]
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import {
  HDA_METRIC_WHITELIST, HDA_SEMANTIC_TOKEN_ROLES, HDA_SHARED_SEMANTIC_TOKENS,
  getHdaAppearanceProfile, isAllowedHdaMetric, isAllowedHdaPanelVariant,
  isHdaAppearanceProfileId, loadDshProfile, resolveHdaSemanticToken,
  validateHdaAppearanceProfile,
} from '../src/hda-appearance-registry.ts'
import { isRawColorValue, isShellTokenColor } from '../src/node-appearance-contract.ts'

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

// ---- H5：HDA 外观档闸（按档白名单放行 / 档外三类判红） ----
// 口径唯一真源：src/hda-appearance-registry.ts（H1 四档闭表 + 度量/语义/变体白名单、H2 DSH 原版映射与原生控件例外）
// 与既有 check-appearance.mjs（节点包 DS-01/02/03 + R13 + 欠债棘轮）互补：既有判据逐字节不动，本闸只管 HDA 档声明。
const PRIVATE_VAR_RE = /^var\((--[a-zA-Z0-9-]+)\)$/

function hdaProfileWhitelist(profileId) {
  const dsh = loadDshProfile()
  const profile = profileId === 'dsh' ? dsh : getHdaAppearanceProfile(profileId)
  if (!profile) return null
  const shellTokens = new Set([
    ...Object.values(HDA_SHARED_SEMANTIC_TOKENS),
    ...Object.values(profile.semanticTokens),
    ...HDA_METRIC_WHITELIST.tokens.map((t) => `var(${t})`),
  ])
  const privateNames = new Map()
  if (profileId === 'dsh') {
    for (const [name, target] of Object.entries(dsh.tokenMap)) {
      privateNames.set(name, target)
      shellTokens.add(target)
    }
    for (const [name, target] of Object.entries(dsh.originalMetrics)) {
      privateNames.set(name, target)
      shellTokens.add(target)
    }
  }
  return { profile, shellTokens, privateNames }
}

/**
 * 纯判定函数：按 HDA 外观档白名单审一组外观声明，不改入参、零 IO。
 * 输入：{ profileId: string, declarations?: Array<{
 *   kind: 'color'|'private-var'|'metric'|'semantic'|'panel-variant'|'native-control',
 *   ...字段, where?: string
 * }> }
 * 输出：{ ok, profileId, registered, allow: string[], violations: Array<{code, message, where}>, counts }
 * 档外三类负例：UNREGISTERED_PROFILE / RAW_COLOR / PRIVATE_VAR，一律判红。
 */
export function checkHdaAppearanceGate(candidate) {
  const input = candidate && typeof candidate === 'object' ? candidate : {}
  const profileId = input.profileId
  const declarations = Array.isArray(input.declarations) ? input.declarations : []
  const violations = []
  const allow = []
  const add = (code, message, where) => violations.push({ code, message, where: where ? String(where) : '' })

  const registered = isHdaAppearanceProfileId(profileId)
  if (!registered) {
    add('UNREGISTERED_PROFILE', `未登记档名：${String(profileId)}（H1 四档闭表：dsh/workbuddy/evox/trae）`)
    for (const d of declarations) {
      add('OUT_OF_PROFILE', `未登记档名 ${String(profileId)} 下的一切外观声明档外判红：${String(d?.kind || '?')}`, d?.where)
    }
    return {
      ok: false, profileId: String(profileId), registered: false, allow, violations,
      counts: { allowed: 0, rejected: violations.length, byCode: { UNREGISTERED_PROFILE: 1 } },
    }
  }

  const wl = hdaProfileWhitelist(profileId)
  const profileErrors = validateHdaAppearanceProfile(wl.profile)
  for (const e of profileErrors) add('PROFILE_INVALID', `${profileId} 档描述符越权：${e}`)

  for (const d of declarations) {
    const where = d?.where || ''
    const kind = String(d?.kind || '')
    const label = where ? `${where} ` : ''
    if (kind === 'native-control') {
      const scope = profileId === 'dsh' ? loadDshProfile().nativeControlExceptions[d?.node] : undefined
      const ok = !!scope
        && scope.renderAlias === d?.renderAlias
        && scope.components.includes(d?.component)
        && scope.tags.includes(d?.tag)
      if (ok) allow.push(`${label}原生控件例外 ${d.node}/${d.component}/${d.renderAlias}('${d.tag}')`)
      else add('NATIVE_CONTROL_OUT_OF_PROFILE', `${label}裸原生控件 ${String(d?.renderAlias || 'h')}('${String(d?.tag)}') 不在 ${profileId} 档已登记例外内`, where)
      continue
    }
    if (kind === 'private-var') {
      const name = String(d?.name || '')
      const target = wl.privateNames.get(name)
      const mappedTo = d?.mappedTo === undefined ? target : d.mappedTo
      const ok = name.startsWith('--') && target && mappedTo === target && wl.shellTokens.has(target)
      if (ok) allow.push(`${label}档内已登记私有变量 ${name} → ${target}`)
      else add('PRIVATE_VAR', `${label}档外私有 CSS 变量 ${name || '(空)'}（${profileId} 档未登记映射到壳 --an-* token）`, where)
      continue
    }
    if (kind === 'metric') {
      const key = String(d?.key || '')
      const value = d?.value
      const enums = HDA_METRIC_WHITELIST.enums[key]
      const ok = isAllowedHdaMetric(key, value)
        && (enums ? enums.includes(value) : wl.shellTokens.has(value))
      if (ok) allow.push(`${label}档内白名单度量 ${key}=${value}`)
      else add('METRIC_OUT_OF_PROFILE', `${label}度量越权 ${key}=${String(value)}（只认 H1 度量白名单与 ${profileId} 档已登记壳 token）`, where)
      continue
    }
    if (kind === 'semantic') {
      const role = String(d?.role || '')
      const expected = resolveHdaSemanticToken(profileId, role)
      const value = d?.value
      if (HDA_SEMANTIC_TOKEN_ROLES.includes(role) && expected !== null && value === expected) {
        allow.push(`${label}档内语义 token ${role}=${value}`)
      } else if (typeof value === 'string' && !value.startsWith('var(') && isRawColorValue(value)) {
        add('RAW_COLOR', `${label}语义角色 ${role} 出现硬编码颜色/裸色值 ${JSON.stringify(value)}`, where)
      } else {
        add('SEMANTIC_OUT_OF_PROFILE', `${label}语义角色 ${role}=${String(value)} 不是 ${profileId} 档登记的壳语义 token`, where)
      }
      continue
    }
    if (kind === 'panel-variant') {
      const variant = String(d?.variant || '')
      if (isAllowedHdaPanelVariant(variant) && wl.profile.panelVariants.includes(variant)) {
        allow.push(`${label}档内面板变体 ${variant}`)
      } else {
        add('PANEL_VARIANT_OUT_OF_PROFILE', `${label}面板变体 ${variant} 不在 ${profileId} 档已登记白名单内`, where)
      }
      continue
    }
    if (kind === 'color') {
      const value = d?.value
      if (isShellTokenColor(value) && wl.shellTokens.has(value)) {
        allow.push(`${label}档内壳语义色 ${value}`)
      } else if (typeof value === 'string' && PRIVATE_VAR_RE.test(value.trim())) {
        add('PRIVATE_VAR', `${label}档外私有 CSS 变量 ${value}（未登记到 ${profileId} 档壳语义 token）`, where)
      } else {
        add('RAW_COLOR', `${label}硬编码颜色/裸色值 ${JSON.stringify(value)}（颜色归壳，禁止写死色值）`, where)
      }
      continue
    }
    add('UNKNOWN_DECLARATION', `${label}未知外观声明类型 ${kind}`, where)
  }

  const byCode = {}
  for (const v of violations) byCode[v.code] = (byCode[v.code] || 0) + 1
  return {
    ok: violations.length === 0,
    profileId: String(profileId),
    registered: true,
    allow,
    violations,
    counts: { allowed: allow.length, rejected: violations.length, byCode },
  }
}

/** gate 主链自检：四档白名单放行 + 三类档外负例判红（真实输入不经文件 IO，确定性） */
export function checkHdaAppearanceGateSelfCheck() {
  const dsh = loadDshProfile()
  const cases = []
  for (const id of ['dsh', 'workbuddy', 'evox', 'trae']) {
    const p = dsh.id === id ? dsh : getHdaAppearanceProfile(id)
    cases.push({
      name: `档内放行:${id}`,
      expectOk: true,
      candidate: {
        profileId: id,
        declarations: [
          { kind: 'semantic', role: 'accent', value: p.accentToken },
          { kind: 'metric', key: 'density', value: 'normal' },
          { kind: 'panel-variant', variant: p.panelVariants[0] },
        ],
      },
    })
  }
  cases.push({
    name: '档内放行:DSH 原生控件例外 + 原版度量/语义 token 映射',
    expectOk: true,
    candidate: {
      profileId: 'dsh',
      declarations: [
        { kind: 'native-control', node: 'dsh.start', component: 'dshStart__TimelineAnnotations', renderAlias: '_dshH', tag: 'textarea' },
        { kind: 'private-var', name: '--dsh-chat-flow-gap', value: '12px', mappedTo: dsh.originalMetrics['--dsh-chat-flow-gap'] },
        { kind: 'private-var', name: '--dsw-alias-bg-base', mappedTo: dsh.tokenMap['--dsw-alias-bg-base'] },
      ],
    },
  })
  cases.push({
    name: '判红①:档外硬编码色值',
    expectOk: false, expectCode: 'RAW_COLOR',
    candidate: { profileId: 'dsh', declarations: [{ kind: 'color', value: 'rgb(240,240,240)' }] },
  })
  cases.push({
    name: '判红②:未登记档名',
    expectOk: false, expectCode: 'UNREGISTERED_PROFILE',
    candidate: { profileId: 'fifth', declarations: [] },
  })
  cases.push({
    name: '判红③:档外私有 CSS 变量',
    expectOk: false, expectCode: 'PRIVATE_VAR',
    candidate: { profileId: 'workbuddy', declarations: [{ kind: 'private-var', name: '--dsw-alias-bg-base', mappedTo: 'var(--an-card)' }] },
  })
  cases.push({
    name: '判红:档外原生控件例外',
    expectOk: false, expectCode: 'NATIVE_CONTROL_OUT_OF_PROFILE',
    candidate: {
      profileId: 'trae',
      declarations: [{ kind: 'native-control', node: 'dsh.start', component: 'dshStart__TimelineAnnotations', renderAlias: '_dshH', tag: 'textarea' }],
    },
  })
  const results = cases.map((c) => {
    const verdict = checkHdaAppearanceGate(c.candidate)
    const codes = verdict.violations.map((v) => v.code)
    const ok = verdict.ok === c.expectOk && (!c.expectCode || codes.includes(c.expectCode))
    return { name: c.name, ok, codes }
  })
  return { ok: results.every((r) => r.ok), results }
}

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
