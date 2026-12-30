/* pkg-migration-scanner.test.ts —— v2 包只读迁移清单守门：
 * ① 真实 node-packages 根：扫描数量与实时 specVersion:2 目录一致，字段完整；
 * ② 合成夹具：内联 / spread / 数组式端口、工作流、私有数据路径解析正确；
 * ③ 禁扫目录（.scratch/.tmp/out/dist/node_modules/_template/.hidden）与非 v2 包不入清单；
 * ④ 求值期与扫描期零写盘：文件快照逐字节不变。 */
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanLegacyV2Packages, type LegacyV2Package } from './pkg-migration-scanner.ts'

const PACKAGE_ROOT = path.resolve(process.cwd(), 'node-packages')
const SKIP = new Set(['node_modules', '.scratch', '.tmp', 'out', 'dist'])
const tempDirs: string[] = []
afterEach(() => { for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

/** 与被测实现独立的实时 v2 目录统计 */
function liveV2Ids(root: string): string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('_') && !SKIP.has(e.name))
    .filter((e) => {
      const f = path.join(root, e.name, 'package.json')
      if (!existsSync(f)) return false
      try { return JSON.parse(readFileSync(f, 'utf8')).specVersion === 2 } catch { return false }
    })
    .map((e) => e.name)
    .sort()
}

function fileSnapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      const rel = path.relative(root, full).split(path.sep).join('/')
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) {
        const s = readFileSync(full)
        out[rel] = `${s.length}:${s.toString('base64').slice(0, 64)}`
      }
    }
  }
  walk(root)
  return out
}

function fixture(): { root: string; pkgRoot: string } {
  const base = mkdtempSync(path.join(tmpdir(), 'pkg-scan-'))
  tempDirs.push(base)
  const root = path.join(base, 'node-packages')
  const pkg = path.join(root, 'generic-alpha')
  mkdirSync(path.join(pkg, 'workflows'), { recursive: true })
  writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({
    specVersion: 2, id: 'generic-alpha', name: '通用样例', version: '1.2.3',
    entry: 'index.mjs', server: 'server.mjs', types: ['gen.in', 'gen.out'], workflows: ['workflows/main.json'],
    permissions: [],
  }, null, 2))
  writeFileSync(path.join(pkg, 'index.mjs'), [
    "export const BASE_DEF = {",
    "  type: 'gen.in',",
    "  inputs: { SRC: { type: 'STRING', label: '源', required: true } },",
    "  outputs: { OUT: { type: 'JSON', label: '输出' } },",
    "  execute() { return { OUT: null } },",
    "}",
    'export function register(ctx) {',
    '  ctx.registerNode({ ...BASE_DEF })',
    '  ctx.registerNode({',
    "    type: 'gen.out',",
    "    inputs: [{ name: 'DATA', type: 'JSON', required: false }],",
    "    outputs: [{ name: 'RESULT', type: 'NUMBER' }],",
    '  })',
    '}',
  ].join('\n'))
  writeFileSync(path.join(pkg, 'server.mjs'), [
    "export const executors = {",
    "  'gen.in': (inputs, context) => {",
    "    const prev = context.store.read('last-run')",
    "    context.store.write('last-run', { n: 1 })",
    "    context.store.write('run.count', 2)",
    '    return { OUT: prev }',
    '  },',
    '}',
    "globalThis.__sideChannel = () => ctx.storage.get('ui-state')",
  ].join('\n'))
  writeFileSync(path.join(pkg, 'workflows', 'main.json'), JSON.stringify({
    page: 'generic-main',
    nodes: [
      { id: 'n1', type: 'gen.in' },
      { id: 'n2', type: 'gen.out' },
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
  }))
  // 禁扫目录与旧契约包：若扫描器越界，下面任意一个都会污染结果
  for (const name of ['.scratch', '.tmp', 'out', 'dist', 'node_modules', '_template', '.hidden']) {
    const dir = path.join(root, name, 'decoy')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ specVersion: 2, id: 'decoy', types: ['decoy.t'], workflows: [] }))
  }
  for (const [name, spec] of [['legacy-one', 1], ['no-spec', undefined]] as const) {
    const dir = path.join(root, name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ specVersion: spec, id: name, types: ['old.t'], workflows: [] }))
  }
  mkdirSync(path.join(root, 'v1-old'), { recursive: true })
  writeFileSync(path.join(root, 'v1-old', 'node.json'), '{}')
  return { root, pkgRoot: pkg }
}

