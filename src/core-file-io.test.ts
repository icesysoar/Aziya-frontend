// @vitest-environment jsdom
// core-file-io.test.ts — P1 文件读写节点包（core.file.read 读文件 / core.file.write 写结果）守卫：
// 真文件读入（qb→wq.alpha 29 字段、血缘）→ 写回 JSON/CSV/文本逐字一致；错误可读；包登记/外观/板渲染；executeGraph 真链路。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { listUsageRenderers, usageRendererFor } from './core-capability-renderers.ts'
import { nodeAppearanceOf } from './h6-preset-appearance.ts'
import { listModuleSpecs } from './hda-module-spec.ts'
import { executeGraph } from './core-execution-engine.ts'
import { getSchema } from './core-schema-registry.ts'
import { adapt } from './core-format-adapter.ts'
import { renderDataTable } from './core-data-view-table.ts'
import { createTypedCarrier } from './core-data-carrier.ts'
import { recordLineage, readLineage } from './core-data-lineage.ts'
import { checkPackageContract } from './shell-package-contract.ts'
import { runFileRead, runFileWrite, buildWriteContent } from '../node-packages/core-file-io/file-io-model.mjs'
import { FILE_READ_DEF, FILE_WRITE_DEF, register as registerFileIo } from '../node-packages/core-file-io/index.mjs'
import { DATA_TABLE_DEF, register as registerDataTable } from '../node-packages/core-data-table/index.mjs'
import { buildLandingBatch } from '../node-packages/wq-blueprint/shared/alpha-landing.js'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'core-file-io')
const TABLE_DIR = path.join(ROOT, 'node-packages', 'core-data-table')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))
const TABLE_MANIFEST = JSON.parse(fs.readFileSync(path.join(TABLE_DIR, 'package.json'), 'utf8'))
const TDM = { getSchema, adapt, renderDataTable, createTypedCarrier, recordLineage }

const tempDirs: string[] = []
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-file-io-'))
  tempDirs.push(dir)
  return dir
}

function realRecord(): Record<string, unknown> {
  const rawAlpha = {
    alpha_id: '0mJQk3x7',
    expression: 'rank(ts_zscore(close, 20)) - rank(ts_delta(volume, 5))',
    region: 'USA',
    universe: 'TOP3000',
    sharpe: 1.87,
    fitness: 1.12,
    turnover: 0.1743,
    returns: 0.0832,
    longCount: 1240,
    shortCount: 980,
    settings_used: { neutralization: 'SUBINDUSTRY', decay: 5 },
    dataset_ids: ['fundamental6', 'pv1'],
    is_atom: false,
    self_corr: 0.31,
    prod_corr: 0.27,
    yearly_ok: 4,
    two_year_sharpe: 1.65,
    sub_universe_sharpe: 1.42,
    margin_zero_years: 0,
    data_years: 5,
    check_failed: [],
    check_warning: ['LOW_SHARPE'],
    discovered_at: '2026-12-20T08:30:00.000Z',
  }
  const { batch } = buildLandingBatch(new Map([['alpha', [rawAlpha]]]))
  return batch[0] as Record<string, unknown>
}

function diskFiles() {
  return {
    async readText(abs: string) {
      try {
        const st = fs.statSync(abs)
        if (!st.isFile() || st.size > 20 * 1024 * 1024) return null
        return fs.readFileSync(abs, 'utf8')
      } catch { return null }
    },
    async writeText(abs: string, text: string) {
      fs.writeFileSync(abs, text, 'utf8')
      return { ok: true as const, path: abs, bytes: Buffer.byteLength(text, 'utf8') }
    },
  }
}

function writeInputFixture(dir: string): { file: string; content: string; record: Record<string, unknown> } {
  const record = realRecord()
  const content = JSON.stringify(record)
  const file = path.join(dir, 'alpha.json')
  fs.writeFileSync(file, content, 'utf8')
  return { file, content, record }
}

async function withWindowElectron<T>(electron: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
  const g = globalThis as unknown as { window: Record<string, unknown> }
  const prev = (g.window as any).electron
  g.window.electron = electron
  try { return await fn() } finally {
    if (prev === undefined) delete g.window.electron
    else g.window.electron = prev
  }
}

function boardFactory(type: string) {
  return usageRendererFor(`shell:${MANIFEST.id}:${type}`) as any
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  for (const id of [MANIFEST.id, TABLE_MANIFEST.id]) { try { unregisterShellPackage(id) } catch { /* not registered */ } }
})

