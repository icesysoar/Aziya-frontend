import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CATEGORIES,
  verifyConvergence,
  type AuditHit,
  type AuditResult,
  type CategoryAudit,
  type ControlCategory,
  type ConvergenceResult,
} from '../scripts/audit-app-controls.ts'

/* T10：verifyConvergence(before, after) 正反例。
 * 收敛判据：before/after 扫描 .vue 集合一致，且 after 四类均 variants===1、bypassVariants===0，
 * 并且 after.bypasses 总数为 0；before 各类只记录真实值，不要求 before 变体数 > 1。 */

const REPO = process.cwd()
const SCRIPT = path.join(REPO, 'scripts', 'audit-app-controls.ts')

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

interface CatSpec {
  variants?: number
  bypassVariants?: number
  variantIds?: string[]
  bypassVariantIds?: string[]
}

type CatInput = CatSpec | 'MISSING'

function makeCat(spec: CatSpec = {}): CategoryAudit {
  const variants = spec.variants ?? 1
  const bypassVariants = spec.bypassVariants ?? 0
  const variantIds = spec.variantIds ?? (variants > 0 ? ['shell', ...Array.from({ length: variants - 1 }, (_, i) => `v${i + 1}`)].slice(0, variants) : [])
  const bypassVariantIds = spec.bypassVariantIds ?? Array.from({ length: bypassVariants }, (_, i) => `bypass${i + 1}`)
  return {
    variants,
    variantIds,
    bypassVariants,
    bypassVariantIds,
    lines: [],
    bypassLinesByFile: {},
    shellLines: [],
    hits: [],
  }
}

function makeHit(n: number): AuditHit {
  return { file: 'a/Board.vue', line: n, category: 'button', variant: `b${n}`, bypass: true, tag: 'button', evidence: 'synthetic' }
}

function makeResult(
  spec: {
    scanned?: string[]
    cats?: Partial<Record<ControlCategory, CatInput>>
    /** 不传时由各类 bypassVariants 推导；显式传数值用于构造「类别干净但 bypasses 非空」的反例 */
    bypassCount?: number
  } = {},
): AuditResult {
  const scanned = spec.scanned ?? ['a/Board.vue', 'b/Node.vue']
  const categories = {} as Record<ControlCategory, CategoryAudit>
  for (const cat of CATEGORIES) {
    const s = spec.cats?.[cat]
    if (s === 'MISSING') continue
    categories[cat] = makeCat(s)
  }
  const derivedBypass = CATEGORIES.reduce((n, c) => n + (categories[c]?.bypassVariants ?? 0), 0)
  const bypassCount = spec.bypassCount ?? derivedBypass
  const bypasses = Array.from({ length: bypassCount }, (_, i) => makeHit(i + 1))
  const totalVariants = CATEGORIES.reduce((n, c) => n + (categories[c]?.variants ?? 0), 0)
  const totalBypassVariants = CATEGORIES.reduce((n, c) => n + (categories[c]?.bypassVariants ?? 0), 0)
  return {
    root: 'synth',
    rootAbs: path.resolve('synth'),
    scanned,
    categories,
    bypasses,
    shellHits: [],
    summary: {
      scannedFiles: scanned.length,
      filesWithHits: bypassCount > 0 ? 1 : 0,
      filesWithBypass: bypassCount > 0 ? 1 : 0,
      totalVariants,
      totalBypassVariants,
      totalHits: bypassCount,
      totalShellHits: 0,
      totalBypassHits: bypassCount,
      byCategory: {} as AuditResult['summary']['byCategory'],
    },
  }
}

/** 与 T0 实测一致的 before 形态：dropdown 已是 shell=1，其余三类多套自绘变体 */
function realBefore(): AuditResult {
  return makeResult({
    cats: {
      dropdown: { variants: 1, bypassVariants: 0, variantIds: ['shell'] },
      output: { variants: 1, bypassVariants: 1, variantIds: ['llm-board__output'], bypassVariantIds: ['llm-board__output'] },
      button: { variants: 7, bypassVariants: 6 },
      popover: { variants: 7, bypassVariants: 7 },
    },
    bypassCount: 34,
  })
}