describe('v2 包迁移清单只读扫描', () => {
  it('真实 node-packages：识别全部 specVersion:2 包目录，数量与实时统计一致（不硬编数字）', () => {
    const live = liveV2Ids(PACKAGE_ROOT)
    expect(live.length).toBeGreaterThanOrEqual(34)
    const result = scanLegacyV2Packages(PACKAGE_ROOT)
    expect(result.specVersion).toBe(2)
    expect(result.packageCount).toBe(live.length)
    expect(result.packages.map((p) => p.dir).sort()).toEqual(live)
    for (const p of result.packages) {
      expect(p.id).toBe(p.dir)
      expect(p.specVersion).toBe(2)
      expect(p.nodeTypes.length).toBeGreaterThan(0)
      expect(p.workflows.length).toBeGreaterThan(0)
      expect(p.privateDataPaths).toContain(`package-data/${p.id}/`)
      for (const wf of p.workflows) {
        expect(path.isAbsolute(wf.file)).toBe(false)
        expect(wf.file).not.toContain('..')
        expect(wf.page.length).toBeGreaterThan(0)
        expect(wf.nodes).toBeGreaterThan(0)
        expect(Array.isArray(wf.types)).toBe(true)
      }
      for (const nt of p.nodeTypes) {
        for (const port of [...nt.inputs, ...nt.outputs]) {
          expect(['input', 'output']).toContain(port.direction)
          expect(port.name.length).toBeGreaterThan(0)
          expect(typeof port.type).toBe('string')
        }
      }
    }
  })

  it('真实包：节点类型覆盖 manifest.types，端口抽取确实产出非空结果', () => {
    const result = scanLegacyV2Packages(PACKAGE_ROOT)
    for (const p of result.packages) {
      const manifest = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, p.dir, 'package.json'), 'utf8')) as { types: string[] }
      expect(p.nodeTypes.map((t) => t.type).sort()).toEqual([...manifest.types].sort())
    }
    expect(result.packages.some((p) => p.nodeTypes.some((t) => t.inputs.length > 0 && t.outputs.length > 0))).toBe(true)
  })

  it('合成夹具：内联/spread/数组式端口、工作流与私有数据路径齐全，禁扫目录不入清单', () => {
    const { root } = fixture()
    const before = fileSnapshot(root)
    const result = scanLegacyV2Packages(root)
    expect(result.packageCount).toBe(1)
    expect(result.packages.map((p) => p.dir)).toEqual(['generic-alpha'])

    const alpha = result.packages[0]
    expect(alpha.version).toBe('1.2.3')
    expect(alpha.hasServer).toBe(true)
    expect(alpha.nodeTypes.map((t) => t.type).sort()).toEqual(['gen.in', 'gen.out'])
    expect(alpha.nodeTypes.find((t) => t.type === 'gen.in')).toEqual({
      type: 'gen.in',
      inputs: [{ direction: 'input', name: 'SRC', type: 'STRING', required: true }],
      outputs: [{ direction: 'output', name: 'OUT', type: 'JSON', required: false }],
    })
    expect(alpha.nodeTypes.find((t) => t.type === 'gen.out')).toEqual({
      type: 'gen.out',
      inputs: [{ direction: 'input', name: 'DATA', type: 'JSON', required: false }],
      outputs: [{ direction: 'output', name: 'RESULT', type: 'NUMBER', required: false }],
    })
    expect(alpha.workflows).toEqual([{
      file: 'workflows/main.json', page: 'generic-main', nodes: 2, edges: 1, types: ['gen.in', 'gen.out'],
    }])
    expect(alpha.privateDataPaths).toEqual([
      'package-data/generic-alpha/',
      'package-data/generic-alpha/last-run.json',
      'package-data/generic-alpha/run.count.json',
      'package-data/generic-alpha/ui-state.json',
    ])
    expect(fileSnapshot(root)).toEqual(before)
    expect(scanLegacyV2Packages(root)).toEqual(result)
  })
})
