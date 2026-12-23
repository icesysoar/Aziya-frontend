import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  COUNTEREXAMPLE_SPECS,
  loadUtilCookCatalog,
  makeForkTextCandidate,
  portSignature,
  type CookCase,
  type CookNodeDef,
} from './package-genericity-cook-fixture.ts'

const REPO = process.cwd()
const GATE = path.join(REPO, 'scripts', 'aziya-gates.mjs')
const ALLOWED_ALIAS_DIFF = new Set(['type', 'title', 'description', 'help'])

async function loadGate() {
  return await import('../scripts/aziya-gates.mjs')
}

type GateModule = Awaited<ReturnType<typeof loadGate>>

let gate: GateModule
let catalog: Awaited<ReturnType<typeof loadUtilCookCatalog>>
let fork: CookNodeDef
let alias: CookNodeDef
let oldDef: CookNodeDef
let cases: CookCase[]

beforeAll(async () => {
  gate = await loadGate()
  catalog = await loadUtilCookCatalog()
  fork = makeForkTextCandidate()
  oldDef = catalog.defs['util.text-pad']
  alias = gate.makeAliasTextCandidate(oldDef)
  const hit = COUNTEREXAMPLE_SPECS.find((s) => s.name === 'text-case-vs-pad')
  if (!hit) throw new Error('反例规格缺失: text-case-vs-pad')
  cases = hit.cases
})

describe('G3 通用性判红闸：分叉包判红、别名包放行、24 老包不误伤', () => {
  it('gate filters 已纳入 G1/G2 与本判据套件', () => {
    expect(gate.GENERICITY_GATE_FILTERS).toContain('package-genericity-scan')
    expect(gate.GENERICITY_GATE_FILTERS).toContain('package-genericity-cook')
    expect(gate.GENERICITY_GATE_FILTERS).toContain('package-genericity-gate')
  })

  it('别名包仅 type/title/description/help 与老包不同，端口签名完全一致', () => {
    expect(portSignature(alias)).toBe(portSignature(oldDef))
    expect(alias.title).not.toBe(oldDef.title)
    expect(alias.description).not.toBe(oldDef.description)
    expect((alias as unknown as Record<string, unknown>).help).not.toBe((oldDef as unknown as Record<string, unknown>).help)
    expect(alias.inputs).toEqual(oldDef.inputs)
    expect(alias.outputs).toEqual(oldDef.outputs)
    expect(alias.widgets).toEqual(oldDef.widgets)
    expect(alias.defaults).toEqual(oldDef.defaults)
    const a = alias as unknown as Record<string, unknown>
    const b = oldDef as unknown as Record<string, unknown>
    const diff = Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k])
    expect(diff.every((k) => ALLOWED_ALIAS_DIFF.has(k))).toBe(true)
  })

  it('分叉包判红：同签名但真 cook 输出不等，返回 ok:false', async () => {
    const verdict = await gate.judgeGenericityCandidate(fork, oldDef, cases, {
      family: 'text',
      executors: catalog.executors,
    })
    expect(verdict.signatureEqual).toBe(true)
    expect(verdict.comparison.equivalent).toBe(false)
    expect(verdict.ok).toBe(false)
    expect(verdict.kind).toBe('fork')
    expect(verdict.reason).toMatch(/不等价/)
  })

  it('别名包放行：同签名且真 cook 输出一致，返回 ok:true', async () => {
    const verdict = await gate.judgeGenericityCandidate(alias, oldDef, cases, {
      family: 'text',
      executors: catalog.executors,
    })
    expect(verdict.signatureEqual).toBe(true)
    expect(verdict.comparison.equivalent).toBe(true)
    expect(verdict.ok).toBe(true)
    expect(verdict.kind).toBe('alias')
  })

  it('24 个 util 老包不会被误判红', async () => {
    const legacy = await gate.checkLegacyPackagesNotFlagged(catalog)
    expect(legacy.checked).toBe(24)
    expect(legacy.ok).toBe(true)
    expect(legacy.results.every((r) => r.ok && r.errors.length === 0)).toBe(true)
  })

  it('自检判据成立：分叉判红、别名放行、老包 24/24 放行', async () => {
    const summary = await gate.checkGenericitySelfCheck()
    expect(summary.ok).toBe(true)
    expect(summary.fork.ok).toBe(false)
    expect(summary.alias.ok).toBe(true)
    expect(summary.legacy.checked).toBe(24)
    expect(summary.legacy.ok).toBe(true)
  })

  it('CLI 退出码：分叉包 exit 1、别名包 exit 0、自检 exit 0', () => {
    const forkRun = spawnSync(process.execPath, [GATE, '--genericity=fork'], { cwd: REPO, stdio: 'inherit' })
    expect(forkRun.status).toBe(1)
    const aliasRun = spawnSync(process.execPath, [GATE, '--genericity=alias'], { cwd: REPO, stdio: 'inherit' })
    expect(aliasRun.status).toBe(0)
    const selfRun = spawnSync(process.execPath, [GATE, '--genericity'], { cwd: REPO, stdio: 'inherit' })
    expect(selfRun.status).toBe(0)
  })
})
