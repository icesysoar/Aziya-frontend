// @vitest-environment node
// H6 V15：旧工作流节点 HDA 实例自动补齐（幂等，读盘不改写用户源文件）
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { H6_CANONICAL_TYPES } from './h6-canonical-alias.ts'
import { ensureHdaSubgraphInstance, hydrateHdaDoc } from './h6-auto-upgrade.ts'
import { loadWorkflowsFrom, persistWorkflowsTo } from './wf-workflow-store.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')) as { id: string; types: string[] }
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)
const SESSION_LIST = 'canonical::session-list::1'

function collectDefs(): Record<string, any> {
  const defs: Record<string, any> = {}
  registerCanonical({
    log: { info() {}, warn() {}, error() {} },
    manifest: MANIFEST,
    registerNode(def: Record<string, any>) { defs[String(def.type)] = def },
  } as never)
  return defs
}

async function withRegisteredPackage<T>(fn: () => T | Promise<T>): Promise<T> {
  await registerShellPackage(MANIFEST.id, { manifest: MANIFEST as never, register: registerCanonical as never } as never)
  try {
    return await fn()
  } finally {
    unregisterShellPackage(MANIFEST.id)
  }
}

function mkTmp(tag: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `h6v15-${tag}-`))
}

function newBuckets(): { buckets: Record<string, any>; getPageWf: (p: string) => any } {
  const buckets: Record<string, any> = {}
  const getPageWf = (p: string) => (buckets[p] ??= { nodes: new Map(), edges: new Map(), name: p })
  return { buckets, getPageWf }
}

