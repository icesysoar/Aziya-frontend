// @vitest-environment node
/**
 * U1+U4 契约与模板守门（2026-12-23，contract-11 r9）：
 * U1：§16 补「属性数据流上的通用原语」规格 + r9 台账追加一行 + 主契约与每个 v2 包副本逐字同源（份数按包清单实算，不写死）；
 * U4：_template/my-node 的清单/默认工作流/help 四段给出原语链参数形态，
 *     保持 types/workflows 集合不变（不往壳源码新增具体业务节点类型）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { missingHelpSections } from './node-help.ts'
import { hasLocalSampleNode } from './test-env-fixtures.ts'

const ROOT = path.join(__dirname, '..')
const PKG_ROOT = path.join(ROOT, 'node-packages')
const MASTER = path.join(PKG_ROOT, 'PACKAGE-CONTRACT.md')
const TPL = path.join(PKG_ROOT, '_template', 'my-node')

function declaredPackageDirs(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    if (!entry.isDirectory()) continue
    const full = path.join(dir, entry.name)
    const manifest = path.join(full, 'package.json')
    if (fs.existsSync(manifest)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as { specVersion?: unknown }
        if (parsed.specVersion === 2) out.push(full)
      } catch { /* 非法清单由包契约检查另判，这里只认能读懂声明的包 */ }
    }
    out.push(...declaredPackageDirs(full))
  }
  return out
}

function allContractCopies(): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name === 'PACKAGE-CONTRACT.md') out.push(full)
    }
  }
  walk(PKG_ROOT)
  return out.sort()
}

function section16(text: string): string {
  const start = text.indexOf('## 16. 参数化范式')
  expect(start, '主契约缺 §16').toBeGreaterThan(0)
  const end = text.indexOf('## 附录：规则 → 拦截点对照表', start)
  return text.slice(start, end > start ? end : undefined)
}

describe('U1 §16 属性数据流上的通用原语与 r9 台账', () => {
  const master = fs.readFileSync(MASTER, 'utf8')

  it('首屏契约版本声明行仍为 contract-11，r9 严格按格式追加在 r8 之后', () => {
    expect(master).toMatch(/^> 契约版本：`contract-11`/m)
    const lines = master.split(/\r?\n/)
    const ledger = lines.filter((line) => /^> r\d+ · \d{4}-\d{2}-\d{2} · /.test(line))
    expect(ledger.length).toBeGreaterThanOrEqual(9)
    expect(ledger.slice(0, 8).map((line) => line.split(' · ')[0])).toEqual([
      '> r1', '> r2', '> r3', '> r4', '> r5', '> r6', '> r7', '> r8',
    ])
    expect(ledger[8]).toMatch(/^> r9 · 2026-12-23 · .+/)
    for (let i = 9; i < ledger.length; i += 1) expect(ledger[i]).toMatch(/^> r(?:1\d|\d+) · \d{4}-\d{2}-\d{2} · .+/)
  })

  it('§16 写明通用原语签名、writeAttribute 单点、拓扑不变与失败即停报序号', () => {
    const sec = section16(master)
    expect(sec).toContain('属性数据流上的通用原语')
    expect(sec).toContain('(carrier, params) → carrier')
    expect(sec).toContain('aziya.geo.v1')
    expect(sec).toContain('writeAttribute')
    expect(sec).toContain('vertex > point > primitive > detail')
    expect(sec).toContain('不得各自重写')
    expect(sec).toContain('参数不得隐式改端口拓扑')
    expect(sec).toContain('逐条传递 carrier')
    expect(sec).toContain('失败即停')
    expect(sec).toContain('原语序号')
    // 只写规格，不写实现代码
    expect(sec).not.toContain('```')
  })

  it('主契约 + 每个 v2 节点包各一份 PACKAGE-CONTRACT.md 副本且逐字同源', () => {
    const files = allContractCopies()
    const declared = declaredPackageDirs(PKG_ROOT)
      .map((dir) => path.join(dir, 'PACKAGE-CONTRACT.md'))
      .sort()
    expect(files).toEqual([MASTER, ...declared].sort())
    // example-node 是 gitignore 的本机样包：在场必查逐字同源，干净检出如实不列入
    expect(files.includes(path.join(PKG_ROOT, 'example-node', 'PACKAGE-CONTRACT.md'))).toBe(hasLocalSampleNode())
    for (const file of files) {
      expect(fs.readFileSync(file, 'utf8'), `陈旧副本：${path.relative(ROOT, file)}`).toBe(master)
    }
  })
})

describe('U4 模板包原语链规格', () => {
  it('清单/默认工作流/help 四段齐备并给出原语链参数形态，types 与 workflows 集合不变', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(TPL, 'package.json'), 'utf8')) as {
      types: string[]; workflows: string[]; description: string
    }
    expect(manifest.types).toEqual(['my.hello', 'my.composite'])
    expect(manifest.workflows).toEqual(['workflows/my-hello.json', 'workflows/my-composite.json'])
    expect(manifest.description).toContain('(carrier, params) → carrier')
    expect(manifest.description).toContain('writeAttribute')

    const wf = JSON.parse(fs.readFileSync(path.join(TPL, 'workflows', 'my-hello.json'), 'utf8')) as { notes: string; nodes: Array<{ type: string }> }
    expect(wf.nodes.map((n) => n.type)).toEqual(['my.hello'])
    expect(wf.notes).toContain('aziya.geo.v1')
    expect(wf.notes).toContain('原语')

    const index = fs.readFileSync(path.join(TPL, 'index.mjs'), 'utf8')
    expect(index).toContain('(carrier, params) → carrier')
    expect(index).toContain('writeAttribute')
    expect(index).toContain('失败即停')
    const nodes: Array<{ type: string; help: string }> = []
    const mod = await import(`${pathToFileURL(path.join(TPL, 'index.mjs')).href}?t=${Date.now()}-u1u4`) as {
      register: (ctx: unknown) => void
    }
    mod.register({
      h: () => null,
      defineComponent: (v: unknown) => v,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      registerNode: (def: { type: string; help: string }) => nodes.push(def),
    })
    expect(nodes.map((n) => n.type).sort()).toEqual(manifest.types.slice().sort())
    for (const node of nodes) {
      expect(missingHelpSections(node.help), `${node.type} 缺 help 四段`).toEqual([])
      expect(node.help.length).toBeLessThanOrEqual(2000)
    }
  })
})
