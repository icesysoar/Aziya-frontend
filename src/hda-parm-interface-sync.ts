/**
 * hda-parm-interface-sync.ts — 类型级 HDA 定义与壳数据根之间的同步
 * ============================================================================
 * 真相源：壳数据根 `settings/hda-parm-interfaces.json`（后端 /api/hda/parm-interfaces）。
 * 内存表在 hda-parm-interface-store.ts；本模块只负责拉取与落盘。
 * 落盘失败不阻断编辑：内存表照常生效，hdaParmError 说清「本次会话生效、重启会丢」。
 */
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import { normalizeParmInterface } from './houdini-parm-interface.ts'
import {
  hdaParmLoaded,
  hdaParmError,
  replaceHdaParmDoc,
  setLocalHdaTypeParmInterface,
} from './hda-parm-interface-store.ts'

export const HDA_PARM_API = '/api/hda/parm-interfaces'

export type HdaParmTransport = (path: string, opts: { method: string; body?: unknown }) => Promise<unknown>
let transport: HdaParmTransport | null = null
/** 供单测/离线环境替换传输；传 null 恢复默认后端 REST */
export function setHdaParmTransport(next: HdaParmTransport | null): void {
  transport = next
}

async function hdaRequest(path: string, opts: { method: string; body?: unknown }): Promise<unknown> {
  if (transport) return transport(path, opts)
  return restFetch(buildConnectionConfig(), path, { method: opts.method, body: opts.body, timeout: 5000 })
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

let inflight: Promise<void> | null = null

/** 开机/首次需要时拉整表；已拉到不重复请求（force=true 强刷） */
export function hydrateHdaParmInterfaces(opts: { force?: boolean } = {}): Promise<void> {
  if (!opts.force && hdaParmLoaded.value) return Promise.resolve()
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const resp = await hdaRequest(HDA_PARM_API, { method: 'GET' })
      const body = (resp && typeof resp === 'object' && 'data' in (resp as Record<string, unknown>))
        ? (resp as Record<string, unknown>).data
        : resp
      replaceHdaParmDoc(body)
      hdaParmLoaded.value = true
      hdaParmError.value = ''
    } catch (e) {
      hdaParmError.value = `类型级 HDA 定义读取失败（沿用当前内存表）：${errorText(e)}`
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** 改某节点类型的类型级 HDA 定义：先改内存（立即全类型生效），再落壳数据根 */
export async function saveHdaTypeParmInterface(type: string, raw: unknown): Promise<boolean> {
  const t = String(type || '').trim()
  if (!t) return false
  const iface = normalizeParmInterface(raw)
  setLocalHdaTypeParmInterface(t, iface)
  try {
    const resp = await hdaRequest(HDA_PARM_API, { method: 'POST', body: { type: t, parmInterface: iface } })
    if (resp && typeof resp === 'object' && 'data' in (resp as Record<string, unknown>)) {
      replaceHdaParmDoc((resp as Record<string, unknown>).data)
    }
    hdaParmError.value = ''
    return true
  } catch (e) {
    hdaParmError.value = `类型级 HDA 定义未能写入壳数据根（本次会话仍生效，重启会丢）：${errorText(e)}`
    return false
  }
}

/** 清掉某节点类型的类型级 HDA 定义（回落到包声明） */
export function clearHdaTypeParmInterface(type: string): Promise<boolean> {
  return saveHdaTypeParmInterface(type, {})
}