function legacyNode(id: string, widgetValues: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, any> {
  return {
    id,
    type: SESSION_LIST,
    position: extra.position || { x: 100, y: 200 },
    data: {
      nodeType: SESSION_LIST,
      h6Canonical: SESSION_LIST,
      h6UpgradeVersion: 1,
      h6PresetId: extra.h6PresetId || 'workbuddy',
      color: extra.color || '#123456',
      shape: extra.shape || 'squared',
      title: extra.title,
      widgetValues,
      ...(extra.data || {}),
    },
  }
}

function bucketNodesOf(buckets: Record<string, any>, page: string): Array<Record<string, any>> {
  return Array.from(buckets[page].nodes.values()) as Array<Record<string, any>>
}

function hashText(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex')
}

function firstDiff(a: string, b: string): string {
  const la = a.split('\n')
  const lb = b.split('\n')
  for (let i = 0; i < Math.max(la.length, lb.length); i++) {
    if (la[i] !== lb[i]) return `line ${i + 1}: ${JSON.stringify(la[i])} !== ${JSON.stringify(lb[i])}`
  }
  return ''
}

export function idempotentHdaHydration(doc: Record<string, unknown>, opts: Record<string, unknown> = {}): Record<string, unknown> {
  const once = hydrateHdaDoc(doc, opts as never)
  const twice = hydrateHdaDoc(once, opts as never)
  expect(twice).toEqual(once)
  return twice
}

describe('H6 V15 旧工作流 HDA 实例自动补齐', () => {
  it('1. ensureHdaSubgraphInstance：保留身份/位置/颜色/形状/预设/旧参数，深拷贝独立且幂等', () => {
    const defs = collectDefs()
    const def = defs[SESSION_LIST]
    expect(def?.subgraph).toBeTruthy()
    const old = legacyNode('sl-a', { title: '旧标题', search: false }, { position: { x: 11, y: 22 }, color: 'var(--an-accent)', shape: 'circle', h6PresetId: 'deepseek', title: '我改过的名' })
    const hydrated = ensureHdaSubgraphInstance(old, def)
    expect(hydrated.id).toBe('sl-a')
    expect(hydrated.position).toEqual({ x: 11, y: 22 })
    expect(hydrated.data.color).toBe('var(--an-accent)')
    expect(hydrated.data.shape).toBe('circle')
    expect(hydrated.data.h6PresetId).toBe('deepseek')
    expect(hydrated.data.title).toBe('我改过的名')
    expect(hydrated.data.widgetValues).toEqual({ title: '旧标题', search: false })
    const sub = hydrated.data.subgraph
    expect(sub.nodes).toHaveLength(5)
    expect(sub.links).toHaveLength(4)
    expect(sub.nodes.find((n: any) => n.id === 'header').data.widgetValues.title).toBe('旧标题')
    expect(sub.nodes.find((n: any) => n.id === 'search').data.widgetValues.enabled).toBe(false)
    expect(ensureHdaSubgraphInstance(hydrated, def)).toBe(hydrated)
    expect(def.subgraph.nodes.find((n: any) => n.id === 'header').data.widgetValues.title).toBe('会话列表')
    const second = ensureHdaSubgraphInstance(legacyNode('sl-b', { title: 'B', search: true }), def)
    expect(second.data.subgraph).not.toBe(hydrated.data.subgraph)
    ;(hydrated.data.subgraph.nodes as any[])[0].data.widgetValues.hacked = true
    expect((second.data.subgraph.nodes as any[])[0].data.widgetValues.hacked).toBeUndefined()
    expect(JSON.stringify(idempotentHdaHydration({ nodes: [old] }, { definitions: defs }))).toContain('"subgraph"')
  })

  it('2. 读盘自动补齐旧会话列表节点：多实例独立、外观与旧参数保留、源文件零改写、他型零影响', async () => {
    const dir = mkTmp('load')
    const source = {
      page: 'demo',
      name: '演示',
      version: 3,
      nodes: [
        legacyNode('sl-a', { title: 'A 列表', search: true }, { position: { x: 10, y: 20 }, color: 'var(--an-warn)', shape: 'squared', h6PresetId: 'workbuddy' }),
        legacyNode('sl-b', { title: 'B 列表', search: false }, { position: { x: 300, y: 40 }, color: 'var(--an-info)', shape: 'diamond', h6PresetId: 'evox' }),
        { id: 'other', type: 'LLM调用', position: { x: 0, y: 0 }, data: { nodeType: 'LLM调用', widgetValues: { model: 'x' } } },
      ],
      edges: [{ id: 'e1', source: 'sl-a', target: 'sl-b', sourceHandle: 'OUT', targetHandle: 'IN' }],
    }
    const file = path.join(dir, 'demo.json')
    const rawText = JSON.stringify(source, null, 2)
    fs.writeFileSync(file, rawText)
    await withRegisteredPackage(() => {
      const { buckets, getPageWf } = newBuckets()
      loadWorkflowsFrom(dir, path.join(dir, 'missing.json'), buckets, getPageWf, () => {}, { h6: { registeredTypes: CANONICAL_IDS } })
      const nodes = bucketNodesOf(buckets, 'demo')
      expect(nodes).toHaveLength(3)
      const a = nodes.find((n) => n.id === 'sl-a')!
      const b = nodes.find((n) => n.id === 'sl-b')!
      const other = nodes.find((n) => n.id === 'other')!
      for (const [node, preset, shape, color, title] of [
        [a, 'workbuddy', 'squared', 'var(--an-warn)', 'A 列表'],
        [b, 'evox', 'diamond', 'var(--an-info)', 'B 列表'],
      ] as const) {
        expect(node.data.h6PresetId).toBe(preset)
        expect(node.data.shape).toBe(shape)
        expect(node.data.color).toBe(color)
        expect(node.data.subgraph.nodes).toHaveLength(5)
        expect(node.data.subgraph.links).toHaveLength(4)
        expect(node.data.subgraph.nodes.find((n: any) => n.id === 'header').data.widgetValues.title).toBe(title)
      }
      expect(a.position).toEqual({ x: 10, y: 20 })
      expect(b.position).toEqual({ x: 300, y: 40 })
      expect(a.data.subgraph.nodes.find((n: any) => n.id === 'search').data.widgetValues.enabled).toBe(true)
      expect(b.data.subgraph.nodes.find((n: any) => n.id === 'search').data.widgetValues.enabled).toBe(false)
      expect(a.data.subgraph).not.toBe(b.data.subgraph)
      ;(a.data.subgraph.nodes as any[])[1].data.widgetValues.enabled = false
      expect(b.data.subgraph.nodes.find((n: any) => n.id === 'search').data.widgetValues.enabled).toBe(false)
      expect(other).toEqual({ id: 'other', type: 'LLM调用', position: { x: 0, y: 0 }, data: { nodeType: 'LLM调用', widgetValues: { model: 'x' } } })
      expect(fs.readFileSync(file, 'utf8'), '读盘不应改写用户源文件').toBe(rawText)
    })
  })

  it('3. 连续两次打开与保存一致：原子/边不叠加、字段零漂移、文档哈希相等', async () => {
    const srcDir = mkTmp('idem-src')
    const saveDir1 = mkTmp('idem-save1')
    const saveDir2 = mkTmp('idem-save2')
    const source = {
      page: 'demo',
      name: '演示',
      version: 2,
      nodes: [legacyNode('sl-a', { title: '幂等', search: false })],
      edges: [],
    }
    fs.writeFileSync(path.join(srcDir, 'demo.json'), JSON.stringify(source, null, 2))
    await withRegisteredPackage(() => {
      const open1 = newBuckets()
      loadWorkflowsFrom(srcDir, path.join(srcDir, 'missing.json'), open1.buckets, open1.getPageWf, () => {}, { h6: { registeredTypes: CANONICAL_IDS } })
      persistWorkflowsTo(saveDir1, open1.buckets)
      const file1 = fs.readFileSync(path.join(saveDir1, 'demo.json'), 'utf8')
      const open2 = newBuckets()
      loadWorkflowsFrom(saveDir1, path.join(saveDir1, 'missing.json'), open2.buckets, open2.getPageWf, () => {}, { h6: { registeredTypes: CANONICAL_IDS } })
      persistWorkflowsTo(saveDir2, open2.buckets)
      const file2 = fs.readFileSync(path.join(saveDir2, 'demo.json'), 'utf8')
      expect(hashText(file1), firstDiff(file1, file2)).toBe(hashText(file2))
      const n1 = bucketNodesOf(open1.buckets, 'demo')[0]
      const n2 = bucketNodesOf(open2.buckets, 'demo')[0]
      expect(n2.data.subgraph.nodes).toHaveLength(5)
      expect(n2.data.subgraph.links).toHaveLength(4)
      expect(n2).toEqual(n1)
      expect(JSON.parse(file2).nodes[0]).toEqual(JSON.parse(file1).nodes[0])
    })
  })
})
