// @ts-nocheck
/**
 * routes-hda-parm.ts — 节点类型级 HDA 参数界面定义（壳数据根 settings/hda-parm-interfaces.json）
 * ============================================================================
 * 与 /api/user-settings 同构的「盘上即真相源」小文档：
 *   GET  /api/hda/parm-interfaces  → { ok:true, data: { <nodeType>: ParmInterface } }
 *   POST /api/hda/parm-interfaces  body { type, parmInterface } → 归一后写盘（空覆盖 = 删除该类型）
 * 归一口径与前端共读 src/houdini-parm-interface.ts（同一份 normalizeParmInterfaceDoc），不另抄一份。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { normalizeParmInterface, normalizeParmInterfaceDoc } from '../../../src/houdini-parm-interface.ts'

/** 读整表；无档 / 坏档一律返回空表（不把坏数据带进渲染） */
export function readHdaParmDoc(file) {
  try {
    return normalizeParmInterfaceDoc(JSON.parse(fs.readFileSync(file, 'utf-8')))
  } catch {
    return {}
  }
}

/** 原子写整表（tmp + rename），失败抛错由调用方转 500 */
export function writeHdaParmDoc(file, doc) {
  fs.mkdirSync(pathMod.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, JSON.stringify(normalizeParmInterfaceDoc(doc), null, 2), 'utf-8')
  fs.renameSync(tmp, file)
}

export function handleHdaParmRoutes(ctx) {
  const { method, path, res, send, json, file } = ctx
  if (path !== '/api/hda/parm-interfaces') return false
  const rsend = (code, obj) => { send(res, code, obj); return true }

  if (method === 'GET') {
    return rsend(200, { ok: true, data: readHdaParmDoc(file) })
  }
  if (method === 'POST' || method === 'PUT') {
    const body = json && typeof json === 'object' && !Array.isArray(json) ? json : null
    const type = String((body && body.type) || '').trim()
    if (!type || /[\\/]/.test(type) || type.includes('..')) {
      return rsend(400, { ok: false, error: 'type 必填，且不能含路径分隔符' })
    }
    const iface = normalizeParmInterface(body && body.parmInterface)
    const doc = readHdaParmDoc(file)
    if (iface.order || iface.entries) doc[type] = iface
    else delete doc[type]
    try {
      writeHdaParmDoc(file, doc)
    } catch (e) {
      return rsend(500, { ok: false, error: `类型级 HDA 定义写入失败：${e instanceof Error ? e.message : String(e)}` })
    }
    return rsend(200, { ok: true, data: doc })
  }
  return false
}
