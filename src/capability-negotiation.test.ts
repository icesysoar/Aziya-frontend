import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract, serverNetworkPermissionErrors } from './shell-package-contract.ts'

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
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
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

const USE_FETCH_STREAM = "export const executors = { 'x.demo': async (ctx) => { for await (const c of await ctx.fetchStream('https://example.invalid/sse', {})) { console.log(c) } } }\n"

describe('CN-01 能力协商：fetchStream 必须单独登记 network.stream', () => {
  it('正例：登记 network.stream 的包通过静态判据（无需同时登记 network.fetch）', () => {
    const result = checkPackageContract(makePackage('cns-ok', USE_FETCH_STREAM, ['network.stream']))
    expect(result.errors.some((error) => error.startsWith('CN-01'))).toBe(false)
  })

  it('反例：用 fetchStream 但 permissions 空被判红（指到 network.stream）', () => {
    const result = checkPackageContract(makePackage('cns-bad', USE_FETCH_STREAM, []))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.startsWith('CN-01') && error.includes('network.stream'))).toBe(true)
  })

  it('反例：只登记 network.fetch 仍判红（两权限独立）', () => {
    const result = checkPackageContract(makePackage('cns-fetch-only', USE_FETCH_STREAM, ['network.fetch']))
    expect(result.ok).toBe(false)
    expect(result.errors.some((error) => error.startsWith('CN-01') && error.includes('network.stream'))).toBe(true)
  })
})

describe('sys-check 复用判据 serverNetworkPermissionErrors：fetchJson / fetchStream 权限各自独立', () => {
  const fetchJsonSrc = "context.fetchJson(url)"
  const fetchStreamSrc = "context.fetchStream(url, {})"

  it('fetchStream 缺 network.stream 判红（只登记 network.fetch 也不行）', () => {
    expect(serverNetworkPermissionErrors(fetchStreamSrc, [])).toHaveLength(1)
    const onlyFetch = serverNetworkPermissionErrors(fetchStreamSrc, ['network.fetch'])
    expect(onlyFetch).toHaveLength(1)
    expect(onlyFetch[0]).toContain('network.stream')
    expect(serverNetworkPermissionErrors(fetchStreamSrc, ['network.stream'])).toEqual([])
  })

  it('fetchJson 仍按 network.fetch 判，不误报 fetchStream', () => {
    expect(serverNetworkPermissionErrors(fetchJsonSrc, [])[0]).toContain('network.fetch')
    expect(serverNetworkPermissionErrors(fetchJsonSrc, ['network.fetch'])).toEqual([])
    expect(serverNetworkPermissionErrors(fetchJsonSrc, ['network.stream'])).toHaveLength(1)
  })
})

describe('sys-check-shell-package CLI：server.mjs 用 fetchStream 须登记 network.stream', () => {
  const runCli = (dir: string): string => {
    const run = spawnSync(process.execPath, ['src/sys-check-shell-package.ts', path.relative(process.cwd(), dir)], { cwd: process.cwd(), encoding: 'utf8' })
    return `${run.stdout || ''}${run.stderr || ''}`
  }

  it('反例：未登记 network.stream → PACKAGE=RED 且指到 network.stream', () => {
    const out = runCli(makePackage('cli-cns-bad', USE_FETCH_STREAM, ['network.fetch']))
    expect(out).toMatch(/PACKAGE=RED[^\n]*fetchStream[^\n]*network\.stream/)
  })

  it('正例：登记 network.stream 后不再报 network.stream 缺权限', () => {
    const out = runCli(makePackage('cli-cns-ok', USE_FETCH_STREAM, ['network.stream']))
    expect(out).not.toContain('network.stream')
  })
})