function convergedAfter(): AuditResult {
  return makeResult({
    cats: {
      dropdown: { variants: 1, bypassVariants: 0, variantIds: ['shell'] },
      output: { variants: 1, bypassVariants: 0, variantIds: ['shell'] },
      button: { variants: 1, bypassVariants: 0, variantIds: ['shell'] },
      popover: { variants: 1, bypassVariants: 0, variantIds: ['shell'] },
    },
    bypassCount: 0,
  })
}

function expectFailWith(result: ConvergenceResult, fragment: string): void {
  expect(result.ok).toBe(false)
  expect(result.issues.some((i) => i.includes(fragment)), `issues=${JSON.stringify(result.issues)} 应包含 ${fragment}`).toBe(true)
}

describe('verifyConvergence：收敛成功正例', () => {
  it('before 真实形态（dropdown=1 不要求 >1）→ after 四类全 1/0，ok=true 且 before 值原样记录', () => {
    const before = realBefore()
    const after = convergedAfter()
    const res = verifyConvergence(before, after)
    expect(res.ok).toBe(true)
    expect(res.issues).toEqual([])
    expect(res.sameScannedFiles).toBe(true)
    expect(res.categories.dropdown).toMatchObject({
      beforeVariants: 1,
      afterVariants: 1,
      beforeBypassVariants: 0,
      afterBypassVariants: 0,
      converged: true,
    })
    expect(res.categories.output).toMatchObject({
      beforeVariants: 1,
      afterVariants: 1,
      beforeBypassVariants: 1,
      afterBypassVariants: 0,
      beforeBypassVariantIds: ['llm-board__output'],
      converged: true,
    })
    expect(res.categories.button).toMatchObject({
      beforeVariants: 7,
      afterVariants: 1,
      beforeBypassVariants: 6,
      afterBypassVariants: 0,
      converged: true,
    })
    expect(res.categories.popover).toMatchObject({
      beforeVariants: 7,
      afterVariants: 1,
      beforeBypassVariants: 7,
      afterBypassVariants: 0,
      converged: true,
    })
    expect(res.totals.before.totalVariants).toBe(16)
    expect(res.totals.before.totalBypassVariants).toBe(14)
    expect(res.totals.after.totalVariants).toBe(4)
    expect(res.totals.after.totalBypassVariants).toBe(0)
    expect(res.bypassesBefore).toBe(34)
    expect(res.bypassesAfter).toBe(0)
  })

  it('scanned 顺序不同但集合一致，仍判收敛', () => {
    const before = realBefore()
    const after = convergedAfter()
    after.scanned = [...after.scanned].reverse()
    const res = verifyConvergence(before, after)
    expect(res.ok).toBe(true)
    expect(res.sameScannedFiles).toBe(true)
  })

  it('四类缺少 bypassVariantIds 时按 bypassVariants 数值判定，不受附带字段影响', () => {
    const after = convergedAfter()
    after.categories.button = makeCat({ variants: 1, bypassVariants: 0, variantIds: ['shell'] })
    const res = verifyConvergence(realBefore(), after)
    expect(res.ok).toBe(true)
  })
})

