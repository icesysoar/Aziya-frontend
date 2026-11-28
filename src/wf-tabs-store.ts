/**
 * wf-tabs-store.ts — 工作流 tab 清单 + 激活页落盘层（，Phase B）
 * ============================================================================
 * 单文档 data/wf-tabs.json = { tabs: [{type,label,kind?}], active: string }。
 * 合一理由：两键天然一起变更（关 tab 同时改 list+active），拆两文档会自竞态；
 * 整文档 PUT + 单一写者（App.vue）→ 服务端不做读改写，无需版本号。
 * 语义：无档/坏档 → null（= 盘上无此域，客户端一次性上行迁移接手，同 user-settings 口径）。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
// 原子写那一句只有一份：./atomic-write.ts（锁 write-atomic-single ① 钉着这一族 store 都从它走；
// tmp 命名 .tmp-<pid>-<ts> 是各 store 跳半截产物认的那一种）
import { writeAtomic } from './core-atomic-write.ts'
export interface WfTabsDoc {
  tabs: Array<{ type: string; label: string; kind?: string }>
  active: string
}

/** 净化任意输入为合法文档；tabs 全非法 → null（无档语义，防脏客户端把空清单写成权威） */
export function sanitizeWfTabsDoc(raw: unknown): WfTabsDoc | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const src = raw as { tabs?: unknown; active?: unknown }
  if (!Array.isArray(src.tabs)) return null
  const tabs = src.tabs
    .filter((t): t is any => !!t && typeof t === 'object' && typeof t.type === 'string' && !!t.type && typeof t.label === 'string')
    .map((t) => (typeof t.kind === 'string' && t.kind ? { type: t.type, label: t.label, kind: t.kind } : { type: t.type, label: t.label }))
  if (!tabs.length) return null
  const active = typeof src.active === 'string' && tabs.some((t) => t.type === src.active) ? src.active : tabs[0].type
  return { tabs, active }
}

/** 读档：无文件/坏 JSON/净化后非法 → null（盘上无此域） */
export function loadWfTabsDoc(file: string): WfTabsDoc | null {
  try {
    return sanitizeWfTabsDoc(JSON.parse(fs.readFileSync(file, 'utf-8')))
  } catch {
    return null
  }
}

/** 写档（调用方须已过 sanitize；tmp+rename，磁盘异常只吼不崩） */
export function persistWfTabsDoc(file: string, doc: WfTabsDoc): void {
  try {
    fs.mkdirSync(pathMod.dirname(file), { recursive: true })
    writeAtomic(file, JSON.stringify(doc, null, 2))
  } catch (e) {
    console.error('[mock] wf-tabs 落盘失败:', String(e))
  }
}