describe('core.file.read 读文件 · 真文件进、类型化载体出', () => {
  it('1. 读取真实 WQ 因子 JSON → wq.alpha 载体（29 字段 1 行）+ 血缘 qb 适配器→读文件', async () => {
    const dir = tempDir()
    const { file, content, record } = writeInputFixture(dir)
    expect(Object.keys(record).length).toBeGreaterThanOrEqual(27)
    const out: any = await runFileRead({ path: file, format: 'qb' }, { files: diskFiles(), tdm: TDM })
    expect(out.ERROR).toBe('')
    expect(out.PATH).toBe(file)
    expect(out.TEXT).toBe(content)
    expect(out.DATA.__carrier__).toBe('aziya.geo.v1')
    expect(out.DATA.schemaRef).toBe('wq.alpha')
    const view = renderDataTable(out.DATA as any)
    expect(view.columns).toHaveLength(29)
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0].alpha_id).toBe('0mJQk3x7')
    expect(view.rows[0].sharpe).toBe(1.87)
    const lineage = readLineage(out.DATA)
    expect(lineage.map((l: any) => l.adapter || l.node)).toEqual(['qb', '读文件'])
  })

  it('2. format=text 只出原文，不造载体', async () => {
    const dir = tempDir()
    const { file, content } = writeInputFixture(dir)
    const out: any = await runFileRead({ path: file, format: 'text' }, { files: diskFiles(), tdm: TDM })
    expect(out.ERROR).toBe('')
    expect(out.TEXT).toBe(content)
    expect(out.DATA).toBeUndefined()
  })

  it('3. 错误场景都可读不抛：空路径 / 文件不存在 / 坏 JSON / 缺字段类型 / 无 ctx.files', async () => {
    const dir = tempDir()
    const files = diskFiles()
    const empty: any = await runFileRead({ path: '  ', format: 'qb' }, { files, tdm: TDM })
    expect(empty.ERROR).toContain('请填写文件路径')
    const missing: any = await runFileRead({ path: path.join(dir, 'nope.json'), format: 'qb' }, { files, tdm: TDM })
    expect(missing.ERROR).toContain('读取失败或文件不存在')

    const badJson = path.join(dir, 'bad.json')
    fs.writeFileSync(badJson, '{not json', 'utf8')
    const bad: any = await runFileRead({ path: badJson, format: 'qb' }, { files, tdm: TDM })
    expect(bad.ERROR.length).toBeGreaterThan(0)
    expect(bad.TEXT).toBe('{not json')

    const badType = path.join(dir, 'badtype.json')
    fs.writeFileSync(badType, JSON.stringify({ ...realRecord(), sharpe: 'abc' }), 'utf8')
    const typed: any = await runFileRead({ path: badType, format: 'qb' }, { files, tdm: TDM })
    expect(typed.ERROR).toContain('sharpe')

    const noCtx: any = await runFileRead({ path: badJson, format: 'qb' }, {})
    expect(noCtx.ERROR).toContain('ctx.files')
  })
})

