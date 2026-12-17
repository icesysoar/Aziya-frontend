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
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-10\n')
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

describe('vendor/ 不再是判据盲区：塞进 vendor 的违规必须照常判红', () => {
  it('正例：vendor 里干净源码不判红', () => {
    const result = checkPackageContract(makePackage('vg-ok', CLEAN, {
      'vendor/util.mjs': 'export const add = (a, b) => a + b\n',
    }))
    expect(result.ok).toBe(true)
  })

  it('DS-01：vendor 里的硬编码色值判红', () => {
    const result = checkPackageContract(makePackage('vg-hex', CLEAN, {
      'vendor/board-style.mjs': 'export const css = "color:#fafafa"\n',
    }))
    expect(result.errors.some((e) => e.startsWith('DS-01') && e.includes('vendor/') && e.includes('#fafafa'))).toBe(true)
  })

  it('DS-02：vendor 里的自带 CSS 判红', () => {
    const result = checkPackageContract(makePackage('vg-css', CLEAN, {
      'vendor/panel.css': 'body{color:red}\n',
    }))
    expect(result.errors.some((e) => e.startsWith('DS-02') && e.includes('vendor/panel.css'))).toBe(true)
  })

  it('§8.6：vendor 里写死的白底白字给出警告', () => {
    const result = checkPackageContract(makePackage('vg-bg', CLEAN, {
      'vendor/board.mjs': 'export const s = "background:#fff"\n',
    }))
    expect(result.warnings.some((w) => w.startsWith('§8.6') && w.includes('vendor/board.mjs'))).toBe(true)
  })

  it('R13：vendor 里复刻壳控件类名判红', () => {
    const result = checkPackageContract(makePackage('vg-r13', CLEAN, {
      'vendor/controls.mjs': "export const c = 'an-toggle'\n",
    }))
    expect(result.errors.some((e) => e.startsWith('R13') && e.includes('vendor/controls.mjs'))).toBe(true)
  })

  it('CP-01：vendor 里自造右键菜单判红', () => {
    const result = checkPackageContract(makePackage('vg-cp', CLEAN, {
      'vendor/menu.mjs': "el.addEventListener('contextmenu', fn)\n",
    }))
    expect(result.errors.some((e) => e.startsWith('CP-01') && e.includes('vendor/menu.mjs'))).toBe(true)
  })

  it('CN-01：vendor 里未登记 fetch 判红', () => {
    const result = checkPackageContract(makePackage('vg-cn', CLEAN, {
      'vendor/net.mjs': 'fetch("https://example.com")\n',
    }))
    expect(result.errors.some((e) => e.startsWith('CN-01') && e.includes('vendor/net.mjs'))).toBe(true)
  })

  it('node_modules 仍豁免：第三方依赖不误伤', () => {
    const result = checkPackageContract(makePackage('vg-nm', CLEAN, {
      'node_modules/lib/index.mjs': 'export const css = "color:#fafafa"\n',
    }))
    expect(result.errors.some((e) => e.startsWith('DS-01'))).toBe(false)
  })
})