describe('verifyConvergence：未收敛反例', () => {
  it('after 某类变体数 > 1（bypass=0）→ ok=false 并指明类别与数值', () => {
    const after = convergedAfter()
    after.categories.button = makeCat({ variants: 2, bypassVariants: 0 })
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, 'button')
    expect(res.issues.some((i) => i.includes('after.variants=2'))).toBe(true)
    expect(res.categories.button.converged).toBe(false)
    expect(res.categories.button.afterVariants).toBe(2)
    expect(res.categories.dropdown.converged).toBe(true)
  })

  it('after 某类 bypassVariants > 0 → ok=false（即使变体数仍为 1）', () => {
    const after = convergedAfter()
    after.categories.popover = makeCat({ variants: 1, bypassVariants: 1 })
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, 'popover')
    expect(res.issues.some((i) => i.includes('after.bypassVariants=1'))).toBe(true)
    expect(res.categories.popover.converged).toBe(false)
  })

  it('after 变体数 0（类别无任何命中）也不算收敛', () => {
    const after = convergedAfter()
    after.categories.output = makeCat({ variants: 0, bypassVariants: 0, variantIds: [] })
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, 'output')
    expect(res.categories.output.converged).toBe(false)
  })

  it('四类均 1/0 但 after.bypasses 非空 → ok=false', () => {
    const after = convergedAfter()
    after.bypasses = [makeHit(9)]
    // 故意保持各类 bypassVariants=0，验证 bypasses 总数闸独立生效
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, 'after.bypasses')
    expect(res.bypassesAfter).toBe(1)
    expect(CATEGORIES.every((c) => res.categories[c].converged)).toBe(true)
  })

  it('after 缺少 bypasses 数组 → ok=false', () => {
    const after = convergedAfter()
    ;(after as unknown as { bypasses?: unknown }).bypasses = undefined
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, 'bypasses')
  })
})

describe('verifyConvergence：扫描文件集合与类别完整性反例', () => {
  it('after 扫描文件集合与 before 不同（多一个文件）→ ok=false 并列出差异', () => {
    const after = convergedAfter()
    after.scanned = [...after.scanned, 'c/Extra.vue']
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, '集合不一致')
    expect(res.sameScannedFiles).toBe(false)
    expect(res.issues.some((i) => i.includes('仅 after 有: c/Extra.vue'))).toBe(true)
  })

  it('after 扫描文件集合与 before 不同（同名数但换了一个文件）→ ok=false', () => {
    const after = convergedAfter()
    after.scanned = ['a/Board.vue', 'b/Other.vue']
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, '集合不一致')
    expect(res.sameScannedFiles).toBe(false)
    expect(res.issues.some((i) => i.includes('仅 before 有: b/Node.vue'))).toBe(true)
    expect(res.issues.some((i) => i.includes('仅 after 有: b/Other.vue'))).toBe(true)
    expect(res.scannedBefore).toEqual(['a/Board.vue', 'b/Node.vue'])
    expect(res.scannedAfter).toEqual(['a/Board.vue', 'b/Other.vue'])
  })

  it('after 缺少某类别（类别不足）→ ok=false 并指明缺少的类别', () => {
    const after = makeResult({
      cats: {
        dropdown: { variants: 1, bypassVariants: 0 },
        output: { variants: 1, bypassVariants: 0 },
        button: { variants: 1, bypassVariants: 0 },
        popover: 'MISSING',
      },
      bypassCount: 0,
    })
    const res = verifyConvergence(realBefore(), after)
    expectFailWith(res, 'after 缺少类别 popover')
    expect(res.categories.popover.converged).toBe(false)
    expect(res.ok).toBe(false)
  })

  it('before 缺少某类别 → ok=false 并指明缺少的类别', () => {
    const before = makeResult({
      cats: {
        dropdown: { variants: 1, bypassVariants: 0 },
        output: { variants: 1, bypassVariants: 0 },
        button: 'MISSING',
        popover: { variants: 1, bypassVariants: 0 },
      },
      bypassCount: 0,
    })
    const res = verifyConvergence(before, convergedAfter())
    expectFailWith(res, 'before 缺少类别 button')
    expect(res.ok).toBe(false)
  })
})

