/**
 * pet-state.ts — 桌面宠物的纯判据：尺寸夹取 / 窗口像素 / 默认落点 / 状态文件读写。
 * 刻意与 pet-window.ts（要 import electron）分开：这几条能在单测里直接跑，
 * 不用为了测一个「百分比夹到 60..160」去 mock 整个 Electron。
 */
import fs from 'node:fs'
import path from 'node:path'
export interface PetPersisted {
  enabled: boolean
  sizePercent: number
  x?: number
  y?: number
}

/** 窗口内坐标的一块「宠物实体」（由渲染层现量 DOM，主进程只做点判） */
export interface PetHitRect { x: number; y: number; w: number; h: number }

/**
 * 指针是否落在宠物的实体部分上（窗口内坐标）。
 * 空清单 = 整窗都算实体：宁可不点穿，也不让宠物突然点不动（穿透是锦上添花，点不动是事故）。
 */
export function petHitTest(rects: unknown, x: number, y: number): boolean {
  if (!Array.isArray(rects) || rects.length === 0) return true
  for (const item of rects) {
    if (!item || typeof item !== 'object') continue
    const r = item as Partial<PetHitRect>
    const rx = Number(r.x), ry = Number(r.y), rw = Number(r.w), rh = Number(r.h)
    if (![rx, ry, rw, rh].every(Number.isFinite) || rw <= 0 || rh <= 0) continue
    if (x >= rx && x <= rx + rw && y >= ry && y <= ry + rh) return true
  }
  return false
}

export const PET_MIN_PERCENT = 60
export const PET_MAX_PERCENT = 160
export const PET_BASE = { width: 220, height: 260 }

export function clampPetSize(value: unknown, fallback = 100): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(PET_MAX_PERCENT, Math.max(PET_MIN_PERCENT, Math.round(n)))
}

/** 百分比 → 窗口像素（四舍五入；窗口创建与单测共读） */
export function petWindowSize(percent: unknown): { width: number; height: number } {
  const p = clampPetSize(percent)
  return { width: Math.round((PET_BASE.width * p) / 100), height: Math.round((PET_BASE.height * p) / 100) }
}

/** 没存过位置就落在主屏工作区右下角，离边 24px */
export function petDefaultPosition(
  workArea: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: Math.round(workArea.x + workArea.width - size.width - 24),
    y: Math.round(workArea.y + workArea.height - size.height - 24),
  }
}

export function readPetState(file: string): PetPersisted {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<PetPersisted>
    return {
      enabled: j.enabled !== false,
      sizePercent: clampPetSize(j.sizePercent),
      ...(Number.isFinite(Number(j.x)) ? { x: Number(j.x) } : {}),
      ...(Number.isFinite(Number(j.y)) ? { y: Number(j.y) } : {}),
    }
  } catch {
    return { enabled: true, sizePercent: 100 }
  }
}

export function writePetState(file: string, state: PetPersisted): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2))
    fs.renameSync(tmp, file)
  } catch { /* 落不了盘不挡宠物（下次按默认位置开） */ }
}
