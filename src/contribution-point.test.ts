import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract } from './shell-package-contract.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function makePackage(id: string, index: string): string {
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
  dirs.push(root)
  return dir
}

const CLEAN = "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n"

describe('CP-01 固定槽位：包不得自造菜单', () => {
  it('正例：不造菜单的包通过静态判据', () => {
    const result = checkPackageContract(makePackage('cp-ok', CLEAN))
    expect(result.ok).toBe(true)
    expect(result.errors.some((error) => error.startsWith('CP-01'))).toBe(false)
  })

  it('反例：包内 class 含 menu 的自造菜单被判红', () => {
    const bad = CLEAN + "ctx.h('ul', { class: 'my-own-context-menu' })\n"
    const result = checkPackageContract(makePackage('cp-bad', bad))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.startsWith('CP-01'))).toBe(true)
  })

  it('反例：包内 contextmenu 事件监听被判红', () => {
    const bad = CLEAN + "addEventListener('contextmenu', () => {})\n"
    const result = checkPackageContract(makePackage('cp-evt', bad))
    expect(result.errors.some((error) => error.startsWith('CP-01'))).toBe(true)
  })
})
