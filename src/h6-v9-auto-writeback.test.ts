// @vitest-environment node
// H6 V9：老图自动升级写回启用 —— 登记闸 + 启动读盘/导入/保存接缝 + 客户端往返保真（先立 RED 断言）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { H6_CANONICAL_TYPES, H6_OPALIAS } from './h6-canonical-alias.ts'
import { upgradeH6LegacyDoc, auditH6Upgrade } from './h6-legacy-upgrade.ts'
import { loadWorkflowsFrom } from './wf-workflow-store.ts'
import { importWorkflowDoc } from './wf-workflow-import.ts'
import { serializeNodes, deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'

const autoMod = () => import('./h6-auto-upgrade.ts' as string)
const ROOT = path.join(__dirname, '..')
const REAL_WORKBUDDY_DOC = path.join(ROOT, 'node-packages/workbuddy-workflow/workflows/workbuddy.json')
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)
const H6_DATA_KEYS = ['h6LegacyAlias', 'h6Canonical', 'h6PresetId', 'h6UpgradeVersion']
const APPEARANCE_KEYS = ['color', 'bgColor', 'shape', 'parmInterface', 'width', 'height', 'title', 'widgetValues', 'preMaxRect']

function mkTmpDir(tag: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `h6v9-${tag}-`))
}

function newBuckets(): { buckets: Record<string, any>; getPageWf: (p: string) => any } {
  const buckets: Record<string, any> = {}
  const getPageWf = (p: string) => (buckets[p] ??= { nodes: new Map(), edges: new Map(), name: p })
  return { buckets, getPageWf }
}

