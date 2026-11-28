/**
 * workflow-versions-store.ts — 工作流版本历史 + 自定义模板落盘层（，数据本地化 Phase H）
 * ============================================================================
 * 两文档：data/workflow-versions.json（版本快照数组）+ data/custom-templates.json（自定义模板数组）。
 * 语义：盘上有文档 → 文档即真相源；无/坏文档 → 空表（这两域没有有意义的 seed，
 * 首启空表 + 客户端一次性上行迁移补齐，同 user-settings 口径）。
 * tmp+rename 原子写复用 writeAtomic 模式；文件名固定，无需白名单防穿越。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
// 原子写那一句只有一份：./atomic-write.ts（锁 write-atomic-single ① 点名这一族 store 从它走）
import { writeAtomic } from './core-atomic-write.ts'
function loadArrayDoc(file: string): any[] {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (Array.isArray(v)) return v
  } catch { /* 无文档或坏文档 → 空表 */ }
  return []
}

function persistArrayDoc(file: string, doc: any[]): void {
  try {
    fs.mkdirSync(pathMod.dirname(file), { recursive: true })
    writeAtomic(file, JSON.stringify(doc, null, 2))
  } catch (e) {
    console.error('[mock] wf-catalog 落盘失败 ' + pathMod.basename(file) + ':', String(e))
  }
}

export function loadVersionsDoc(file: string): any[] {
  return loadArrayDoc(file)
}

export function persistVersions(file: string, versions: any[]): void {
  persistArrayDoc(file, versions)
}

export function loadTemplatesDoc(file: string): any[] {
  return loadArrayDoc(file)
}

export function persistTemplates(file: string, templates: any[]): void {
  persistArrayDoc(file, templates)
}

/** 按 id 增（同 id 覆盖 = upsert，幂等，防迁移重放叠项）；返回新数组（不改入参） */
export function upsertTemplateById(templates: any[], tpl: any): any[] {
  const i = templates.findIndex((t) => t && typeof t === 'object' && t.id === tpl?.id)
  if (i < 0) return [...templates, tpl]
  const next = [...templates]
  next[i] = tpl
  return next
}

/** 按 id 删；返回新数组与是否删到 */
export function deleteTemplateById(templates: any[], id: string): { list: any[]; removed: boolean } {
  const next = templates.filter((t) => !(t && typeof t === 'object' && t.id === id))
  return { list: next, removed: next.length !== templates.length }
}
