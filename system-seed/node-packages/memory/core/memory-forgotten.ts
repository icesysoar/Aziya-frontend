/**
 * memory-forgotten.ts — 遗忘标存储（Batch 4 记忆后端切片，）
 * 日记层与冷归档是**只追加账**，删行 = 破坏 append-only。遗忘走两段式：
 *   ① 可变主档（long-term / user-memory）里有的真删（调用方 persist 走原子写）；
 *   ② id 记进本文件维护的 forgotten.json —— 读端（routes-memory 两个 GET）统一滤掉。
 * 落点：与作用域主档同目录的 forgotten.json（用户域 data/memory/，助手域 .aziya/agents/<id>/memory/），
 * 形状 `{ forgotten: string[] }`，原子写（tmp+rename）、幂等（重复记同 id 零写盘）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
function forgottenFileOf(anchorFile: string): string {
  return pathMod.join(pathMod.dirname(String(anchorFile || '')), 'forgotten.json')
}

/** 读遗忘集合；文件不存在/损坏 = 空集 */
export function readForgottenSet(anchorFile: string): Set<string> {
  try {
    const raw = JSON.parse(fs.readFileSync(forgottenFileOf(anchorFile), 'utf-8'))
    const list = Array.isArray(raw?.forgotten) ? raw.forgotten : []
    return new Set(list.map((x: unknown) => String(x || '')).filter(Boolean))
  } catch {
    return new Set()
  }
}

/** 记一个遗忘 id；已存在 = 零写盘（幂等）。返回是否新增。 */
export function addForgottenId(anchorFile: string, id: string): boolean {
  const key = String(id || '').trim()
  if (!key) return false
  const set = readForgottenSet(anchorFile)
  if (set.has(key)) return false
  set.add(key)
  const p = forgottenFileOf(anchorFile)
  fs.mkdirSync(pathMod.dirname(p), { recursive: true })
  writeAtomic(p, JSON.stringify({ forgotten: [...set] }, null, 2))
  return true
}

/** 取消遗忘一个 id；未记过 = 零写盘（幂等）。返回是否删除。 */
export function removeForgottenId(anchorFile: string, id: string): boolean {
  const key = String(id || '').trim()
  if (!key) return false
  const set = readForgottenSet(anchorFile)
  if (!set.has(key)) return false
  set.delete(key)
  const p = forgottenFileOf(anchorFile)
  fs.mkdirSync(pathMod.dirname(p), { recursive: true })
  writeAtomic(p, JSON.stringify({ forgotten: [...set] }, null, 2))
  return true
}
