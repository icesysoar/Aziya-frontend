// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { checkPackageContract } from './shell-package-contract.ts'
import { SHELL_BUILTIN_TYPE_IDS, isShellBuiltinType } from './shell-builtin-defs.ts'
import { nodeDefs } from './core-nodes.ts'

const ROOT = path.join(__dirname, '..')
const contractMaster = readFileSync(path.join(ROOT, 'node-packages', 'PACKAGE-CONTRACT.md'), 'utf8')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function makePkg(types: string[], workflowTypes: string[], id = 't7-pkg'): string {
  const base = mkdtempSync(path.join(tmpdir(), 't7-seam-'))
  dirs.push(base)
  const dir = path.join(base, id)
  mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types, workflows: ['workflows/w.json'], permissions: [],
  }))
  const reg = types.length
    ? `export function register(ctx) { for (const type of ${JSON.stringify(types)}) ctx.registerNode({ type, title: type, widgets: {} }) }\n`
    : 'export function register() {}\n'
  writeFileSync(path.join(dir, 'index.mjs'), reg)
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), contractMaster)
  writeFileSync(path.join(dir, 'workflows/w.json'), JSON.stringify({
    page: `${id}-page`,
    nodes: workflowTypes.map((type, i) => ({ id: `n${i}`, type })),
    edges: [],
  }))
  return dir
}

describe('T7 壳内置 def 接缝：包只能声明式引用', () => {
  it('内置登记覆盖 core-nodes 全部内置类型', () => {
    for (const type of Object.keys(nodeDefs)) expect(isShellBuiltinType(type), type).toBe(true)
    expect(SHELL_BUILTIN_TYPE_IDS).toContain('决策循环')
  })

  it('正样本：包在工作流里声明式引用壳内置类型（决策循环）通过闸', () => {
    const dir = makePkg(['t7.demo'], ['t7.demo', '决策循环'])
    const r = checkPackageContract(dir)
    expect(r.errors.join('; ')).not.toContain('R14')
    expect(r.ok, r.errors.join('; ')).toBe(true)
  })

  it('反样本 1：包在 types 里声明壳内置类型 → R14 判红', () => {
    const dir = makePkg(['t7.demo', '决策循环'], ['t7.demo'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R14')
  })

  it('反样本 2：包占用壳保留命名空间 shell.* → R14 判红', () => {
    const dir = makePkg(['shell.agent'], ['shell.agent'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R14')
  })

  it('反样本 3：工作流引用未登记的 shell.* 类型 → R14 判红', () => {
    const dir = makePkg(['t7.demo'], ['t7.demo', 'shell.not-registered'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R14')
    expect(r.errors.every((e) => e.startsWith('R14'))).toBe(true)
  })
})
