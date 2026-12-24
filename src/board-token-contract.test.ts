import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract } from './shell-package-contract.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function makePackage(id: string, index: string, extra: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'azpkg-'))
  const dir = path.join(root, id)
  mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: ['x.demo'], workflows: ['workflows/demo.json'], permissions: [],
  }))
  writeFileSync(path.join(dir, 'index.mjs'), index)
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
  writeFileSync(path.join(dir, 'workflows/demo.json'), JSON.stringify({ page: 'demo', nodes: [{ id: 'n1', type: 'x.demo' }], edges: [] }))
  for (const [rel, content] of Object.entries(extra)) {
    const full = path.join(dir, rel)
    mkdirSync(path.dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
  dirs.push(root)
  return dir
}

const CLEAN = "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n"

describe('DS-03 外观 token 归壳：包不得自造 CSS 变量', () => {
  it('正例：只消费壳 token，不自定义 → 不判 DS-03', () => {
    const index = CLEAN + "export const CSS = ':root{color:var(--an-card);gap:var(--an-space-2)}'\n"
    const result = checkPackageContract(makePackage('ds3-ok', index))
    expect(result.errors.some((e) => e.startsWith('DS-03'))).toBe(false)
    expect(result.ok).toBe(true)
  })

  it('反例：在 index.mjs 的 CSS 字符串里定义私有 token → 判红', () => {
    const index = CLEAN + "export const CSS = ':root{--azb-head-h:28px;color:var(--azb-head-h)}'\n"
    const result = checkPackageContract(makePackage('ds3-bad', index))
    expect(result.errors.some((e) => e.startsWith('DS-03') && e.includes('--azb-head-h'))).toBe(true)
  })

  it('反例：vendor 子目录里的私有 token 也判红（无 vendor 豁免）', () => {
    const result = checkPackageContract(makePackage('ds3-vendor', CLEAN, {
      'nodes/x/lib/vendor/board-style.mjs': "export const CSS=':root{--azb-gap:6px}'\n",
    }))
    expect(result.errors.some((e) => e.startsWith('DS-03'))).toBe(true)
  })

  it('正例：--panel/--field 是壳桥接别名，包只读不定义 → 不误伤', () => {
    const index = CLEAN + "export const CSS = '.x{background:var(--panel);color:var(--fg)}'\n"
    const result = checkPackageContract(makePackage('ds3-compat', index))
    expect(result.errors.some((e) => e.startsWith('DS-03'))).toBe(false)
  })

  it('正例：消费未定义的悬空 token 本期不拦（只禁定义）', () => {
    const index = CLEAN + "export const CSS = '.x{color:var(--an-text)}'\n"
    const result = checkPackageContract(makePackage('ds3-dangling', index))
    expect(result.errors.some((e) => e.startsWith('DS-03'))).toBe(false)
  })

  it('反例：包内定义 --an-* 壳前缀 token 也判红（T05 封堵不再放行）', () => {
    const index = CLEAN + "export const CSS = ':root{--an-btn-radius:4px;color:var(--an-btn-radius)}'\n"
    const result = checkPackageContract(makePackage('ds3-an-def', index))
    expect(result.errors.some((e) => e.startsWith('DS-03') && e.includes('--an-btn-radius'))).toBe(true)
    expect(result.ok).toBe(false)
  })

  it('正例：只消费 var(--an-*) 壳 token 不定义 → 不判 DS-03', () => {
    const index = CLEAN + "export const CSS = '.x{color:var(--an-btn-radius);background:var(--an-card)}'\n"
    const result = checkPackageContract(makePackage('ds3-an-use', index))
    expect(result.errors.some((e) => e.startsWith('DS-03'))).toBe(false)
  })

  it('正例：BEM 类名后缀 --mod 后跟伪类不是 token 定义，不误伤', () => {
    const index = CLEAN + "export const CSS = '.btn--primary:hover{color:var(--an-primary)}.azb__ui-btn--ico:focus{outline:0}'\n"
    const result = checkPackageContract(makePackage('ds3-bem', index))
    expect(result.errors.some((e) => e.startsWith('DS-03'))).toBe(false)
  })
})
