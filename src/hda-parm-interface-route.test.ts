// 类型级 HDA 定义后端口：GET/POST /api/hda/parm-interfaces（盘上即真相源）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { handleHdaParmRoutes } from '../node-packages/routes/core/routes-hda-parm.ts'

const tmpDirs: string[] = []
function tmpFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hda-parm-'))
  tmpDirs.push(dir)
  return path.join(dir, 'settings', 'hda-parm-interfaces.json')
}

function invoke(file: string, method: string, json?: unknown, reqPath = '/api/hda/parm-interfaces') {
  let status = 0
  let body: any
  const hit = handleHdaParmRoutes({
    method,
    path: reqPath,
    json,
    res: {},
    file,
    send: (_res: unknown, code: number, obj: unknown) => { status = code; body = obj },
  })
  return { hit, status, body }
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 清理失败不挡用例 */ }
  }
})

describe('类型级 HDA 定义路由 /api/hda/parm-interfaces', () => {
  it('无档 GET 返回空表，不报错', () => {
    const r = invoke(tmpFile(), 'GET')
    expect(r.hit).toBe(true)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, data: {} })
  })

  it('POST 归一并落盘；再 GET 读到同一份（坏字段被丢弃）', () => {
    const file = tmpFile()
    const w = invoke(file, 'POST', {
      type: 'demo.parm',
      parmInterface: { order: ['count', 'text'], entries: { count: { label: '  次数  ', color: '#fff' } } },
    })
    expect(w.status).toBe(200)
    expect(w.body).toEqual({
      ok: true,
      data: { 'demo.parm': { order: ['count', 'text'], entries: { count: { label: '次数' } } } },
    })
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual(w.body.data)
    expect(invoke(file, 'GET').body).toEqual({ ok: true, data: w.body.data })
  })

  it('空覆盖 = 删除该类型定义；其他类型保留', () => {
    const file = tmpFile()
    invoke(file, 'POST', { type: 'demo.a', parmInterface: { order: ['b', 'a'] } })
    invoke(file, 'POST', { type: 'demo.b', parmInterface: { entries: { x: { hidden: true } } } })
    const r = invoke(file, 'POST', { type: 'demo.a', parmInterface: {} })
    expect(r.body.data).toEqual({ 'demo.b': { entries: { x: { hidden: true } } } })
    expect(invoke(file, 'GET').body.data).toEqual(r.body.data)
  })

  it('type 非法（空 / 含路径分隔符 / 含 ..）→ 400 不写盘', () => {
    const file = tmpFile()
    for (const type of ['', '  ', 'a/b', 'a\\b', '../x']) {
      const r = invoke(file, 'POST', { type, parmInterface: { order: ['a'] } })
      expect(r.status).toBe(400)
      expect(r.body.ok).toBe(false)
    }
    expect(fs.existsSync(file)).toBe(false)
  })

  it('盘上坏 JSON → GET 退回空表（不把坏数据带进渲染）', () => {
    const file = tmpFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '{ not json', 'utf-8')
    expect(invoke(file, 'GET').body).toEqual({ ok: true, data: {} })
  })

  it('别的路径不接管；sys-server 真的挂到分发链上', () => {
    expect(invoke(tmpFile(), 'GET', undefined, '/api/user-settings').hit).toBe(false)
    const server = fs.readFileSync(path.resolve(process.cwd(), 'src', 'sys-server.ts'), 'utf8')
    expect(server).toMatch(/import\s*\{\s*handleHdaParmRoutes\s*\}/)
    expect(server).toMatch(/if\s*\(\s*handleHdaParmRoutes\s*\(\s*\{/)
  })
})