describe('H6 V9 老图自动升级写回', () => {
  it('1. 登记闸：4 型规范身份齐全才开；缺一/阻断/禁用一律拦', async () => {
    const mod: any = await autoMod()
    expect(mod.h6CanonicalTypesRegistered(CANONICAL_IDS)).toBe(true)
    for (const miss of CANONICAL_IDS) {
      expect(mod.h6CanonicalTypesRegistered(CANONICAL_IDS.filter((x: string) => x !== miss)), miss).toBe(false)
    }
    expect(mod.h6CanonicalTypesRegistered([])).toBe(false)

    const dir = mkTmpDir('gate')
    const okReg = path.join(dir, 'registry-ok.json')
    fs.writeFileSync(okReg, JSON.stringify({
      contract: 1,
      packages: [
        { id: 'h6-canonical-nodes', state: 'active', types: CANONICAL_IDS },
        { id: 'blocked-one', state: 'blocked', types: ['canonical::conversation::1'] },
      ],
    }))
    expect(mod.h6ActivePackageTypesFromRegistry(okReg)).toEqual(CANONICAL_IDS)
    expect(mod.h6AutoWritebackGate({ registryFile: okReg })).toMatchObject({ open: true, reason: 'open' })

    const blockedReg = path.join(dir, 'registry-blocked.json')
    fs.writeFileSync(blockedReg, JSON.stringify({
      contract: 1,
      packages: [{ id: 'h6-canonical-nodes', state: 'blocked', types: CANONICAL_IDS }],
    }))
    const blockedGate = mod.h6AutoWritebackGate({ registryFile: blockedReg })
    expect(blockedGate.open).toBe(false)
    expect(blockedGate.reason).toBe('canonical-not-registered')

    const disabled = mod.h6AutoWritebackGate({ registeredTypes: CANONICAL_IDS, enabled: false })
    expect(disabled.open).toBe(false)
    expect(disabled.reason).toBe('disabled')

    expect(mod.h6AutoWritebackGate({ registeredTypes: CANONICAL_IDS }).open).toBe(true)
    expect(mod.h6AutoWritebackGate({ registeredTypes: [] }).open).toBe(false)
  })

  it('2. 登记闸未开时绝不写盘也不改判据：真图文件逐字节不变', async () => {
    const mod: any = await autoMod()
    const dir = mkTmpDir('blocked')
    const file = path.join(dir, 'workbuddy.json')
    const src = fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8')
    fs.writeFileSync(file, src)
    const out = mod.autoUpgradeH6LegacyWorkflowFile(file, { registeredTypes: [] })
    expect(out.outcome.changed).toBe(true)
    expect(out.outcome.applied).toBe(false)
    expect(out.outcome.reason).toBe('pending-canonical-registration')
    expect(fs.readFileSync(file, 'utf-8')).toBe(src)
    expect(out.doc).toBeNull()
  })

  it('3. 登记闸打开后真图升级写回：规范身份/预设/外观全保留，二次调用幂等不改字节', async () => {
    const mod: any = await autoMod()
    const dir = mkTmpDir('apply')
    const file = path.join(dir, 'workbuddy.json')
    const before = JSON.parse(fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8'))
    fs.copyFileSync(REAL_WORKBUDDY_DOC, file)

    const out = mod.autoUpgradeH6LegacyWorkflowFile(file, { registeredTypes: CANONICAL_IDS })
    expect(out.outcome).toMatchObject({ changed: true, applied: true, reason: 'upgraded' })
    expect(out.outcome.report.upgradedNodes).toBe(4)

    const after = JSON.parse(fs.readFileSync(file, 'utf-8'))
    expect(auditH6Upgrade(before, after)).toEqual({ ok: true, issues: [] })
    for (const n of after.nodes) {
      expect(String(n.type)).toMatch(/^canonical::/)
      expect(n.data.nodeType).toBe(n.type)
      expect(H6_DATA_KEYS.every((k) => n.data[k] !== undefined && n.data[k] !== '')).toBe(true)
    }
    for (const b of before.nodes) {
      const a = after.nodes.find((x: any) => x.id === b.id)
      for (const k of APPEARANCE_KEYS) {
        if (b.data[k] !== undefined) expect(a.data[k], `${b.id}:${k}`).toEqual(b.data[k])
      }
      expect(a.position).toEqual(b.position)
    }
    expect(after.edges).toEqual(before.edges)

    const bytes = fs.readFileSync(file)
    const again = mod.autoUpgradeH6LegacyWorkflowFile(file, { registeredTypes: CANONICAL_IDS })
    expect(again.outcome).toMatchObject({ changed: false, applied: false, reason: 'untouched' })
    expect(fs.readFileSync(file).equals(bytes)).toBe(true)

    // 文档版同一判据：升级后 doc 为规范身份；闸关返回原文档
    const docOpen = mod.autoUpgradeH6LegacyDoc(before, { registeredTypes: CANONICAL_IDS })
    expect(docOpen.outcome.applied).toBe(true)
    expect(docOpen.doc.nodes[0].type).toMatch(/^canonical::/)
    const docBlocked = mod.autoUpgradeH6LegacyDoc(before, { registeredTypes: [] })
    expect(docBlocked.outcome.applied).toBe(false)
    expect(docBlocked.doc).toBe(before)
  })

  it('4. 启动读盘 loadWorkflowsFrom 自动升级写回：闸开升级进桶并写盘、闸关原样不动', () => {
    const raw = fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8')
    const plainDoc = JSON.stringify({ page: 'plain', name: '仅排除节点', version: 1, nodes: [{ id: 'llm', type: 'LLM调用', position: { x: 0, y: 0 }, data: { nodeType: 'LLM调用' } }], edges: [] })

    const openDir = mkTmpDir('load-open')
    fs.writeFileSync(path.join(openDir, 'workbuddy.json'), raw)
    fs.writeFileSync(path.join(openDir, 'plain.json'), plainDoc)
    const open = newBuckets()
    loadWorkflowsFrom(openDir, path.join(openDir, 'missing.json'), open.buckets, open.getPageWf, () => {}, {
      h6: { registeredTypes: CANONICAL_IDS },
    } as any)
    const disk = JSON.parse(fs.readFileSync(path.join(openDir, 'workbuddy.json'), 'utf-8'))
    expect(disk.nodes.every((n: any) => String(n.type).startsWith('canonical::'))).toBe(true)
    expect(disk.nodes.every((n: any) => H6_DATA_KEYS.every((k) => n.data[k] !== undefined))).toBe(true)
    const bucketNodes = Array.from(open.buckets.workbuddy.nodes.values()) as any[]
    expect(bucketNodes.length).toBe(4)
    expect(bucketNodes.every((n) => String(n.type).startsWith('canonical::'))).toBe(true)
    expect(bucketNodes.every((n) => n.data.h6PresetId === 'workbuddy')).toBe(true)
    expect(fs.readFileSync(path.join(openDir, 'plain.json'), 'utf-8')).toBe(plainDoc)

    const blockedDir = mkTmpDir('load-blocked')
    const blockedFile = path.join(blockedDir, 'workbuddy.json')
    fs.writeFileSync(blockedFile, raw)
    const blocked = newBuckets()
    loadWorkflowsFrom(blockedDir, path.join(blockedDir, 'missing.json'), blocked.buckets, blocked.getPageWf, () => {}, {
      h6: { registeredTypes: [] },
    } as any)
    expect(fs.readFileSync(blockedFile, 'utf-8')).toBe(raw)
    const oldNodes = Array.from(blocked.buckets.workbuddy.nodes.values()) as any[]
    expect(oldNodes.every((n) => !String(n.type).startsWith('canonical::'))).toBe(true)
  })

  it('5. 导入老图同样自动升级写回：闸开写规范身份、闸关保留原名', () => {
    const raw = JSON.parse(fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8'))
    const openDir = mkTmpDir('import-open')
    const open = newBuckets()
    const r1 = importWorkflowDoc(openDir, open.buckets, raw, 'workbuddy-export.json', { registeredTypes: CANONICAL_IDS } as any)
    expect(r1.ok).toBe(true)
    const saved = JSON.parse(fs.readFileSync(path.join(openDir, `${r1.page}.json`), 'utf-8'))
    expect(saved.nodes.every((n: any) => String(n.type).startsWith('canonical::'))).toBe(true)
    expect(saved.nodes.every((n: any) => n.data.h6PresetId === 'workbuddy')).toBe(true)
    const r2 = importWorkflowDoc(openDir, open.buckets, raw, 'workbuddy-export.json', { registeredTypes: CANONICAL_IDS } as any)
    expect(r2.ok).toBe(true)
    expect(r2.page).not.toBe(r1.page)

    const blockedDir = mkTmpDir('import-blocked')
    const blocked = newBuckets()
    const r3 = importWorkflowDoc(blockedDir, blocked.buckets, raw, 'workbuddy-export.json', { registeredTypes: [] } as any)
    expect(r3.ok).toBe(true)
    const savedBlocked = JSON.parse(fs.readFileSync(path.join(blockedDir, `${r3.page}.json`), 'utf-8'))
    expect(savedBlocked.nodes.some((n: any) => H6_OPALIAS.some((a) => a.alias === n.type))).toBe(true)
  })

  it('6. 写侧保存接缝登记同一判据：保存路由接入自动升级（源码对账）', () => {
    const routeSrc = fs.readFileSync(path.join(ROOT, 'node-packages/routes/core/routes-workflow.ts'), 'utf-8')
    expect(routeSrc).toContain('h6-auto-upgrade.ts')
    expect(routeSrc).toContain('autoUpgradeH6LegacyDoc')
    const storeSrc = fs.readFileSync(path.join(ROOT, 'src/wf-workflow-store.ts'), 'utf-8')
    expect(storeSrc).toContain('autoUpgradeH6LegacyWorkflowFile')
    const importSrc = fs.readFileSync(path.join(ROOT, 'src/wf-workflow-import.ts'), 'utf-8')
    expect(importSrc).toContain('autoUpgradeH6LegacyDoc')
  })

  it('7. 客户端保存/读回往返：升级节点的 H6 标记与外观字段一字不丢，普通节点不多出新键', () => {
    const before = JSON.parse(fs.readFileSync(REAL_WORKBUDDY_DOC, 'utf-8'))
    const upgraded = upgradeH6LegacyDoc(before).doc as any
    const nodes = upgraded.nodes.map((n: any) => ({
      ...n,
      data: {
        ...n.data,
        color: '#112233',
        bgColor: '#445566',
        shape: 'tabbed_left',
        parmInterface: { order: ['title'], entries: { title: { folder: '基础' } } },
        width: 320,
        height: 240,
      },
    }))
    const saved = serializeNodes(nodes)
    const reloaded = deserializeVueFlowWorkflow({ nodes: JSON.parse(JSON.stringify(saved)), edges: [] }).nodes
    for (const orig of nodes) {
      const got = reloaded.find((n: any) => n.id === orig.id)!
      expect(got.type).toBe(orig.type)
      for (const k of [...H6_DATA_KEYS, 'color', 'bgColor', 'shape', 'parmInterface', 'width', 'height']) {
        expect(got.data[k], `${orig.id}:${k}`).toEqual(orig.data[k])
      }
    }
    const plain = serializeNodes([
      { id: 'p1', type: 'LLM调用', position: { x: 0, y: 0 }, data: { nodeType: 'LLM调用', title: '普通节点', widgetValues: {} } },
    ] as any)
    for (const k of [...H6_DATA_KEYS, 'shape', 'bgColor', 'parmInterface']) {
      expect(plain[0].data, k).not.toHaveProperty(k)
    }
  })

  it('8. 24 别名合成老图经自动升级写回：升级 24/排除 3 不动、审计零问题、二次幂等', async () => {
    const mod: any = await autoMod()
    const nodes = H6_OPALIAS.map((a, i) => ({
      id: `n_${i}`, type: a.alias, position: { x: i * 10, y: i * 5 },
      data: { nodeType: a.alias, color: i % 2 ? '#ff0000' : '#00ff00', bgColor: '#123456', shape: 'tabbed_left', title: `T${i}`, widgetValues: { v: i } },
    }))
    nodes.push({ id: 'ex_llm', type: 'LLM调用', position: { x: 0, y: 0 }, data: { nodeType: 'LLM调用', title: '排除' } } as any)
    const doc = { page: 'all-24', name: '24 别名老图', version: 3, appLayout: { left: 1 }, groups: [{ id: 'g' }], nodes, edges: [] }
    const dir = mkTmpDir('all24')
    const file = path.join(dir, 'all-24.json')
    fs.writeFileSync(file, JSON.stringify(doc, null, 2))
    const out = mod.autoUpgradeH6LegacyWorkflowFile(file, { registeredTypes: CANONICAL_IDS })
    expect(out.outcome.report.upgradedNodes).toBe(24)
    expect(out.outcome.report.untouchedNodes).toBe(1)
    const after = JSON.parse(fs.readFileSync(file, 'utf-8'))
    expect(auditH6Upgrade(doc, after)).toEqual({ ok: true, issues: [] })
    expect(after.nodes.find((n: any) => n.id === 'ex_llm')).toEqual(doc.nodes.find((n: any) => n.id === 'ex_llm'))
    expect(after.appLayout).toEqual(doc.appLayout)
    expect(after.groups).toEqual(doc.groups)
    const again = mod.autoUpgradeH6LegacyWorkflowFile(file, { registeredTypes: CANONICAL_IDS })
    expect(again.outcome).toMatchObject({ changed: false, applied: false, reason: 'untouched' })
  })
})