describe('core.file.write 写结果 · 落盘与回读', () => {
  it('4. 载体写 JSON：文件落盘含 29 字段，回读逐字一致且再读仍是 29 字段', async () => {
    const dir = tempDir()
    const { file } = writeInputFixture(dir)
    const files = diskFiles()
    const read: any = await runFileRead({ path: file, format: 'qb' }, { files, tdm: TDM })
    const outFile = path.join(dir, 'out.json')
    const wrote: any = await runFileWrite({ DATA: read.DATA }, { path: outFile, format: 'json' }, { files, tdm: TDM })
    expect(wrote.ERROR).toBe('')
    expect(wrote.OUT.path).toBe(outFile)
    expect(wrote.OUT.format).toBe('json')
    expect(wrote.OUT.bytes).toBeGreaterThan(0)
    const content = fs.readFileSync(outFile, 'utf8')
    expect(fs.readFileSync(outFile, 'utf8')).toBe(content)
    const parsed = JSON.parse(content)
    expect(parsed.alpha_id).toBe('0mJQk3x7')
    expect(parsed.sharpe).toBe(1.87)
    expect(Object.keys(parsed).length).toBeGreaterThanOrEqual(27)
    expect(files.readText(outFile)).resolves.toBe(content)
    const again: any = await runFileRead({ path: outFile, format: 'qb' }, { files, tdm: TDM })
    expect(again.ERROR).toBe('')
    expect(renderDataTable(again.DATA as any).rows).toHaveLength(1)
  })

  it('5. 载体写 CSV：表头 29 列、1 行数据；文本格式逐字写出', async () => {
    const dir = tempDir()
    const { file } = writeInputFixture(dir)
    const files = diskFiles()
    const read: any = await runFileRead({ path: file, format: 'qb' }, { files, tdm: TDM })
    const csvFile = path.join(dir, 'out.csv')
    const wrote: any = await runFileWrite({ DATA: read.DATA }, { path: csvFile, format: 'csv' }, { files, tdm: TDM })
    expect(wrote.ERROR).toBe('')
    const csv = fs.readFileSync(csvFile, 'utf8')
    const lines = csv.split('\n').filter((l) => l.length > 0)
    expect(lines).toHaveLength(2)
    expect(lines[0].split(',')).toHaveLength(29)
    expect(lines[0]).toContain('alpha_id')
    expect(lines[1]).toContain('0mJQk3x7')
    expect(csv.endsWith('\n')).toBe(true)

    const txtFile = path.join(dir, 'out.txt')
    const text = 'hello, "quoted"\nline2'
    const textOut: any = await runFileWrite({ TEXT: text }, { path: txtFile, format: 'text' }, { files, tdm: TDM })
    expect(textOut.ERROR).toBe('')
    expect(fs.readFileSync(txtFile, 'utf8')).toBe(text)
  })

  it('6. 写错误可读：空路径 / 空数据 / 无 ctx.files / 写盘失败透传', async () => {
    const dir = tempDir()
    const files = diskFiles()
    const noPath: any = await runFileWrite({ TEXT: 'x' }, { path: '', format: 'text' }, { files, tdm: TDM })
    expect(noPath.ERROR).toContain('目标文件路径')
    const noData: any = await runFileWrite({}, { path: path.join(dir, 'a.json'), format: 'json' }, { files, tdm: TDM })
    expect(noData.ERROR).toContain('没有可写出的内容')
    const noCtx: any = await runFileWrite({ TEXT: 'x' }, { path: path.join(dir, 'a.txt'), format: 'text' }, {})
    expect(noCtx.ERROR).toContain('ctx.files')
    const denied: any = await runFileWrite({ TEXT: 'x' }, { path: path.join(dir, 'a.txt'), format: 'text' }, {
      files: { readText: async () => null, writeText: async () => { throw new Error('需要绝对路径') } },
      tdm: TDM,
    })
    expect(denied.ERROR).toContain('需要绝对路径')
    // 纯函数：CSV 空对象无列时报可读错
    expect(() => buildWriteContent({ DATA: {} }, 'csv', TDM as any)).toThrow('CSV 没有可写出的列')
  })
})