describe('CLI：--before-json 对比与退出码', () => {
  const SHELL_SFC =
    '<template>\n' +
    '  <div>\n' +
    '    <select class="an-select"></select>\n' +
    '    <div class="log-block-node"></div>\n' +
    '    <button class="azb__btn">ok</button>\n' +
    '    <div class="an-menu-pop"></div>\n' +
    '  </div>\n' +
    '</template>\n'

  function makeFixture(): { dir: string; beforePath: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-t10-'))
    tempDirs.push(dir)
    const pkg = path.join(dir, 'pkg')
    fs.mkdirSync(pkg, { recursive: true })
    fs.writeFileSync(path.join(pkg, 'App.vue'), SHELL_SFC)
    const beforePath = path.join(dir, 'before.json')
    const before = makeResult({
      scanned: ['App.vue'],
      cats: {
        dropdown: { variants: 1, bypassVariants: 0 },
        output: { variants: 1, bypassVariants: 1 },
        button: { variants: 3, bypassVariants: 2 },
        popover: { variants: 2, bypassVariants: 2 },
      },
    })
    fs.writeFileSync(beforePath, JSON.stringify(before))
    return { dir: pkg, beforePath }
  }

  function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: 'utf8', timeout: 30000 })
    return { status: run.status, stdout: String(run.stdout ?? ''), stderr: String(run.stderr ?? '') }
  }

  it('收敛：exit 0，stdout 为纯 JSON 的 ConvergenceResult', () => {
    const { dir, beforePath } = makeFixture()
    const run = runCli(['--root', dir, '--before-json', beforePath, '--json'])
    expect(run.status, run.stderr).toBe(0)
    const parsed = JSON.parse(run.stdout) as ConvergenceResult
    expect(parsed.ok).toBe(true)
    expect(parsed.issues).toEqual([])
    expect(parsed.bypassesAfter).toBe(0)
    expect(parsed.bypassesBefore).toBe(5)
    for (const c of CATEGORIES) {
      expect(parsed.categories[c].afterVariants, c).toBe(1)
      expect(parsed.categories[c].afterBypassVariants, c).toBe(0)
      expect(parsed.categories[c].converged, c).toBe(true)
    }
  })

  it('--verify-before 别名同样可用，非 --json 时打印人读结论', () => {
    const { dir, beforePath } = makeFixture()
    const run = runCli(['--root', dir, '--verify-before', beforePath])
    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toContain('PASS')
    expect(run.stdout).toContain('dropdown')
  })

  it('不收敛（扫描集合不同）：exit 非 0 且 stdout JSON 写明 issue', () => {
    const { dir, beforePath } = makeFixture()
    const before = JSON.parse(fs.readFileSync(beforePath, 'utf8')) as AuditResult
    before.scanned = ['Other.vue']
    fs.writeFileSync(beforePath, JSON.stringify(before))
    const run = runCli(['--root', dir, '--before-json', beforePath, '--json'])
    expect(run.status).not.toBe(0)
    const parsed = JSON.parse(run.stdout) as ConvergenceResult
    expect(parsed.ok).toBe(false)
    expect(parsed.sameScannedFiles).toBe(false)
    expect(parsed.issues.some((i) => i.includes('集合不一致'))).toBe(true)
  })

  it('before JSON 缺文件：exit 非 0 并在 stderr 报错', () => {
    const { dir } = makeFixture()
    const missing = path.join(dir, 'no-such-before.json')
    const run = runCli(['--root', dir, '--before-json', missing])
    expect(run.status).not.toBe(0)
    expect(run.stderr).toContain('读取 before JSON 失败')
  })

  it('保留原 --root --json 行为：无 before 时输出原始 AuditResult', () => {
    const { dir } = makeFixture()
    const run = runCli(['--root', dir, '--json'])
    expect(run.status, run.stderr).toBe(0)
    const parsed = JSON.parse(run.stdout) as AuditResult
    expect(parsed.scanned).toEqual(['App.vue'])
    expect(parsed.categories.button.variants).toBe(1)
    expect(parsed.categories.button.bypassVariants).toBe(0)
    expect(parsed.summary.totalBypassHits).toBe(0)
  })
})
