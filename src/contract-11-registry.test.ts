/* contract-11-registry.test.ts —— 契约升级的向后兼容守门：
 * ① bootstrap 生成的 registry.contract 必须等于壳当前版本（contract-11）；
 * ② 叶子包不调用新接口也照旧 active（pickFiles 是纯加法，旧包不受影响）。
 * 全部落在临时根，不碰安装目录。 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bootstrapNodePackages } from './sys-node-package-bootstrap.ts'
import { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function fixture(): { root: string; workflows: string; privateRoot: string } {
  const base = mkdtempSync(path.join(tmpdir(), 'reg11-'))
  dirs.push(base)
  const root = path.join(base, 'node-packages')
  const workflows = path.join(base, 'workflows')
  const privateRoot = path.join(base, 'private')
  for (const d of [root, workflows, privateRoot]) mkdirSync(d, { recursive: true })
  // 一只干净的旧包：声明 contract-11 副本，不调用任何新接口（模拟 trae/wq 那类既有 active 包）
  const id = 'legacy-pkg'
  const dir = path.join(root, id)
  mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: ['legacy/t'], workflows: ['workflows/w.json'], permissions: [],
  }))
  writeFileSync(path.join(dir, 'index.mjs'), "export function register(ctx) { ctx.registerNode({ type: 'legacy/t', title: 'T', widgets: {} }) }\n")
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
  writeFileSync(path.join(dir, 'workflows/w.json'), JSON.stringify({ page: 'legacy-page', nodes: [{ id: 'n1', type: 'legacy/t' }], edges: [] }))
  return { root, workflows, privateRoot }
}

describe('contract-11 登记表守门', () => {
  it('壳当前版本 = 11', () => {
    expect(SHELL_PACKAGE_CONTRACT_VERSION).toBe('11')
  })

  it('bootstrap 产出 registry.contract = 11，且不调用新接口的旧包仍 active', () => {
    const { root, workflows, privateRoot } = fixture()
    const report = bootstrapNodePackages({ root, workflowsRoot: workflows, privateRoot })
    const doc = JSON.parse(readFileSync(path.join(root, 'registry.json'), 'utf8')) as { contract: string; packages: Array<{ id: string; state: string }> }
    expect(doc.contract).toBe('11')
    expect(report.active).toContain('legacy-pkg')
    expect(doc.packages.find((p) => p.id === 'legacy-pkg')?.state).toBe('active')
  })
})
