// @vitest-environment node
// A4: 文档 IO 统一标准 —— 四操作登记表、格式版本戳、版本校验与导入导出往返
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  DOC_FORMAT_APP,
  DOC_FORMAT_VERSION,
  DOC_IO_OPERATIONS,
  checkDocFormatVersion,
  docExport,
  docOpen,
  docSave,
  docSaveAs,
  parseDocFormat,
  stampDocFormat,
} from './doc-io-standard.ts'
import {
  WORKFLOW_VERSION,
  exportWorkflow,
  importWorkflow,
} from './wf-workflow-io.ts'

const NODES = [{ id: 'n1', type: 'ArraySrc', position: { x: 1, y: 2 }, data: { widgetValues: { value: '1,2' } } }]
const EDGES = [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'OUTPUT', targetHandle: 'IN' }]
const LAYOUT = [{ id: 'panel-chat', x: 0, y: 0, width: 640, height: 360 }]
const src = (rel: string) => fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const errOf = (res: { ok: boolean; error?: string }): string => {
  expect(res.ok).toBe(false)
  return (res as { error?: string }).error || ''
}
const okOf = <T extends { ok: boolean }>(res: T): Extract<T, { ok: true }> => {
  if (!res.ok) throw new Error((res as { error?: string }).error || 'expected ok')
  return res as Extract<T, { ok: true }>
}

