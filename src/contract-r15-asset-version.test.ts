// @vitest-environment node
// M4-a：R15 闸 —— 类型版本后缀的形态、归属、逐字一致；外加「R15 不误伤存量包」的回归
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { checkPackageContract, checkPackageRoot } from './shell-package-contract.ts'

const ROOT = path.join(__dirname, '..')
const contractMaster = readFileSync(path.join(ROOT, 'node-packages', 'PACKAGE-CONTRACT.md'), 'utf8')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function makePkg(types: string[], workflowTypes: string[], id = 'r15-pkg'): string {
  const base = mkdtempSync(path.join(tmpdir(), 'r15-'))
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

describe('R15 类型版本后缀闸', () => {
  it('正样本：声明与引用逐字一致（带版本）通过', () => {
    const dir = makePkg(['r15.demo::1.0.0'], ['r15.demo::1.0.0'])
    const r = checkPackageContract(dir)
    expect(r.errors.join('; ')).not.toContain('R15')
    expect(r.ok, r.errors.join('; ')).toBe(true)
  })

  it('正样本：普通不带版本的包不受影响', () => {
    const dir = makePkg(['r15.demo'], ['r15.demo'])
    const r = checkPackageContract(dir)
    expect(r.ok, r.errors.join('; ')).toBe(true)
  })

  it('反样本 1：声明侧版本段形态非法 → R15 判红', () => {
    const dir = makePkg(['r15.demo::1.0.0.0'], ['r15.demo::1.0.0.0'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R15')
  })

  it('反样本 2：引用侧版本段形态非法 → R15 判红', () => {
    const dir = makePkg(['r15.demo'], ['r15.demo::v1'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R15')
  })

  it('反样本 3：声明壳内置类型带版本 → 仍归壳（R14 按干名判）', () => {
    const dir = makePkg(['r15.demo', '合并::2.0'], ['r15.demo'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R14')
  })

  it('反样本 4：声明壳保留命名空间带版本 → 仍归壳（R14 按干名判）', () => {
    const dir = makePkg(['shell.agent::1.0.0'], ['shell.agent::1.0.0'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R14')
  })

  it('反样本 5：工作流引用壳内置类型带版本 → R15 判红（版本记在 data.assetVersion）', () => {
    const dir = makePkg(['r15.demo'], ['r15.demo', 'shell.agent::1.0.0'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('R15')
    expect(r.errors.join('; ')).toContain('data.assetVersion')
  })

  it('反样本 6：声明不带版本、引用带版本 → 判红并点名本包声明了什么', () => {
    const dir = makePkg(['r15.demo'], ['r15.demo::1.0.0'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('逐字一致')
  })

  it('反样本 7：声明带版本、引用不带版本 → 同样判红（逐字一致）', () => {
    const dir = makePkg(['r15.demo::1.0.0'], ['r15.demo'])
    const r = checkPackageContract(dir)
    expect(r.ok).toBe(false)
    expect(r.errors.join('; ')).toContain('逐字一致')
  })
})

describe('R15 不误伤存量包（回归）', () => {
  it('仓内所有包都不产生 R15 判红', () => {
    const checks = checkPackageRoot(path.join(ROOT, 'node-packages'))
    expect(checks.length).toBeGreaterThan(0)
    const hits = checks.flatMap((c) => c.errors.filter((e) => e.includes('R15')).map((e) => `${c.id}: ${e}`))
    expect(hits).toEqual([])
  })
})
