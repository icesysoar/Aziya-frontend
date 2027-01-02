/**
 * wf-workflow-page-identity.test.ts —— 页身份与异名种子副本守卫。
 *
 * 病根（2027-01-01 隔离实例实测）：包内预设工作流 `workflows/dsh.json` 里写 page=dsh-workflow，
 * 旧版种子按 basename 落成 `dsh.json`；用户保存后落 `dsh-workflow.json`。开机读盘按内嵌 page
 * 灌同一个桶且不清空 → 8 节点带 boardOnly 的用户图被 6 节点种子并集/覆盖回 savedAt 2026-11-30
 * ver1/boardOnly 全丢。
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyWfDoc, loadWorkflowsFrom } from './wf-workflow-store.ts'
import { bootstrapNodePackages } from './sys-node-package-bootstrap.ts'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function bucketsFor() {
  const buckets: Record<string, any> = {}
  const getPageWf = (page: string) => {
    if (!buckets[page]) buckets[page] = { nodes: new Map(), edges: new Map(), name: page + ' 工作流' }
    return buckets[page]
  }
  return { buckets, getPageWf }
}

function packageFixture(seed: Record<string, unknown>) {
  const base = mkdtempSync(path.join(tmpdir(), 'wf-page-id-'))
  dirs.push(base)
  const root = path.join(base, 'node-packages')
  const workflows = path.join(base, 'workflows')
  const privateRoot = path.join(base, 'private')
  for (const d of [root, workflows, privateRoot]) mkdirSync(d, { recursive: true })
  const id = 'dsh-workflow'
  const dir = path.join(root, id)
  mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: ['dsh.start'], workflows: ['workflows/dsh.json'], permissions: [],
  }))
  writeFileSync(path.join(dir, 'index.mjs'), "export function register(ctx) { ctx.registerNode({ type: 'dsh.start', title: 'T', widgets: {} }) }\n")
  writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
  writeFileSync(path.join(dir, 'workflows', 'dsh.json'), JSON.stringify(seed))
  return { root, workflows, privateRoot }
}

describe('工作流页身份 = 文件名', () => {
  it('1. 异名文件（dsh.json 写 page=dsh-workflow）不与 dsh-workflow.json 合桶，用户文档完整获胜', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wf-loader-'))
    dirs.push(dir)
    writeFileSync(path.join(dir, 'dsh.json'), JSON.stringify({
      page: 'dsh-workflow', name: '种子', version: 1, savedAt: '2026-11-30T00:00:00.000Z',
      nodes: [{ id: 'n_seed', type: 'dsh.start', data: {} }], edges: [],
    }))
    writeFileSync(path.join(dir, 'dsh-workflow.json'), JSON.stringify({
      page: 'dsh-workflow', name: 'DSH 工作流', version: 3, savedAt: '2027-01-01T04:49:11.380Z',
      nodes: [
        { id: 'n_dialog', type: 'canonical::conversation::1', data: { h6BoardOnly: true } },
        { id: 'n_extra', type: 'dsh.engine', data: {} },
      ],
      edges: [{ id: 'e1', source: 'n_dialog', target: 'n_extra' }],
    }))
    const { buckets, getPageWf } = bucketsFor()
    loadWorkflowsFrom(dir, path.join(dir, 'missing.json'), buckets, getPageWf, () => {}, { h6: false })

    const user = buckets['dsh-workflow']
    expect([...user.nodes.keys()].sort()).toEqual(['n_dialog', 'n_extra'])
    expect(user.version).toBe(3)
    expect(user.name).toBe('DSH 工作流')
    expect(user.savedAt).toBe('2027-01-01T04:49:11.380Z')
    expect(user.nodes.get('n_dialog').data.h6BoardOnly).toBe(true)
    // 种子文件按自己的文件名归到 dsh 页，不污染用户页
    expect([...buckets['dsh'].nodes.keys()]).toEqual(['n_seed'])
  })

  it('2. applyWfDoc 是整桶替换：旧节点/旧边不会残留在桶里', () => {
    const { buckets, getPageWf } = bucketsFor()
    const wf = getPageWf('p')
    wf.nodes.set('old', { id: 'old', type: 'x', data: {} })
    wf.edges.set('e_old', { id: 'e_old', source: 'old', target: 'old' })
    applyWfDoc({
      page: 'p', name: '新', version: 2,
      nodes: [{ id: 'new', type: 'y', data: {} }],
      edges: [],
    }, () => wf)
    expect([...wf.nodes.keys()]).toEqual(['new'])
    expect([...wf.edges.keys()]).toEqual([])
  })
})

describe('旧版异名种子副本清理', () => {
  it('3. 未改过的 dsh.json 副本被清掉，用户 dsh-workflow.json 一字不动', () => {
    const seed = {
      page: 'dsh-workflow', name: 'DSH 工作流', version: 1, savedAt: '2026-11-30T00:00:00.000Z',
      nodes: [{ id: 'n_seed', type: 'dsh.start', data: {} }], edges: [],
    }
    const f = packageFixture(seed)
    bootstrapNodePackages({ root: f.root, workflowsRoot: f.workflows, privateRoot: f.privateRoot })
    expect(existsSync(path.join(f.workflows, 'dsh-workflow.json'))).toBe(true)
    // 模拟旧版落下的异名副本 + 用户改过的正式文档
    writeFileSync(path.join(f.workflows, 'dsh.json'), JSON.stringify(seed))
    const userDoc = {
      page: 'dsh-workflow', name: 'DSH 工作流', version: 3, savedAt: '2027-01-01T04:49:11.380Z',
      nodes: [{ id: 'n_dialog', type: 'dsh.start', data: { h6BoardOnly: true } }], edges: [],
    }
    writeFileSync(path.join(f.workflows, 'dsh-workflow.json'), JSON.stringify(userDoc))

    const report = bootstrapNodePackages({ root: f.root, workflowsRoot: f.workflows, privateRoot: f.privateRoot })
    expect(report.workflows.deduped).toContain('dsh-workflow')
    expect(existsSync(path.join(f.workflows, 'dsh.json'))).toBe(false)
    expect(JSON.parse(readFileSync(path.join(f.workflows, 'dsh-workflow.json'), 'utf8'))).toEqual(userDoc)
  })

  it('4. 用户改过的异名文件（指纹对不上种子）不删，避免误伤用户作品', () => {
    const seed = { page: 'dsh-workflow', name: 'DSH 工作流', version: 1, nodes: [{ id: 'n_seed', type: 'dsh.start', data: {} }], edges: [] }
    const f = packageFixture(seed)
    bootstrapNodePackages({ root: f.root, workflowsRoot: f.workflows, privateRoot: f.privateRoot })
    writeFileSync(path.join(f.workflows, 'dsh.json'), JSON.stringify({ ...seed, nodes: [{ id: 'n_user', type: 'dsh.start', data: {} }] }))

    const report = bootstrapNodePackages({ root: f.root, workflowsRoot: f.workflows, privateRoot: f.privateRoot })
    expect(report.workflows.deduped).not.toContain('dsh-workflow')
    expect(existsSync(path.join(f.workflows, 'dsh.json'))).toBe(true)
  })
})
