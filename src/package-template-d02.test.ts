import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { checkShellPackageManifest } from './shell-package-manifest.ts'

/* D02 包模板守门：`node-packages/_template/my-node` 是写包的人复制的骨架，
 * 必须本身能过完整闸（PACKAGE=OK），且示范的是 contract-11 正确写法：
 * ① 闸 CLI 实跑通过；② manifest 合法且与 register 实际注册集合一致；
 * ③ 帮助四段齐全（C04）；④ 输入口显式 required；⑤ 不示范裸色值。 */
const repo = process.cwd()
const tplDir = path.join(repo, 'node-packages', '_template', 'my-node')

interface CapturedNode {
  type?: string
  help?: unknown
  color?: unknown
  shape?: unknown
  flags?: unknown
  inputs?: Record<string, { type?: string; required?: unknown }>
  outputs?: Record<string, { type?: string }>
  widgets?: Record<string, { type?: string }>
  defaults?: Record<string, unknown>
  subgraph?: Record<string, unknown>
}

async function captureTemplateNodes(): Promise<{ manifest: Record<string, unknown>; nodes: CapturedNode[]; widgetsRegistered: string[] }> {
  const manifest = JSON.parse(fs.readFileSync(path.join(tplDir, 'package.json'), 'utf8')) as Record<string, unknown>
  const mod = await import(`${pathToFileURL(path.join(tplDir, 'index.mjs')).href}?t=${Date.now()}`) as { register: (ctx: unknown) => void }
  const nodes: CapturedNode[] = []
  const widgetsRegistered: string[] = []
  const ctx = {
    h: () => null,
    defineComponent: (c: unknown) => c,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    registerNode: (def: CapturedNode) => { nodes.push(def) },
    registerWidget: (word: string) => { widgetsRegistered.push(word); return () => {} },
  }
  mod.register(ctx)
  return { manifest, nodes, widgetsRegistered }
}

describe('D02 包模板：_template/my-node 真实可过闸', () => {
  it('sys-check-shell-package 实跑输出 PACKAGE=OK（exit 0）', () => {
    const run = spawnSync(process.execPath, ['src/sys-check-shell-package.ts', path.relative(repo, tplDir)], { cwd: repo, encoding: 'utf8' })
    const out = `${run.stdout || ''}${run.stderr || ''}`
    expect(run.status, out).toBe(0)
    expect(out).toContain('PACKAGE=OK')
  })

  it('manifest 合法且注册节点集合与 types 一致', async () => {
    const { manifest, nodes } = await captureTemplateNodes()
    expect(checkShellPackageManifest(manifest)).toEqual([])
    const registered = nodes.map((n) => String(n.type)).sort()
    expect(registered).toEqual([...((manifest.types as string[]) || [])].sort())
  })

  it('两个节点帮助均为四段结构（用途/参数/输入输出/例子）', async () => {
    const { nodes } = await captureTemplateNodes()
    expect(nodes.length).toBeGreaterThanOrEqual(2)
    for (const node of nodes) {
      const help = String(node.help || '')
      let last = -1
      for (const heading of ['## 用途', '## 参数', '## 输入输出', '## 例子']) {
        const at = help.indexOf(heading)
        expect(at, `${node.type} help 缺 ${heading}`).toBeGreaterThan(last)
        last = at
      }
    }
  })

  it('节点定义不声明外观（color/shape/flags）且输入口显式 required', async () => {
    const { nodes } = await captureTemplateNodes()
    for (const node of nodes) {
      expect(node.color, `${node.type} 不应声明 color`).toBeUndefined()
      expect(node.shape).toBeUndefined()
      expect(node.flags).toBeUndefined()
      for (const [name, port] of Object.entries(node.inputs || {})) {
        expect(typeof port.required, `${node.type}.inputs.${name} 缺 required`).toBe('boolean')
      }
    }
    const hello = nodes.find((n) => n.type === 'my.hello')
    expect(hello?.inputs?.SRC?.type).toBe('STRING')
    expect(hello?.inputs?.SRC?.required).toBe(false)
    expect(hello?.outputs?.OUT?.type).toBe('STRING')
    expect(Object.keys(hello?.widgets || {})).toEqual(expect.arrayContaining(['greeting', 'mode']))
  })
})
