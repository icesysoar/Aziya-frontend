import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract } from './shell-package-contract.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function makePackage(id: string, contractDoc: string): string {
  const root = mkdtempSync(path.join(tmpdir(), 'azpkg-'))
  const dir = path.join(root, id)
  mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: ['x.demo'], workflows: ['workflows/demo.json'], permissions: [],
  }))
  writeFileSync(path.join(dir, 'index.mjs'), "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n")
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), contractDoc)
  writeFileSync(path.join(dir, 'workflows/demo.json'), JSON.stringify({ page: 'demo', nodes: [{ id: 'n1', type: 'x.demo' }], edges: [] }))
  dirs.push(root)
  return dir
}

describe('R7 契约版本只认首屏声明行，正文 contract-N 字面不得干扰', () => {
  it('正例：首屏 contract-10，正文无干扰 → OK', () => {
    const r = checkPackageContract(makePackage('cv-ok', '# 契约\n\n契约版本：contract-10\n'))
    expect(r.errors.some((e) => e.startsWith('R7'))).toBe(false)
  })

  it('正文出现更大的 contract-99 不得掩盖真正的版本落后（首屏 6 必须判红）', () => {
    const doc = '# 契约\n\n契约版本：contract-6\n\n迁移说明：待 contract-99 再定。\n'
    const r = checkPackageContract(makePackage('cv-lag', doc))
    expect(r.errors.some((e) => e.startsWith('R7') && e.includes('contract-6'))).toBe(true)
  })

  it('首屏 10 + 正文历史引用 contract-6 → 不误判落后', () => {
    const doc = '# 契约\n\n契约版本：contract-10\n\n历史：contract-6 时的旧规则见变更记录。\n'
    const r = checkPackageContract(makePackage('cv-hist', doc))
    expect(r.errors.some((e) => e.startsWith('R7'))).toBe(false)
  })

  it('缺首屏声明行（只有正文 contract-7）→ 判红，不许蒙混过关', () => {
    const doc = '# 契约\n\n正文提到 contract-7 但首屏无声明。\n'
    const r = checkPackageContract(makePackage('cv-nodecl', doc))
    expect(r.errors.some((e) => e.startsWith('R7'))).toBe(true)
  })
})
