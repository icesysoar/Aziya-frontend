import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { importAzpkg, uninstallPackage } from './sys-package-import.ts'

/* D03 注册/清单/安装卸载（只在临时根做）：
 * ① 安装→卸载 连续 3 轮：每轮落盘完整、registry.json 清单正确、预设工作流物化；
 * ② 卸载后删包干净：包目录 / 私有数据 / 种下的图 / 记账 / 开启状态 / 登记表条目 全清；
 * ③ 仓库自带 node-packages/registry.json 只读引用：测试前后字节不变。 */
const repo = process.cwd()
const tplDir = path.join(repo, 'node-packages', '_template', 'my-node')
const repoRegistry = path.join(repo, 'node-packages', 'registry.json')
const tempDirs: string[] = []

function hashFile(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function makeTempRoot(): { base: string; root: string; workflows: string; privateRoot: string; stateFile: string; azpkg: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-d03-'))
  tempDirs.push(base)
  const root = path.join(base, 'node-packages')
  const workflows = path.join(base, 'workflows')
  const privateRoot = path.join(base, 'private')
  const stateFile = path.join(base, 'settings', 'node-packages.json')
  const outDir = path.join(base, 'dist')
  for (const dir of [root, workflows, privateRoot, path.dirname(stateFile), outDir]) fs.mkdirSync(dir, { recursive: true })
  const pack = spawnSync(process.execPath, ['src/sys-pack-package.ts', tplDir, `--out=${outDir}`, '--force'], { cwd: repo, encoding: 'utf8' })
  if (pack.status !== 0) throw new Error(`打包失败：${pack.stdout}${pack.stderr}`)
  const azpkg = path.join(outDir, 'my-node-1.0.0.azpkg')
  if (!fs.existsSync(azpkg)) throw new Error(`打包产物缺失：${azpkg}`)
  return { base, root, workflows, privateRoot, stateFile, azpkg }
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('D03 节点包安装/卸载与登记清单（临时根）', () => {
  it('安装→卸载 连续 3 轮：每轮清单完整、卸载后删包干净', () => {
    const repoRegistryBefore = fs.existsSync(repoRegistry) ? hashFile(repoRegistry) : ''
    const { root, workflows, privateRoot, stateFile, azpkg } = makeTempRoot()
    const registryFile = path.join(root, 'registry.json')
    const receiptFile = path.join(privateRoot, 'settings', 'package-workflows.json')
    const seededPages = ['my-hello', 'my-composite']

    for (let round = 1; round <= 3; round++) {
      // 安装前放一份带本包 id 的开启状态：卸载必须把它摘掉
      fs.writeFileSync(stateFile, JSON.stringify({ opened: ['my-node', 'other-pkg'], seen: ['my-node', 'other-pkg'] }), 'utf8')

      const installed = importAzpkg({ file: azpkg, root, privateRoot, workflowsRoot: workflows })
      expect(installed.ok, `round ${round}: ${installed.error || ''}`).toBe(true)
      expect(installed.id).toBe('my-node')
      expect(installed.version).toBe('1.0.0')
      expect(installed.workflows).toBe(2)
      expect(installed.files).toBeGreaterThan(0)

      // 包目录落盘
      expect(fs.existsSync(path.join(root, 'my-node', 'package.json'))).toBe(true)
      expect(fs.existsSync(path.join(root, 'my-node', 'index.mjs'))).toBe(true)

      // 登记表（清单）：contract 11 + 条目字段齐全 + state=active
      expect(fs.existsSync(registryFile)).toBe(true)
      const registry = readJson<{ contract: string; packages: Array<Record<string, unknown>> }>(registryFile)
      expect(registry.contract).toBe('11')
      const entry = registry.packages.find((p) => p.id === 'my-node')
      expect(entry, `round ${round} registry 缺 my-node`).toBeTruthy()
      expect(entry?.version).toBe('1.0.0')
      expect(entry?.state).toBe('active')
      expect(entry?.blockedBy).toEqual([])
      expect([...(entry?.types as string[])].sort()).toEqual(['my.composite', 'my.hello'])
      expect((entry?.workflows as unknown[]).length).toBe(2)
      expect(entry?.server).toBe(true)

      // 预设工作流物化到工作流根
      for (const page of seededPages) {
        expect(fs.existsSync(path.join(workflows, `${page}.json`)), `round ${round} 缺种子图 ${page}`).toBe(true)
      }
      const receipt = readJson<{ pages: Record<string, { id: string }> }>(receiptFile)
      expect(Object.keys(receipt.pages).sort()).toEqual([...seededPages].sort())
      expect(receipt.pages['my-hello'].id).toBe('my-node')

      // 造假私有数据（真实引擎会写 package-data/<id>/）
      const dataDir = path.join(privateRoot, 'package-data', 'my-node')
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(path.join(dataDir, 'last-run.json'), '{"ok":true}', 'utf8')

      // 卸载
      const removed = uninstallPackage({ slug: 'my-node', root, privateRoot, workflowsRoot: workflows, stateFile })
      expect(removed.ok, `round ${round}: ${removed.error || ''}`).toBe(true)
      expect(removed.id).toBe('my-node')
      expect(removed.removedData).toBe(true)

      // 删包干净：包目录 / 私有数据 / 种下的图 / 记账 / 开启状态 / 登记表条目 全清
      expect(fs.existsSync(path.join(root, 'my-node'))).toBe(false)
      expect(fs.existsSync(dataDir)).toBe(false)
      for (const page of seededPages) {
        expect(fs.existsSync(path.join(workflows, `${page}.json`)), `round ${round} 残留图 ${page}`).toBe(false)
      }
      const afterRegistry = readJson<{ packages: Array<{ id: string }> }>(registryFile)
      expect(afterRegistry.packages.some((p) => p.id === 'my-node')).toBe(false)
      const afterReceipt = readJson<{ pages: Record<string, unknown> }>(receiptFile)
      for (const page of seededPages) expect(afterReceipt.pages[page]).toBeUndefined()
      const state = readJson<{ opened: string[]; seen: string[] }>(stateFile)
      expect(state.opened).toEqual(['other-pkg'])
      expect(state.seen).toEqual(['other-pkg'])
      // 临时根里除了登记表不剩别的条目；工作流根已清空
      expect(fs.readdirSync(root).sort()).toEqual(['registry.json'])
      expect(fs.readdirSync(workflows)).toEqual([])
    }

    // 仓库 registry.json 只读引用：字节不变
    if (repoRegistryBefore) expect(hashFile(repoRegistry)).toBe(repoRegistryBefore)
  })

  it('卸载不存在的包报错，且不让登记表/工作流根变脏', () => {
    const repoRegistryBefore = fs.existsSync(repoRegistry) ? hashFile(repoRegistry) : ''
    const { root, workflows, privateRoot, stateFile } = makeTempRoot()
    const removed = uninstallPackage({ slug: 'no-such-pkg', root, privateRoot, workflowsRoot: workflows, stateFile })
    expect(removed.ok).toBe(false)
    expect(String(removed.error || '')).toContain('不在节点包根里')
    if (repoRegistryBefore) expect(hashFile(repoRegistry)).toBe(repoRegistryBefore)
  })
})
