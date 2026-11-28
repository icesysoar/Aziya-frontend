/**
 * settings-store.ts — 设置中枢落盘层（，数据本地化 Phase H）
 * ============================================================================
 * 单文档 data/user-settings.json，「localStorage 键无损镜像」：
 *   键 = 原 localStorage 键（alpha_settings_v1 / hana-theme / alpha_locale_v1 /
 *        openaziya.chatMode / openaziya.compactionGate / openaziya.currentModel / ...）
 *   值 = localStorage.getItem 的原始字符串（本层不解释 schema，各 store 怪癖留客户端）
 * 语义（对齐 memory-state/workflow 模板）：盘上有文档 → 文档即真相源；无/坏 → 空集
 * （首启无文档时客户端一次性上行迁移补齐）。PUT 按键浅合并；值 null=删键、非字符串=忽略。
 */

import { writeJsonAtomic } from './core-atomic-write.ts'
import fs from 'node:fs'
import pathMod from 'node:path'
export function loadUserSettings(file: string): Record<string, string> {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const out: Record<string, string> = {}
      for (const [k, val] of Object.entries(v)) if (typeof val === 'string') out[k] = val
      return out
    }
  } catch { /* 无文档或坏文档 → 空集 */ }
  return {}
}

/** 按键浅合并 patch → 新文档。value null=删除该键；非字符串值忽略（防 schema 渗漏）。 */
export function mergeUserSettings(doc: Record<string, string>, patch: unknown): Record<string, string> {
  const next = { ...doc }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return next
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (typeof k !== 'string' || !k) continue
    if (v === null) delete next[k]
    else if (typeof v === 'string') next[k] = v
  }
  return next
}

/** tmp+rename 原子写；异常只吼不崩（路由仍返回当前内存合并值） */
export function persistUserSettings(file: string, doc: Record<string, string>): void {
  try {
    fs.mkdirSync(pathMod.dirname(file), { recursive: true })
    writeJsonAtomic(file, doc)
  } catch (e) {
    console.error('[mock] user-settings 落盘失败:', String(e))
  }
}
