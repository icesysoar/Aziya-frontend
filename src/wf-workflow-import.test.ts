// @vitest-environment node
/** T7: importWorkflowDoc / defaultWritableRoots 异常分支（全部临时目录，不碰用户真根与安装目录）。 */
import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { importWorkflowDoc } from './wf-workflow-import.ts'
import { defaultWritableRoots } from './core-workspace-roots.ts'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-t7-import-'))
afterAll(() => { fs.rmSync(TMP, { recursive: true, force: true }) })

const rawDoc = { page: 'flowA', name: 'Flow A', nodes: [{ id: 'n1', type: 'start' }], edges: [] }
const tmpArtifacts = (dir: string): string[] =>
  fs.existsSync(dir) && fs.statSync(dir).isDirectory()
    ? fs.readdirSync(dir).filter((f) => f.includes('.tmp-'))
    : []

describe('T7 工作流导入异常分支（临时目录）', () => {
  it('半写：中断遗留的 .tmp- 半截文件不落半截，成功导入后清干净', () => {
    const dir = path.join(TMP, 'half-write')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'flowA.json.tmp-' + process.pid + '-1'), '{"nodes":[')
    const buckets: Record<string, any> = {}
    const res = importWorkflowDoc(dir, buckets, rawDoc, 'flowA.json', false)
    expect(res.ok).toBe(true)
    expect(res.page).toBe('flowA')
    expect(tmpArtifacts(dir)).toEqual([])
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'flowA.json'), 'utf8'))
    expect(saved.nodes.length).toBe(1)
    expect(buckets.flowA.nodes.size).toBe(1)
  })

  it('权限拒绝：目标落在普通文件之下时返回 EACCES 类错误，内存桶不留半截', () => {
    const blocker = path.join(TMP, 'blocker-file')
    fs.writeFileSync(blocker, 'not a dir')
    const buckets: Record<string, any> = {}
    const res = importWorkflowDoc(path.join(blocker, 'workflows'), buckets, rawDoc, 'flowA.json', false)
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/EACCES|EPERM|ENOTDIR|EEXIST/)
    expect(Object.keys(buckets)).toEqual([])
  })

  it('同名不覆盖：磁盘只读同名文档时让位尾号，原文件内容与半截临时文件都不被覆盖', () => {
    const dir = path.join(TMP, 'no-overwrite')
    fs.mkdirSync(dir, { recursive: true })
    const sentinel = '{"page":"flowA","name":"ON DISK","nodes":[]}'
    const existing = path.join(dir, 'flowA.json')
    fs.writeFileSync(existing, sentinel)
    fs.writeFileSync(path.join(dir, 'flowA.json.tmp-' + process.pid + '-1'), '{"nodes":[')
    fs.chmodSync(existing, 0o444)
    const buckets: Record<string, any> = {}
    let res: any
    try {
      res = importWorkflowDoc(dir, buckets, rawDoc, 'flowA.json', false)
    } finally {
      fs.chmodSync(existing, 0o644)
    }
    expect(res.ok).toBe(true)
    expect(res.page).toBe('flowA-2')
    expect(res.renamed).toBe(true)
    expect(fs.readFileSync(existing, 'utf8')).toBe(sentinel)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'flowA-2.json'), 'utf8')).nodes.length).toBe(1)
    expect(tmpArtifacts(dir)).toEqual([])
  })

  it('权限拒绝/越界守卫：defaultWritableRoots 拒绝空 homeDir 与逃逸的 dataSubdir', () => {
    const home = path.join(TMP, 'home')
    fs.mkdirSync(home, { recursive: true })
    expect(defaultWritableRoots(home, 'data')).toEqual({
      dataRoot: path.join(home, '.aziya', 'data'),
      privateRoot: path.join(home, '.aziya'),
    })
    expect(() => defaultWritableRoots('', 'data')).toThrow(/EACCES|EINVAL|absolute/)
    expect(() => defaultWritableRoots(home, '../escape')).toThrow(/EACCES|EINVAL/)
    expect(() => defaultWritableRoots(home, path.join(TMP, 'abs'))).toThrow(/EACCES|EINVAL/)
    expect(() => defaultWritableRoots(home, '.')).toThrow(/EACCES|EINVAL/)
  })
})
