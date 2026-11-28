/**
 * kb-shares.ts — 跨助手「只读引用」白名单（知识库共享的唯一真相源；2026-09-28 接管实测三问之一）。
 * 知识库归属二元（owner='global' 或 <agentId>）⇒ 过去「共享」只有 promote（提升全局）一个动作，那是搬家不是共享、也没有「只给某位同事看」。
 * 语义：被引用的库物理不动、owner 不变；读方检索/阅读额外看见白名单内文档且结果标 access:'shared'；单向（各自一条记录）；写侧完全不放开 —— 只喂 kb_search/kb_read，
 * 改稿仍走 routes-knowledge 的 PUT 且按 owner 匹配。落盘 `data/kb-shares.json`（根级配置，不与知识正文混居）；缺档/坏档回落空配置并如实返回，不炸进程也不伪造已有共享。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { settingsFile } from '../../../src/core-runtime-data.ts'
/** 白名单文档：读方助手 id → 允许只读引用的库主 id 列表 */
export interface KbSharesDoc {
  allow: Record<string, string[]>
}

export const EMPTY_KB_SHARES: KbSharesDoc = { allow: {} }

/** 落点：`<隐私根>/settings/kb-shares.json`（拼法走 user-layout 那一处，调用方只给根） */
export function kbSharesFile(privateRoot: string): string {
  return settingsFile(privateRoot, 'kb-shares.json')
}

/** 库主 id 是否合法（全局库不必登记；自己引自己无意义） */
function validOwnerId(raw: unknown, readerId: string): string | null {
  const v = String(raw ?? '').trim()
  if (!v || v === 'global' || v === readerId) return null
  return v
}

/**
 * 脏形态容错归一：非对象/非数组/空串/'global'/自引用一律丢弃（去重保序）。
 * 不抛错 —— 与 loadKbDocs 同风格：坏档当成「没有配置」，界面能看见空而不是一片 500。
 */
export function normalizeKbShares(raw: unknown): KbSharesDoc {
  const src = (raw && typeof raw === 'object' ? (raw as { allow?: unknown }).allow : null)
  const allow: Record<string, string[]> = {}
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      const reader = String(k ?? '').trim()
      if (!reader || reader === 'global') continue
      if (!Array.isArray(v)) continue
      const list: string[] = []
      for (const item of v) {
        const owner = validOwnerId(item, reader)
        if (owner && !list.includes(owner)) list.push(owner)
      }
      if (list.length) allow[reader] = list
    }
  }
  return { allow }
}

export function loadKbShares(file: string): KbSharesDoc {
  try {
    if (!fs.existsSync(file)) return { allow: {} }
    return normalizeKbShares(JSON.parse(fs.readFileSync(file, 'utf-8')))
  } catch {
    return { allow: {} }
  }
}

export function saveKbShares(file: string, doc: KbSharesDoc): boolean {
  try {
    fs.mkdirSync(pathMod.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, 'utf-8')
    return true
  } catch {
    return false
  }
}

/** 读方助手能只读引用哪些库主（缺省空数组；'global' 不入表，全局库恒可读） */
export function shareGrantsFor(doc: KbSharesDoc | null | undefined, readerId: unknown): string[] {
  const reader = String(readerId ?? '').trim()
  if (!reader || reader === 'global') return []
  const list = doc?.allow?.[reader]
  return Array.isArray(list) ? [...list] : []
}

/**
 * 设置某位读方的完整白名单（全量替换语义，与 PUT 端点一致）。
 * readerId 非法 → 原样返回（端点侧负责报错，这里不猜）。
 */
export function setSharesFor(doc: KbSharesDoc | null | undefined, readerId: unknown, allow: unknown): KbSharesDoc {
  const reader = String(readerId ?? '').trim()
  const next = normalizeKbShares(doc)
  if (!reader || reader === 'global') return next
  const list: string[] = []
  if (Array.isArray(allow)) {
    for (const item of allow) {
      const owner = validOwnerId(item, reader)
      if (owner && !list.includes(owner)) list.push(owner)
    }
  }
  if (list.length) next.allow[reader] = list
  else delete next.allow[reader]
  return next
}