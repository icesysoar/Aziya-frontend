import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mergeUpgradeBackup } from './sys-seed-workspace.ts'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})
function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}
function mkPkg(root: string, slug: string, manifest: Record<string, unknown>): void {
  const dir = path.join(root, slug)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.mjs'), 'export function register() {}\n')
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest))
}

describe('升级后作者包找回', () => {
  it('新格式作者包从备份找回，退役出厂件与名册内旧件不回流', () => {
    const root = tmp('aziya-seed-')
    const bak = path.join(root, 'bak')
    const factory = path.join(root, 'factory')
    const pkgs = path.join(root, 'pkgs')
    fs.mkdirSync(bak); fs.mkdirSync(factory); fs.mkdirSync(pkgs)

    mkPkg(bak, 'author.custom', { specVersion: 2, id: 'author.custom', types: ['author.demo'] })
    mkPkg(bak, 'retired.factory', { slug: 'retired.factory', entry: 'index.mjs', format: 'esm', hostModules: ['src/config.ts'] })
    mkPkg(bak, 'factory.shipped', { specVersion: 2, id: 'factory.shipped', types: ['shipped'] })
    mkPkg(factory, 'factory.shipped', { specVersion: 2, id: 'factory.shipped', types: ['shipped'] })

    const r = mergeUpgradeBackup(bak, factory, pkgs)
    expect(r.restoredCustom).toEqual(['author.custom'])
    expect(r.skippedRetired).toEqual(['retired.factory'])
    expect(r.skipped).toContain('factory.shipped')
    expect(r.failed).toEqual([])
    expect(fs.existsSync(path.join(pkgs, 'author.custom', 'index.mjs'))).toBe(true)
    expect(fs.existsSync(path.join(pkgs, 'retired.factory'))).toBe(false)
  })

  it('单枚找回失败不影响其余包，且失败原因可见', () => {
    const root = tmp('aziya-seed-fail-')
    const bak = path.join(root, 'bak')
    const pkgs = path.join(root, 'pkgs')
    fs.mkdirSync(bak); fs.mkdirSync(pkgs)
    mkPkg(bak, 'broken.one', { specVersion: 2, id: 'broken.one', types: ['b'] })
    mkPkg(bak, 'good.two', { specVersion: 2, id: 'good.two', types: ['g'] })
    // 目标处先放一个同名文件，使 cpSync 在这一枚上失败
    fs.writeFileSync(path.join(pkgs, 'broken.one'), 'occupied')

    const r = mergeUpgradeBackup(bak, '', pkgs)
    expect(r.restoredCustom).toEqual(['good.two'])
    expect(r.failed.length).toBe(1)
    expect(r.failed[0].slug).toBe('broken.one')
    expect(r.failed[0].error.length).toBeGreaterThan(0)
    expect(fs.existsSync(path.join(pkgs, 'good.two', 'index.mjs'))).toBe(true)
  })
})