describe('A4 文档 IO 统一标准', () => {
  it('DOC_IO_OPERATIONS 登记四类操作且字段完整、id 唯一', () => {
    expect(DOC_IO_OPERATIONS.map((o) => o.id)).toEqual(['save', 'saveAs', 'open', 'export'])
    expect(new Set(DOC_IO_OPERATIONS.map((o) => o.id)).size).toBe(4)
    for (const op of DOC_IO_OPERATIONS) {
      expect(op.label.length, `${op.id} label`).toBeGreaterThan(0)
      expect(op.name.length, `${op.id} 中文名`).toBeGreaterThan(0)
      expect(op.extension, `${op.id} 扩展名`).toBe('.json')
      expect(op.purpose.length, `${op.id} 用途`).toBeGreaterThan(0)
      expect(typeof op.writesFile, `${op.id} 写盘`).toBe('boolean')
      expect(typeof op.versioned, `${op.id} 带版本`).toBe('boolean')
    }
    expect(DOC_IO_OPERATIONS.find((o) => o.id === 'save')!.writesFile).toBe(true)
    expect(DOC_IO_OPERATIONS.find((o) => o.id === 'saveAs')!.writesFile).toBe(true)
    expect(DOC_IO_OPERATIONS.find((o) => o.id === 'open')!.writesFile).toBe(false)
    expect(DOC_IO_OPERATIONS.find((o) => o.id === 'export')!.writesFile).toBe(true)
    for (const op of DOC_IO_OPERATIONS) expect(op.versioned, `${op.id} 版本标记`).toBe(true)
  })

  it('格式版本与应用标识只有一处：WORKFLOW_VERSION 与 DOC_FORMAT_VERSION 同值', () => {
    expect(DOC_FORMAT_VERSION).toBe(1)
    expect(WORKFLOW_VERSION).toBe(DOC_FORMAT_VERSION)
    expect(DOC_FORMAT_APP).toBe('openaziya')
  })

  it('stampDocFormat 写入 formatVersion 与 app，保留旧字段与扩展字段', () => {
    const stamped = stampDocFormat({ version: 1, app: 'other', custom: 'keep', nested: { a: 1 } })
    expect(stamped.formatVersion).toBe(DOC_FORMAT_VERSION)
    expect(stamped.app).toBe(DOC_FORMAT_APP)
    expect(stamped.version).toBe(1)
    expect(stamped.custom).toBe('keep')
    expect(stamped.nested).toEqual({ a: 1 })
  })

  it('docSave / docExport 产出带格式版本号的文档，内容与节点/连线/布局一致', () => {
    const saveObj = JSON.parse(docSave(NODES, EDGES, LAYOUT))
    const exportObj = JSON.parse(docExport(NODES, EDGES, LAYOUT))
    for (const obj of [saveObj, exportObj]) {
      expect(obj.formatVersion).toBe(DOC_FORMAT_VERSION)
      expect(obj.app).toBe(DOC_FORMAT_APP)
      expect(obj.version).toBe(DOC_FORMAT_VERSION)
      expect(typeof obj.exportedAt).toBe('string')
      expect(obj.nodes).toEqual(NODES)
      expect(obj.edges).toEqual(EDGES)
      expect(obj.layout).toEqual(LAYOUT)
    }
  })

  it('docSaveAs 给出 .json 文件名与可打开的文档内容', () => {
    const r1 = docSaveAs(NODES, EDGES, LAYOUT, '我的流程')
    expect(r1.filename).toBe('我的流程.json')
    expect(JSON.parse(r1.content).nodes).toEqual(NODES)
    expect(JSON.parse(r1.content).formatVersion).toBe(DOC_FORMAT_VERSION)
    expect(docSaveAs(NODES, EDGES, null, 'a.json').filename).toBe('a.json')
  })

  it('docOpen 能打开 docSave/docExport 的文档并还原 nodes/edges/layout', () => {
    for (const text of [docSave(NODES, EDGES, LAYOUT), docExport(NODES, EDGES, LAYOUT)]) {
      const res = docOpen(text)
      expect(res.ok, res.error || '').toBe(true)
      expect(res.nodes).toEqual(NODES)
      expect(res.edges).toEqual(EDGES)
      expect(res.layout).toEqual(LAYOUT)
      expect(res.formatVersion).toBe(DOC_FORMAT_VERSION)
      expect(res.legacy).toBe(false)
    }
  })

  it('更高格式版本导入明确报错（ok:false，错误含实际版本与支持版本）', () => {
    const higher = DOC_FORMAT_VERSION + 1
    const text = JSON.stringify({ ...JSON.parse(docSave(NODES, EDGES, null)), formatVersion: higher })
    const open = docOpen(text)
    expect(open.ok).toBe(false)
    expect(open.error).toContain(String(higher))
    expect(open.error).toContain(String(DOC_FORMAT_VERSION))
    const checkErr = errOf(checkDocFormatVersion(JSON.parse(text)))
    expect(checkErr).toContain(String(higher))
    expect(checkErr).toContain(String(DOC_FORMAT_VERSION))
    const parsedErr = errOf(parseDocFormat(text))
    expect(parsedErr).toContain(String(higher))
    expect(parsedErr).toContain(String(DOC_FORMAT_VERSION))
    const imported = importWorkflow(text)
    expect(imported.ok).toBe(false)
    expect(imported.error).toContain(String(higher))
    expect(imported.error).toContain(String(DOC_FORMAT_VERSION))
  })

  it('非法/未知格式版本（0、负数、小数、非数字）一律报错而非当作旧版', () => {
    for (const bad of [0, -1, 1.5, 'abc']) {
      const obj = { formatVersion: bad, app: DOC_FORMAT_APP, nodes: NODES, edges: EDGES }
      const checkErr = errOf(checkDocFormatVersion(obj))
      expect(checkErr).toContain(String(bad))
      expect(checkErr).toContain(String(DOC_FORMAT_VERSION))
      expect(parseDocFormat(obj).ok).toBe(false)
    }
  })

  it('旧格式（无 formatVersion，仅 version:1）仍可导入且标记 legacy', () => {
    const legacy = { version: 1, app: 'openaziya', exportedAt: '2026-01-01T00:00:00.000Z', nodes: NODES, edges: EDGES, layout: null }
    const check = okOf(checkDocFormatVersion(legacy))
    expect(check.legacy).toBe(true)
    expect(check.formatVersion).toBe(DOC_FORMAT_VERSION)
    const imported = importWorkflow(legacy)
    expect(imported.ok).toBe(true)
    expect(imported.nodes).toEqual(NODES)
    expect(imported.edges).toEqual(EDGES)
    const opened = docOpen(JSON.stringify(legacy))
    expect(opened.ok).toBe(true)
    expect(opened.legacy).toBe(true)
    expect(opened.nodes).toEqual(NODES)
  })

  it('旧格式但 version 高于支持版本也不得静默导入', () => {
    const futureLegacy = { version: DOC_FORMAT_VERSION + 5, app: 'openaziya', nodes: NODES, edges: EDGES }
    const checkErr = errOf(checkDocFormatVersion(futureLegacy))
    expect(checkErr).toContain(String(DOC_FORMAT_VERSION + 5))
    expect(checkErr).toContain(String(DOC_FORMAT_VERSION))
    const imported = importWorkflow(futureLegacy)
    expect(imported.ok).toBe(false)
  })

  it('exportWorkflow 导出文件带格式版本号，importWorkflow 往返仍 success', () => {
    const out = JSON.parse(exportWorkflow(NODES, EDGES, LAYOUT))
    expect(out.formatVersion).toBe(DOC_FORMAT_VERSION)
    expect(out.app).toBe(DOC_FORMAT_APP)
    expect(out.version).toBe(WORKFLOW_VERSION)
    const back = importWorkflow(JSON.stringify(out))
    expect(back.ok).toBe(true)
    expect(back.nodes).toEqual(NODES)
    expect(back.edges).toEqual(EDGES)
    expect(back.layout).toEqual(LAYOUT)
  })

  it('parseDocFormat 对非法 JSON / 非对象给出明确错误', () => {
    expect(errOf(parseDocFormat('{bad'))).toContain('JSON')
    expect(parseDocFormat('[]').ok).toBe(false)
    expect(parseDocFormat(null).ok).toBe(false)
  })

  it('单一出处：版本/格式常量与四操作入口只在 doc-io-standard 定义，wf-workflow-io 与画布均接入', () => {
    const standard = src('./doc-io-standard.ts')
    const io = src('./wf-workflow-io.ts')
    const panel = src('./node-canvas-panel.ts')
    expect((standard.match(/export\s+(?:const|function)\s+(?:DOC_FORMAT_VERSION|DOC_FORMAT_APP|docSave|docSaveAs|docOpen|docExport)\b/g) || []).length).toBe(6)
    expect(io).not.toMatch(/const\s+WORKFLOW_VERSION\s*=/)
    expect(io).toMatch(/DOC_FORMAT_VERSION/)
    expect(io).toMatch(/stampDocFormat/)
    expect(io).toMatch(/checkDocFormatVersion/)
    for (const name of ['docSave', 'docSaveAs', 'docOpen', 'docExport']) {
      expect(panel, `画布应接入 ${name}`).toMatch(new RegExp(`\\b${name}\\b`))
    }
  })
})