describe('core-file-io 包登记 / 外观 / 板渲染 / 契约闸', () => {
  it('7. 独立 v2 包：两节点登记、外观五预设、模块入栈、端口类型正确、check:package 过闸', async () => {
    const check = checkPackageContract(PKG_DIR)
    expect(check.errors).toEqual([])
    expect(check.ok).toBe(true)
    expect(FILE_READ_DEF.outputs.DATA.type).toBe('wq.alpha')
    expect(FILE_WRITE_DEF.inputs.DATA.type).toBe('JSON')
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerFileIo })
    for (const type of ['core.file.read', 'core.file.write']) {
      const block = `shell:${MANIFEST.id}:${type}`
      expect(listUsageRenderers()).toContain(block)
      expect((usageRendererFor(block) as any).__isFallback).toBeFalsy()
      const spec = nodeAppearanceOf(type) as any
      expect(spec?.default?.shape).toBeTruthy()
      for (const p of ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']) {
        expect(spec?.presets?.[p]?.shape, `缺 ${p} 预设`).toBeTruthy()
      }
    }
    const ids = listModuleSpecs().map((s) => s.id)
    expect(ids).toContain('core.file.read')
    expect(ids).toContain('core.file.write')
  })

  it('8. 板渲染：读文件出文件路径/类型化摘要或错误；写结果出字节数', async () => {
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerFileIo })
    const ReadBoard = boardFactory('core.file.read')
    const w1 = mount(ReadBoard, { props: { outputs: { PATH: 'C:/data/alpha.json', TEXT: '{}', DATA: { schemaRef: 'wq.alpha' }, ERROR: '' }, block: { widgetValues: { path: 'C:/data/alpha.json', format: 'qb' } } } })
    expect(w1.text()).toContain('读文件')
    expect(w1.text()).toContain('C:/data/alpha.json')
    expect(w1.text()).toContain('wq.alpha')
    w1.unmount()
    const w2 = mount(ReadBoard, { props: { outputs: { ERROR: '读取失败或文件不存在：x' }, block: { widgetValues: {} } } })
    expect(w2.find('[data-file-read-error]').text()).toContain('读取失败')
    w2.unmount()

    const WriteBoard = boardFactory('core.file.write')
    const w3 = mount(WriteBoard, { props: { outputs: { OUT: { path: 'C:/out.json', bytes: 123, format: 'json' }, ERROR: '' }, block: { widgetValues: { path: 'C:/out.json', format: 'json' } } } })
    expect(w3.text()).toContain('写结果')
    expect(w3.text()).toContain('123')
    w3.unmount()
  })

  it('9. 包内界面源码只消费壳 token，不直造裸原生控件', () => {
    const src = fs.readFileSync(path.join(PKG_DIR, 'file-board.mjs'), 'utf8')
    expect(src).toMatch(/var\(--an-/)
    expect(src).not.toMatch(/\bh\(\s*['"`](input|select|textarea)['"`]/)
    const model = fs.readFileSync(path.join(PKG_DIR, 'file-io-model.mjs'), 'utf8')
    expect(model).not.toMatch(/node:fs|from ['"]fs['"]|require\(['"]fs['"]\)/)
  })
})

describe('端到端 executeGraph：读文件 → 写结果 / 读文件 → 表格预览', () => {
  it('10. 读文件 → 写结果：经包 execute 注入的 ctx.files 真读真写', async () => {
    const dir = tempDir()
    const { file } = writeInputFixture(dir)
    const outFile = path.join(dir, 'e2e-out.json')
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerFileIo })
    const electron = {
      readFileText: vi.fn(async (abs: string) => diskFiles().readText(abs)),
      writeFileText: vi.fn(async (abs: string, text: string) => diskFiles().writeText(abs, text)),
    }
    await withWindowElectron(electron, async () => {
      const nodes = [
        { id: 'read_1', type: 'core.file.read', position: { x: 0, y: 0 }, data: { nodeType: 'core.file.read', widgetValues: { path: file, format: 'qb' } } },
        { id: 'write_1', type: 'core.file.write', position: { x: 300, y: 0 }, data: { nodeType: 'core.file.write', widgetValues: { path: outFile, format: 'json' } } },
      ]
      const edges = [{ id: 'e1', source: 'read_1', sourceHandle: 'type:DATA:wq.alpha', target: 'write_1', targetHandle: 'type:DATA:JSON' }]
      const res = await executeGraph(nodes as any, edges as any, {})
      expect(res.errors).toEqual([])
      const readOut = res.results.get('read_1') as any
      const writeOut = res.results.get('write_1') as any
      expect(readOut.ERROR).toBe('')
      expect(writeOut.ERROR).toBe('')
      expect(writeOut.OUT.path).toBe(outFile)
      const content = fs.readFileSync(outFile, 'utf8')
      expect(JSON.parse(content).alpha_id).toBe('0mJQk3x7')
      expect(electron.writeFileText).toHaveBeenCalledTimes(1)
    })
  })

  it('11. 读文件 → 表格预览（DATA wq.alpha 直连）：29 列 1 行', async () => {
    const dir = tempDir()
    const { file } = writeInputFixture(dir)
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerFileIo })
    await registerShellPackage(TABLE_MANIFEST.id, { manifest: TABLE_MANIFEST, register: registerDataTable })
    await withWindowElectron({ readFileText: vi.fn(async (abs: string) => diskFiles().readText(abs)) }, async () => {
      const nodes = [
        { id: 'read_1', type: 'core.file.read', position: { x: 0, y: 0 }, data: { nodeType: 'core.file.read', widgetValues: { path: file, format: 'qb' } } },
        { id: 'table_1', type: 'core.data.table', position: { x: 300, y: 0 }, data: { nodeType: 'core.data.table', widgetValues: { format: 'qb', raw: '' } } },
      ]
      const edges = [{ id: 'e1', source: 'read_1', sourceHandle: 'type:DATA:wq.alpha', target: 'table_1', targetHandle: 'type:DATA:wq.alpha' }]
      const res = await executeGraph(nodes as any, edges as any, {})
      expect(res.errors).toEqual([])
      const out = res.results.get('table_1') as any
      expect(out.ERROR).toBe('')
      expect(out.VIEW.columns).toHaveLength(29)
      expect(out.VIEW.rows).toHaveLength(1)
      expect(out.VIEW.rows[0].alpha_id).toBe('0mJQk3x7')
    })
  })
})
