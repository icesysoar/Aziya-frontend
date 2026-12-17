import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract } from './shell-package-contract.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function makePackage(id: string, server: string, permissions: string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'azpkg-'))
  const dir = path.join(root, id)
  mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs', server: 'server.mjs',
    types: ['x.demo'], workflows: ['workflows/demo.json'], permissions,
  }))
  writeFileSync(path.join(dir, 'index.mjs'), "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n")
  writeFileSync(path.join(dir, 'server.mjs'), server)
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-10\n')
  writeFileSync(path.join(dir, 'workflows/demo.json'), JSON.stringify({ page: 'demo', nodes: [{ id: 'n1', type: 'x.demo' }], edges: [] }))
  dirs.push(root)
  return dir
}

const USE_FETCH = "export const executors = { 'x.demo': async () => { return await fetch('https://example.invalid') } }\n"

describe('CN-01 能力协商：外部网络 API 必须登记', () => {
  it('正例：声明 network.fetch 的包通过静态判据', () => {
    const result = checkPackageContract(makePackage('cn-ok', USE_FETCH, ['network.fetch']))
    expect(result.ok).toBe(true)
    expect(result.errors.some((error) => error.startsWith('CN-01'))).toBe(false)
  })

  it('反例：用 fetch 但 permissions 空被判红', () => {
    const result = checkPackageContract(makePackage('cn-bad', USE_FETCH, []))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.startsWith('CN-01') && error.includes('network.fetch'))).toBe(true)
  })

  it('正例：不用 fetch 的包无需声明能力', () => {
    const result = checkPackageContract(makePackage('cn-none', "export const executors = { 'x.demo': async () => ({ OUT: 'ok' }) }\n", []))
    expect(result.ok).toBe(true)
  })
})
