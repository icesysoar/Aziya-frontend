import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract } from './shell-package-contract.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function makePackage(id: string, extra: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'azbe-'))
  const dir = path.join(root, id)
  mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: ['x.demo'], workflows: ['workflows/demo.json'], permissions: [],
  }))
  writeFileSync(path.join(dir, 'index.mjs'), "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n")
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
  writeFileSync(path.join(dir, 'workflows/demo.json'), JSON.stringify({ page: 'demo', nodes: [{ id: 'n1', type: 'x.demo' }], edges: [] }))
  for (const [rel, content] of Object.entries(extra)) {
    const file = path.join(dir, rel)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  dirs.push(root)
  return dir
}

describe('BE-04 后端目录形状与命名统一（contract-8）', () => {
  it('正例：无节点目录的包通过', () => {
    const result = checkPackageContract(makePackage('be4-ok'))
    expect(result.ok).toBe(true)
    expect(result.errors.some((e) => e.startsWith('BE-04'))).toBe(false)
  })

  it('正例：nodes/<slug>/register.js + execute.js 合规', () => {
    const result = checkPackageContract(makePackage('be4-dir-ok', {
      'nodes/demo/register.js': 'export const spec = {}',
      'nodes/demo/execute.js': 'export async function execute() {}',
    }))
    expect(result.errors.some((e) => e.startsWith('BE-04'))).toBe(false)
  })

  it('正例：单文件节点 nodes/<slug>.js 合规（兼容多样形态）', () => {
    const result = checkPackageContract(makePackage('be4-single-ok', {
      'nodes/flow-gate.js': 'export const spec = {}',
    }))
    expect(result.errors.some((e) => e.startsWith('BE-04'))).toBe(false)
  })

  it('反例：nodes/<slug>/ 有目录却无 register/execute/单文件 → 判红', () => {
    const result = checkPackageContract(makePackage('be4-bad', {
      'nodes/orphan/readme.txt': 'nothing here',
    }))
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.startsWith('BE-04') && e.includes('orphan'))).toBe(true)
  })

  it('反例：文件名含空格 → 判红', () => {
    const result = checkPackageContract(makePackage('be4-space-bad', {
      'lib/my file.js': 'export const x = 1',
    }))
    expect(result.errors.some((e) => e.startsWith('BE-04') && e.includes('my file.js'))).toBe(true)
  })
})
