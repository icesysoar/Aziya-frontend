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
  for (const [rel, content] of Object.entries(extra)) writeFileSync(path.join(dir, rel), content)
  dirs.push(root)
  return dir
}

const CLEAN = "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n"

describe('DS-01 颜色归壳：包不得自带硬编码色值', () => {
  it('正例：不声明颜色的包通过静态判据', () => {
    const result = checkPackageContract(makePackage('ds-ok', CLEAN))
    expect(result.ok).toBe(true)
    expect(result.errors.some((error) => error.startsWith('DS-01'))).toBe(false)
  })

  it('反例：包声明 color:#FF00FF 被判红', () => {
    const result = checkPackageContract(makePackage('ds-bad', CLEAN.replace('widgets: {}', "color: '#FF00FF', widgets: {}")))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.startsWith('DS-01') && error.includes('#FF00FF'))).toBe(true)
  })

  it('反例：CSS 里的 rgb() 也被判红', () => {
    const result = checkPackageContract(makePackage('ds-rgb', CLEAN, { 'style.css': 'body{color:rgb(255,0,0)}' }))
    expect(result.errors.some((error) => error.startsWith('DS-01'))).toBe(true)
  })
})

describe('DS-02 外观归壳：包不得自带样式文件', () => {
  it('正例：无 CSS 文件的包通过静态判据', () => {
    const result = checkPackageContract(makePackage('ds2-ok', CLEAN))
    expect(result.ok).toBe(true)
    expect(result.errors.some((error) => error.startsWith('DS-02'))).toBe(false)
  })

  it('反例：包根 inject.css 被判红', () => {
    const result = checkPackageContract(makePackage('ds2-bad', CLEAN, { 'inject.css': 'body{margin:0}' }))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.startsWith('DS-02') && error.includes('inject.css'))).toBe(true)
  })
})
